//! One worker thread owns the USB MIDI connection to the PROFILER.
//!
//! Opening a session only sends read requests. Every edit is validated here
//! against the public parameter table and against a fresh reading from the
//! device, even when the command did not come from the interface.
use crate::{
    midi::{self, Update},
    spec::spec,
};
use midir::{Ignore, MidiInput, MidiInputConnection, MidiOutput, MidiOutputConnection};
use serde::{Deserialize, Serialize};
use serde_json::Value as Json;
use std::{
    collections::{BTreeMap, HashSet},
    sync::{mpsc, Arc, Mutex},
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

/// A reading older than this no longer counts as the device's current state.
pub const FRESH_MS: u64 = 7000;
const MAX_WATCH: usize = 130;
/// Tags and values read on every poll: rig, author, amplifier and cabinet
/// names, and Generic Gain. Each module's type and on/off state are added.
const BASE_KEYS: [&str; 5] = ["s:1", "s:2", "s:10", "s:32", "n:1284"];

pub fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct Port {
    pub id: String,
    pub name: String,
}
#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct Ports {
    pub inputs: Vec<Port>,
    pub outputs: Vec<Port>,
}
pub fn ports() -> Result<Ports, String> {
    let input = MidiInput::new("Repmek scan").map_err(|e| e.to_string())?;
    let output = MidiOutput::new("Repmek scan").map_err(|e| e.to_string())?;
    Ok(Ports {
        inputs: input
            .ports()
            .iter()
            .map(|p| Port {
                id: p.id(),
                name: input.port_name(p).unwrap_or_else(|_| "MIDI input".into()),
            })
            .collect(),
        outputs: output
            .ports()
            .iter()
            .map(|p| Port {
                id: p.id(),
                name: output.port_name(p).unwrap_or_else(|_| "MIDI output".into()),
            })
            .collect(),
    })
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct Reading {
    pub value: Json,
    pub morph: Option<u16>,
    pub at: u64,
}
/// Text the device returned for one value of a parameter.
#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct Rendered {
    pub value: u16,
    pub text: String,
    pub at: u64,
}
#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct Snapshot {
    pub connected: bool,
    pub transport: String,
    pub epoch: u64,
    pub last_rx: u64,
    pub values: BTreeMap<String, Reading>,
    pub rendered: BTreeMap<String, Rendered>,
    pub error: Option<String>,
    pub sent: u64,
    pub received: u64,
}
impl Default for Snapshot {
    fn default() -> Self {
        Self {
            connected: false,
            transport: "none".into(),
            epoch: 0,
            last_rx: 0,
            values: BTreeMap::new(),
            rendered: BTreeMap::new(),
            error: None,
            sent: 0,
            received: 0,
        }
    }
}

#[derive(Clone, Deserialize, Debug)]
pub struct Config {
    pub input: String,
    pub output: String,
    pub channel: u8,
    pub product: u8,
    /// Banks (Performances) of five Slots the connected model holds.
    pub banks: u16,
}
impl Default for Config {
    fn default() -> Self {
        Self {
            input: String::new(),
            output: String::new(),
            channel: 1,
            product: 0,
            banks: midi::MAX_BANKS,
        }
    }
}
/// What the interface was showing when the user made an edit.
#[derive(Clone, Deserialize, Debug)]
pub struct EditExpectation {
    pub value: u16,
    pub effect_type: Option<u16>,
}

#[derive(Clone, Deserialize, Debug)]
#[serde(tag = "kind", rename_all = "kebab-case")]
pub enum Action {
    Connect {
        config: Config,
    },
    Disconnect,
    Watch {
        keys: Vec<String>,
    },
    Refresh,
    ReadAll,
    Parameter {
        address: u16,
        value: u16,
        expected: Option<EditExpectation>,
    },
    Effect {
        index: usize,
        on: bool,
    },
    Slot {
        bank: u16,
        slot: u8,
    },
    Pedal {
        controller: u8,
        value: u8,
    },
    Tap,
    Tuner {
        on: bool,
    },
    Render {
        address: u16,
        value: u16,
    },
}

type Shared = Arc<Mutex<Snapshot>>;
type Reply = mpsc::SyncSender<Result<Json, String>>;
struct Envelope {
    action: Action,
    reply: Reply,
    deadline: Instant,
}

