//! Read-only check against a connected PROFILER.
//!
//! Opens the first MIDI input and output whose names contain "profiler" or
//! "kemper", lets the session poll, and prints what came back. It sends read
//! requests only: no parameter, rig or controller is changed.
//!
//! Usage: cargo run -p repmek-core --example probe [channel] [sysex-variant]
use repmek_core::session::{self, Action, Config, Controller};
use std::{env, thread, time::Duration};

fn main() -> Result<(), String> {
    let mut arguments = env::args().skip(1);
    let channel: u8 = arguments.next().map_or(Ok(1), |v| v.parse()).map_err(|_| "Invalid channel")?;
    let product: u8 = arguments.next().map_or(Ok(0), |v| v.parse()).map_err(|_| "Invalid SysEx variant")?;
    let ports = session::ports()?;
    println!("MIDI inputs:  {:?}", ports.inputs.iter().map(|p| &p.name).collect::<Vec<_>>());
    println!("MIDI outputs: {:?}", ports.outputs.iter().map(|p| &p.name).collect::<Vec<_>>());
    let profiler = |name: &str| ["profiler", "kemper"].iter().any(|word| name.to_lowercase().contains(word));
    let input = ports.inputs.iter().find(|p| profiler(&p.name)).ok_or("No PROFILER MIDI input found")?;
    let output = ports.outputs.iter().find(|p| profiler(&p.name)).ok_or("No PROFILER MIDI output found")?;
    let controller = Controller::new();
    controller.dispatch(Action::Connect {
        config: Config { input: input.id.clone(), output: output.id.clone(), channel, product, banks: 125 },
    })?;
    thread::sleep(Duration::from_millis(1500));
    let snapshot = controller.snapshot();
    println!("sent {} requests, received {} replies (SysEx variant {product:02})", snapshot.sent, snapshot.received);
    for (key, reading) in &snapshot.values {
        println!("  {key} = {}", reading.value);
    }
    controller.dispatch(Action::Disconnect)?;
    if snapshot.received == 0 {
        return Err("The PROFILER did not answer. Check the MIDI channel, or try the other SysEx variant (0 or 2).".into());
    }
    Ok(())
}