pub struct Controller {
    tx: mpsc::SyncSender<Envelope>,
    state: Shared,
}
impl Default for Controller {
    fn default() -> Self {
        Self::new()
    }
}
impl Drop for Controller {
    fn drop(&mut self) {
        let _ = self.dispatch(Action::Disconnect);
    }
}
impl Controller {
    pub fn new() -> Self {
        let (tx, rx) = mpsc::sync_channel::<Envelope>(64);
        let state = Arc::new(Mutex::new(Snapshot::default()));
        let worker_state = state.clone();
        thread::spawn(move || Worker::new(worker_state).run(rx));
        Self { tx, state }
    }
    pub fn snapshot(&self) -> Snapshot {
        self.state.lock().unwrap().clone()
    }
    pub fn dispatch(&self, action: Action) -> Result<(), String> {
        self.request(action).map(|_| ())
    }
    pub fn request(&self, action: Action) -> Result<Json, String> {
        let (tx, rx) = mpsc::sync_channel(1);
        self.tx
            .try_send(Envelope {
                action,
                reply: tx,
                deadline: Instant::now() + Duration::from_secs(30),
            })
            .map_err(|_| "Command queue busy")?;
        rx.recv_timeout(Duration::from_secs(35))
            .map_err(|_| "Command timed out")?
    }
}

/// Where outgoing MIDI goes. The real implementation keeps the input
/// connection alive for as long as the output exists.
trait Output {
    fn send(&mut self, bytes: &[u8]) -> Result<(), String>;
}
struct MidiPorts {
    _input: MidiInputConnection<()>,
    output: MidiOutputConnection,
}
impl Output for MidiPorts {
    fn send(&mut self, bytes: &[u8]) -> Result<(), String> {
        self.output.send(bytes).map_err(|e| e.to_string())
    }
}

struct Worker {
    state: Shared,
    output: Option<Box<dyn Output>>,
    config: Config,
    watch: Vec<String>,
    next_poll: Instant,
    /// Gap between consecutive read requests.
    pause: Duration,
    /// Time given to the device to load a rig before reading it back.
    settle: Duration,
}
impl Worker {
    fn new(state: Shared) -> Self {
        Self {
            state,
            output: None,
            config: Config::default(),
            watch: vec![],
            next_poll: Instant::now(),
            pause: Duration::from_millis(3),
            settle: Duration::from_millis(250),
        }
    }
    fn run(&mut self, rx: mpsc::Receiver<Envelope>) {
        loop {
            match rx.recv_timeout(Duration::from_millis(15)) {
                Ok(envelope) => {
                    let result = if Instant::now() >= envelope.deadline {
                        Err("This queued command expired before execution".into())
                    } else {
                        self.action(envelope.action).map(|()| Json::Null)
                    };
                    let _ = envelope.reply.send(result);
                }
                Err(mpsc::RecvTimeoutError::Disconnected) => break,
                Err(mpsc::RecvTimeoutError::Timeout) => {}
            }
            if self.output.is_some() && Instant::now() >= self.next_poll {
                if let Err(error) = self.poll() {
                    self.fail(error);
                }
            }
        }
    }
    fn disconnect(&mut self) {
        self.output = None;
        self.watch.clear();
        let mut state = self.state.lock().unwrap();
        let epoch = state.epoch + 1;
        *state = Snapshot {
            epoch,
            ..Snapshot::default()
        };
    }
    fn fail(&mut self, error: String) {
        self.disconnect();
        self.state.lock().unwrap().error = Some(error);
    }
    fn connect(&mut self, config: Config) -> Result<(), String> {
        if !(1..=16).contains(&config.channel)
            || ![0, 2].contains(&config.product)
            || !(1..=midi::MAX_BANKS).contains(&config.banks)
        {
            return Err("Invalid connection settings".into());
        }
        self.disconnect();
        let mut input = MidiInput::new("Repmek input").map_err(|e| e.to_string())?;
        let output = MidiOutput::new("Repmek output").map_err(|e| e.to_string())?;
        let in_port = input
            .find_port_by_id(&config.input)
            .ok_or("MIDI input no longer available")?;
        let out_port = output
            .find_port_by_id(&config.output)
            .ok_or("MIDI output no longer available")?;
        // SysEx is ignored by default; the PROFILER answers with SysEx.
        input.ignore(Ignore::None);
        let state = self.state.clone();
        let epoch = state.lock().unwrap().epoch;
        let input = input
            .connect(
                &in_port,
                "Repmek receive",
                move |_, bytes, _| {
                    if let Some(update) = midi::parse(bytes) {
                        let mut snapshot = state.lock().unwrap();
                        if snapshot.epoch == epoch {
                            apply(&mut snapshot, update, now());
                        }
                    }
                },
                (),
            )
            .map_err(|e| e.to_string())?;
        let output = output
            .connect(&out_port, "Repmek send")
            .map_err(|e| e.to_string())?;
        self.config = config;
        self.output = Some(Box::new(MidiPorts {
            _input: input,
            output,
        }));
        {
            let mut state = self.state.lock().unwrap();
            state.connected = true;
            state.transport = "usb-midi".into();
        }
        self.poll().inspect_err(|_| self.disconnect())
    }
    fn action(&mut self, action: Action) -> Result<(), String> {
        match action {
            Action::Connect { config } => return self.connect(config),
            Action::Disconnect => {
                self.disconnect();
                return Ok(());
            }
            Action::Watch { keys } => {
                if keys.len() > MAX_WATCH {
                    return Err("Too many read requests".into());
                }
                for key in &keys {
                    spec().parse_key(key)?;
                }
                self.watch = keys;
                return if self.output.is_some() {
                    self.poll()
                } else {
                    Ok(())
                };
            }
            Action::Refresh => return self.poll(),
            _ => {}
        }
        // Everything below changes or interrogates the device and needs a live session.
        self.fresh(None)?;
        match action {
            Action::ReadAll => {
                let keys: Vec<String> = spec().addresses().map(|a| format!("n:{a}")).collect();
                self.read_keys(keys)
            }
            Action::Render { address, value } => {
                if spec().parameter(address).is_none() {
                    return Err("This address is not in the public MIDI parameter list".into());
                }
                self.send(&midi::render_request(address, value, self.config.product)?)
            }
            Action::Parameter {
                address,
                value,
                expected,
            } => self.edit(address, value, expected),
            Action::Effect { index, on } => {
                let module = spec().modules.get(index).ok_or("Module unavailable")?;
                let key = format!("n:{}", module.base + 3);
                self.fresh(Some(&key))?;
                self.send(&midi::cc(self.config.channel, module.cc, u8::from(on))?)?;
                self.read(&key)
            }
            Action::Slot { bank, slot } => {
                for message in midi::select_slot(self.config.channel, bank, slot, self.config.banks)?
                {
                    self.send(&message)?;
                }
                {
                    // Everything read so far belonged to the previous rig.
                    let mut state = self.state.lock().unwrap();
                    state.values.clear();
                    state.rendered.clear();
                }
                thread::sleep(self.settle);
                self.poll()
            }
            Action::Pedal { controller, value } => {
                // Wah, Pitch, Volume and Morph pedal controllers.
                if ![1, 4, 7, 11].contains(&controller) {
                    return Err("Invalid pedal controller".into());
                }
                self.send(&midi::cc(self.config.channel, controller, value)?)
            }
            // "any value triggers TAP tempo"; 0 does not arm the Beat Scanner.
            Action::Tap => self.send(&midi::cc(self.config.channel, 30, 0)?),
            Action::Tuner { on } => self.send(&midi::cc(self.config.channel, 31, u8::from(on))?),
            Action::Connect { .. } | Action::Disconnect | Action::Watch { .. } | Action::Refresh => {
                unreachable!("handled above")
            }
        }
    }
    fn edit(
        &mut self,
        address: u16,
        value: u16,
        expected: Option<EditExpectation>,
    ) -> Result<(), String> {
        let parameter = spec().validate(address, value)?.clone();
        let expected = expected.ok_or("A fresh displayed value is required before editing")?;
        let key = format!("n:{address}");
        self.fresh(Some(&key))?;
        if self.number(&key) != Some(expected.value) {
            return Err(
                "The parameter changed since it was displayed. Read it again before editing".into(),
            );
        }
        if let (Some(index), false) = (parameter.module, parameter.is_type) {
            // The same module address means different things for different effect types.
            let type_key = format!("n:{}", spec().modules[index].base);
            self.fresh(Some(&type_key))?;
            if expected.effect_type.is_none() || self.number(&type_key) != expected.effect_type {
                return Err("The effect type changed since this control was displayed".into());
            }
        }
        for message in midi::nrpn(self.config.channel, address, value)? {
            self.send(&message)?;
        }
        if parameter.is_type {
            // A new effect type gives every other address of the module a new meaning.
            let mut state = self.state.lock().unwrap();
            for other in address + 1..address + 128 {
                state.values.remove(&format!("n:{other}"));
                state.rendered.remove(&format!("n:{other}"));
            }
        }
        self.read(&key)
    }
    fn number(&self, key: &str) -> Option<u16> {
        let state = self.state.lock().unwrap();
        state
            .values
            .get(key)
            .and_then(|reading| reading.value.as_u64())
            .and_then(|value| u16::try_from(value).ok())
    }
    /// Requires a recent reading of `key`, or of anything at all when `key` is `None`.
    fn fresh(&self, key: Option<&str>) -> Result<(), String> {
        let state = self.state.lock().unwrap();
        let at = match key {
            Some(key) => state.values.get(key).map_or(0, |reading| reading.at),
            None => state.last_rx,
        };
        if !state.connected || at == 0 || now().saturating_sub(at) > FRESH_MS {
            Err("Waiting for a fresh response from the PROFILER".into())
        } else {
            Ok(())
        }
    }
    fn send(&mut self, bytes: &[u8]) -> Result<(), String> {
        self.output
            .as_mut()
            .ok_or("PROFILER disconnected")?
            .send(bytes)?;
        self.state.lock().unwrap().sent += 1;
        Ok(())
    }
    fn read(&mut self, key: &str) -> Result<(), String> {
        let (string, address) = spec().parse_key(key)?;
        self.send(&midi::request(address, string, self.config.product)?)
            .map_err(|error| format!("Reading {key}: {error}"))
    }
    fn read_keys(&mut self, keys: impl IntoIterator<Item = String>) -> Result<(), String> {
        let mut seen = HashSet::new();
        for key in keys {
            if seen.insert(key.clone()) {
                self.read(&key)?;
                thread::sleep(self.pause);
            }
        }
        Ok(())
    }
    fn poll(&mut self) -> Result<(), String> {
        self.next_poll = Instant::now() + Duration::from_secs(3);
        let mut keys: Vec<String> = BASE_KEYS.iter().map(|key| (*key).to_string()).collect();
        for module in &spec().modules {
            keys.push(format!("n:{}", module.base));
            keys.push(format!("n:{}", module.base + 3));
        }
        keys.extend(self.watch.clone());
        self.read_keys(keys)
    }
}

fn apply(state: &mut Snapshot, update: Update, at: u64) {
    state.last_rx = at;
    state.received += 1;
    match update {
        Update::Number {
            address,
            value,
            morph,
        } => {
            state.values.insert(
                format!("n:{address}"),
                Reading {
                    value: value.into(),
                    morph,
                    at,
                },
            );
        }
        Update::Text { address, value } => {
            state.values.insert(
                format!("s:{address}"),
                Reading {
                    value: value.into(),
                    morph: None,
                    at,
                },
            );
        }
        Update::Rendered {
            address,
            value,
            text,
        } => {
            state
                .rendered
                .insert(format!("n:{address}"), Rendered { value, text, at });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{cell::RefCell, rc::Rc};

    const MIX_A: u16 = 50 * 128 + 4;
    const TYPE_A: u16 = 50 * 128;

    struct Recorder(Rc<RefCell<Vec<Vec<u8>>>>);
    impl Output for Recorder {
        fn send(&mut self, bytes: &[u8]) -> Result<(), String> {
            self.0.borrow_mut().push(bytes.to_vec());
            Ok(())
        }
    }
    /// A connected worker whose output is recorded instead of sent.
    fn session() -> (Worker, Rc<RefCell<Vec<Vec<u8>>>>) {
        let sent = Rc::new(RefCell::new(vec![]));
        let mut worker = Worker::new(Arc::new(Mutex::new(Snapshot::default())));
        worker.output = Some(Box::new(Recorder(sent.clone())));
        worker.pause = Duration::ZERO;
        worker.settle = Duration::ZERO;
        worker.state.lock().unwrap().connected = true;
        (worker, sent)
    }
    fn receive(worker: &Worker, address: u16, value: u16, at: u64) {
        apply(
            &mut worker.state.lock().unwrap(),
            Update::Number {
                address,
                value,
                morph: None,
            },
            at,
        );
    }
    fn edit(worker: &mut Worker, address: u16, value: u16, shown: u16, kind: Option<u16>) -> Result<(), String> {
        worker.action(Action::Parameter {
            address,
            value,
            expected: Some(EditExpectation {
                value: shown,
                effect_type: kind,
            }),
        })
    }

    #[test]
    fn commands_need_a_recent_device_response() {
        let (mut worker, sent) = session();
        assert!(worker.action(Action::Tap).is_err());
        receive(&worker, MIX_A, 100, now() - FRESH_MS - 1000);
        assert!(worker.action(Action::Tap).is_err());
        assert!(sent.borrow().is_empty());
        receive(&worker, MIX_A, 100, now());
        worker.action(Action::Tap).unwrap();
        assert_eq!(*sent.borrow(), vec![vec![0xb0, 30, 0]]);
    }

    #[test]
    fn an_edit_sends_the_nrpn_sequence_and_then_reads_the_value_back() {
        let (mut worker, sent) = session();
        receive(&worker, TYPE_A, 1, now());
        receive(&worker, MIX_A, 8192, now());
        edit(&mut worker, MIX_A, 10000, 8192, Some(1)).unwrap();
        assert_eq!(
            *sent.borrow(),
            vec![
                vec![0xb0, 99, 50],
                vec![0xb0, 98, 4],
                vec![0xb0, 6, 0x4e],
                vec![0xb0, 38, 0x10],
                vec![0xf0, 0, 0x20, 0x33, 0, 0x7f, 0x41, 0, 50, 4, 0xf7],
            ]
        );
    }

    #[test]
    fn edits_are_refused_when_the_displayed_state_is_no_longer_true() {
        let (mut worker, sent) = session();
        receive(&worker, TYPE_A, 1, now());
        receive(&worker, MIX_A, 8192, now());
        // The value moved on the device after the interface displayed it.
        assert!(edit(&mut worker, MIX_A, 10000, 8000, Some(1)).is_err());
        // The effect type differs from the one the control was shown for, or was not given.
        assert!(edit(&mut worker, MIX_A, 10000, 8192, Some(2)).is_err());
        assert!(edit(&mut worker, MIX_A, 10000, 8192, None).is_err());
        // No expectation at all.
        assert!(worker
            .action(Action::Parameter {
                address: MIX_A,
                value: 10000,
                expected: None
            })
            .is_err());
        // Outside the documented table or range.
        assert!(edit(&mut worker, 13 * 128, 1, 0, None).is_err());
        assert!(edit(&mut worker, MIX_A, 16384, 8192, Some(1)).is_err());
        assert!(edit(&mut worker, 50 * 128 + 3, 2, 1, Some(1)).is_err());
        // A stale reading of the parameter itself.
        receive(&worker, MIX_A, 8192, now() - FRESH_MS - 1000);
        receive(&worker, TYPE_A, 1, now());
        assert!(edit(&mut worker, MIX_A, 10000, 8192, Some(1)).is_err());
        assert!(sent.borrow().is_empty());
    }

    #[test]
    fn changing_the_effect_type_discards_the_module_readings() {
        let (mut worker, sent) = session();
        receive(&worker, TYPE_A, 1, now());
        receive(&worker, MIX_A, 8192, now());
        receive(&worker, 51 * 128 + 4, 500, now());
        assert!(edit(&mut worker, TYPE_A, 5, 1, None).is_err());
        edit(&mut worker, TYPE_A, 49, 1, None).unwrap();
        let state = worker.state.lock().unwrap();
        assert!(!state.values.contains_key(&format!("n:{MIX_A}")));
        assert!(state.values.contains_key(&format!("n:{}", 51 * 128 + 4)));
        assert_eq!(sent.borrow().len(), 5);
    }

    #[test]
    fn rig_recall_uses_bank_select_and_program_change_and_drops_old_readings() {
        let (mut worker, sent) = session();
        worker.config.banks = 10;
        receive(&worker, MIX_A, 8192, now());
        assert!(worker.action(Action::Slot { bank: 11, slot: 1 }).is_err());
        assert!(sent.borrow().is_empty());
        worker.action(Action::Slot { bank: 2, slot: 3 }).unwrap();
        assert_eq!(sent.borrow()[..2], [vec![0xb0, 32, 0], vec![0xc0, 7]]);
        assert!(worker.state.lock().unwrap().values.is_empty());
        // The recall is followed by a poll of the base keys and both keys of each module.
        assert_eq!(sent.borrow().len(), 2 + BASE_KEYS.len() + 16);
    }

    #[test]
    fn module_switches_pedals_and_render_requests_are_checked() {
        let (mut worker, sent) = session();
        receive(&worker, 60 * 128 + 3, 0, now());
        worker.action(Action::Effect { index: 6, on: true }).unwrap();
        assert_eq!(sent.borrow()[0], vec![0xb0, 27, 1]);
        assert!(worker.action(Action::Effect { index: 8, on: true }).is_err());
        // Module A has no fresh on/off reading.
        assert!(worker.action(Action::Effect { index: 0, on: true }).is_err());
        assert!(worker
            .action(Action::Pedal {
                controller: 2,
                value: 1
            })
            .is_err());
        worker
            .action(Action::Pedal {
                controller: 11,
                value: 127,
            })
            .unwrap();
        worker.action(Action::Tuner { on: true }).unwrap();
        worker
            .action(Action::Render {
                address: 60 * 128 + 53,
                value: 8192,
            })
            .unwrap();
        assert!(worker
            .action(Action::Render {
                address: 13 * 128,
                value: 0
            })
            .is_err());
        let sent = sent.borrow();
        assert_eq!(sent[2], vec![0xb0, 11, 127]);
        assert_eq!(sent[3], vec![0xb0, 31, 1]);
        assert_eq!(
            sent[4],
            vec![0xf0, 0, 0x20, 0x33, 0, 0x7f, 0x7c, 0, 0x3c, 0x35, 0x40, 0, 0xf7]
        );
    }

    #[test]
    fn watch_lists_accept_only_documented_keys() {
        let (mut worker, sent) = session();
        assert!(worker
            .action(Action::Watch {
                keys: vec!["n:1664".into()]
            })
            .is_err());
        assert!(worker
            .action(Action::Watch {
                keys: vec!["n:1284".into(); MAX_WATCH + 1]
            })
            .is_err());
        assert!(sent.borrow().is_empty());
        worker
            .action(Action::Watch {
                keys: vec![format!("n:{MIX_A}"), "n:1284".into()],
            })
            .unwrap();
        // Base keys, two keys per module, and the one watched key not already among them.
        assert_eq!(sent.borrow().len(), BASE_KEYS.len() + 16 + 1);
    }

    #[test]
    fn replies_update_readings_and_rendered_text_separately() {
        let (worker, _) = session();
        let mut state = worker.state.lock().unwrap();
        apply(
            &mut state,
            Update::Text {
                address: 1,
                value: "CLEAN".into(),
            },
            10,
        );
        apply(
            &mut state,
            Update::Rendered {
                address: MIX_A,
                value: 8192,
                text: "50.0 %".into(),
            },
            11,
        );
        assert_eq!(state.values["s:1"].value, "CLEAN");
        assert_eq!(state.rendered[&format!("n:{MIX_A}")].text, "50.0 %");
        assert_eq!((state.last_rx, state.received), (11, 2));
    }

    #[test]
    fn disconnecting_clears_the_session_and_starts_a_new_epoch() {
        let (mut worker, _) = session();
        receive(&worker, MIX_A, 8192, now());
        worker.action(Action::Disconnect).unwrap();
        let state = worker.state.lock().unwrap();
        assert!(!state.connected && state.values.is_empty());
        assert_eq!(state.epoch, 1);
    }
}
