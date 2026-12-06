//! MIDI messages for the KEMPER PROFILER, written from the public
//! "KEMPER PROFILER MIDI Parameter Documentation 14.1" (Rev. May 2026).
//!
//! The SysEx header table gives product type 0x00 while every worked example
//! uses 0x02. Both are accepted on input; the outgoing value is a setting.

pub const MAX_VALUE: u16 = 16383;
/// Performances (banks) of five Slots addressed by the document.
pub const MAX_BANKS: u16 = 125;

/// A message received from the device.
#[derive(Clone, Debug, PartialEq)]
pub enum Update {
    /// Function 0x01, "Single Parameter Change", with the optional morph value.
    Number {
        address: u16,
        value: u16,
        morph: Option<u16>,
    },
    /// Function 0x03, "String Parameter".
    Text { address: u16, value: String },
    /// Function 0x3C, the answer to "Request Parameter Value as Rendered String".
    Rendered {
        address: u16,
        value: u16,
        text: String,
    },
}

fn header(product: u8) -> Result<Vec<u8>, String> {
    if ![0, 2].contains(&product) {
        return Err("Unsupported product byte".into());
    }
    // 0x7F addresses every device ID ("OMNI").
    Ok(vec![0xf0, 0, 0x20, 0x33, product, 0x7f])
}
fn address_bytes(address: u16) -> Result<[u8; 2], String> {
    if address > MAX_VALUE {
        return Err("Invalid 14-bit address".into());
    }
    Ok([(address >> 7) as u8, (address & 127) as u8])
}

/// "Request Single Parameter" (0x41) or "Request String Parameter" (0x43).
pub fn request(address: u16, string: bool, product: u8) -> Result<Vec<u8>, String> {
    let mut bytes = header(product)?;
    bytes.extend([if string { 0x43 } else { 0x41 }, 0]);
    bytes.extend(address_bytes(address)?);
    bytes.push(0xf7);
    Ok(bytes)
}

/// "Request Parameter Value as Rendered String" (0x7C).
pub fn render_request(address: u16, value: u16, product: u8) -> Result<Vec<u8>, String> {
    if value > MAX_VALUE {
        return Err("Invalid 14-bit value".into());
    }
    let mut bytes = header(product)?;
    bytes.extend([0x7c, 0]);
    bytes.extend(address_bytes(address)?);
    bytes.extend([(value >> 7) as u8, (value & 127) as u8, 0xf7]);
    Ok(bytes)
}

pub fn cc(channel: u8, controller: u8, value: u8) -> Result<Vec<u8>, String> {
    if !(1..=16).contains(&channel) || controller > 127 || value > 127 {
        return Err("Invalid MIDI CC".into());
    }
    Ok(vec![0xb0 | (channel - 1), controller, value])
}

/// "NRPN Definition": CC 99 (address page), CC 98 (address number),
/// CC 6 (value MSB), CC 38 (value LSB), in that order.
pub fn nrpn(channel: u8, address: u16, value: u16) -> Result<Vec<Vec<u8>>, String> {
    if value > MAX_VALUE {
        return Err("Invalid 14-bit value".into());
    }
    let [page, number] = address_bytes(address)?;
    [
        (99, page),
        (98, number),
        (6, (value >> 7) as u8),
        (38, (value & 127) as u8),
    ]
    .into_iter()
    .map(|(controller, byte)| cc(channel, controller, byte))
    .collect()
}

/// Slot selection. The MIDI document addresses 125 Performances of five Slots
/// (CC 47 and CC 50-54). Kemper support states that all 625 Slots are reached
/// by combining MIDI Bank Select LSB with a Program Change
/// (forum.kemper-amps.com thread 64988). Bank Select LSB is CC 32 in the MIDI
/// standard. Slots are counted linearly, five per bank (Performance), 128
/// programs per Bank Select value. `banks` is how many the connected model
/// holds: 125, or 10 on a PROFILER Player below Level III.
pub fn select_slot(channel: u8, bank: u16, slot: u8, banks: u16) -> Result<Vec<Vec<u8>>, String> {
    if !(1..=MAX_BANKS).contains(&banks)
        || !(1..=5).contains(&slot)
        || bank == 0
        || bank > banks
    {
        return Err("Invalid bank or slot".into());
    }
    if !(1..=16).contains(&channel) {
        return Err("Invalid MIDI channel".into());
    }
    let index = (bank - 1) * 5 + u16::from(slot) - 1;
    Ok(vec![
        cc(channel, 32, (index / 128) as u8)?,
        vec![0xc0 | (channel - 1), (index % 128) as u8],
    ])
}

fn text(bytes: &[u8]) -> Option<String> {
    let (terminator, characters) = bytes.split_last()?;
    if *terminator != 0 || characters.contains(&0) || characters.len() > 4096 {
        return None;
    }
    String::from_utf8(characters.to_vec()).ok()
}

/// "General Message Layout": F0 00 20 33 product device function instance ... F7.
pub fn parse(bytes: &[u8]) -> Option<Update> {
    if bytes.len() < 11
        || bytes[0] != 0xf0
        || bytes.last() != Some(&0xf7)
        || bytes[1..4] != [0, 0x20, 0x33]
        || ![0, 2].contains(&bytes[4])
        || bytes[7] != 0
        || bytes[1..bytes.len() - 1].iter().any(|b| *b > 127)
    {
        return None;
    }
    let join = |msb: u8, lsb: u8| u16::from(msb) * 128 + u16::from(lsb);
    let address = join(bytes[8], bytes[9]);
    let payload = &bytes[10..bytes.len() - 1];
    match bytes[6] {
        0x01 if payload.len() == 2 || payload.len() == 4 => Some(Update::Number {
            address,
            value: join(payload[0], payload[1]),
            morph: (payload.len() == 4).then(|| join(payload[2], payload[3])),
        }),
        0x03 => Some(Update::Text {
            address,
            value: text(payload)?,
        }),
        0x3c if payload.len() > 2 => Some(Update::Rendered {
            address,
            value: join(payload[0], payload[1]),
            text: text(&payload[2..])?,
        }),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nrpn_matches_the_documented_mix_example() {
        // "To send a 14-bit high resolution value to 10000 of 16383": B0 63 32, B0 62 04, B0 06 4E, B0 26 10.
        assert_eq!(
            nrpn(1, 50 * 128 + 4, 10000).unwrap(),
            vec![
                vec![0xb0, 0x63, 0x32],
                vec![0xb0, 0x62, 0x04],
                vec![0xb0, 0x06, 0x4e],
                vec![0xb0, 0x26, 0x10]
            ]
        );
        assert!(nrpn(1, 6404, 16384).is_err());
        assert!(nrpn(17, 6404, 1).is_err());
        assert!(nrpn(1, 16384, 1).is_err());
    }

    #[test]
    fn requests_match_the_documented_examples() {
        // Effect type of module C: F0 00 20 33 02 7F 41 00 34 00 F7.
        assert_eq!(
            request(52 * 128, false, 2).unwrap(),
            vec![0xf0, 0, 0x20, 0x33, 2, 0x7f, 0x41, 0, 0x34, 0, 0xf7]
        );
        // Rig name: F0 00 20 33 02 7F 43 00 00 01 F7.
        assert_eq!(
            request(1, true, 2).unwrap(),
            vec![0xf0, 0, 0x20, 0x33, 2, 0x7f, 0x43, 0, 0, 1, 0xf7]
        );
        // Rendered Ducking in module DLY at 8192: F0 00 20 33 02 7F 7C 00 3C 35 40 00 F7.
        assert_eq!(
            render_request(60 * 128 + 53, 8192, 2).unwrap(),
            vec![0xf0, 0, 0x20, 0x33, 2, 0x7f, 0x7c, 0, 0x3c, 0x35, 0x40, 0, 0xf7]
        );
        assert!(request(1, true, 1).is_err());
        assert!(render_request(1, 16384, 0).is_err());
    }

    #[test]
    fn replies_are_parsed_and_malformed_messages_are_ignored() {
        // Single parameter change, module A Mix at 8192, with and without a morph value.
        let plain = [0xf0, 0, 0x20, 0x33, 2, 0x7f, 1, 0, 0x32, 4, 0x40, 0, 0xf7];
        assert_eq!(
            parse(&plain),
            Some(Update::Number {
                address: 6404,
                value: 8192,
                morph: None
            })
        );
        let morphed = [
            0xf0, 0, 0x20, 0x33, 2, 0x7f, 1, 0, 0x32, 4, 0x40, 0, 0x7f, 0x7f, 0xf7,
        ];
        assert_eq!(
            parse(&morphed),
            Some(Update::Number {
                address: 6404,
                value: 8192,
                morph: Some(16383)
            })
        );
        // String parameter: rig name "Hello".
        let name = [
            0xf0, 0, 0x20, 0x33, 2, 0x7f, 3, 0, 0, 1, 0x48, 0x65, 0x6c, 0x6c, 0x6f, 0, 0xf7,
        ];
        assert_eq!(
            parse(&name),
            Some(Update::Text {
                address: 1,
                value: "Hello".into()
            })
        );
        // Documented render reply: "<0.0>" for Ducking in module DLY at 8192.
        let rendered = [
            0xf0, 0, 0x20, 0x33, 2, 0x7f, 0x3c, 0, 0x3c, 0x35, 0x40, 0, 0x3c, 0x30, 0x2e, 0x30,
            0x3e, 0, 0xf7,
        ];
        assert_eq!(
            parse(&rendered),
            Some(Update::Rendered {
                address: 60 * 128 + 53,
                value: 8192,
                text: "<0.0>".into()
            })
        );
        assert_eq!(parse(&plain[..plain.len() - 1]), None);
        let mut other_maker = plain;
        other_maker[3] = 0x34;
        assert_eq!(parse(&other_maker), None);
        let mut unterminated = name;
        unterminated[15] = 0x21;
        assert_eq!(parse(&unterminated), None);
        let mut three_value_bytes = plain.to_vec();
        three_value_bytes.insert(12, 1);
        assert_eq!(parse(&three_value_bytes), None);
    }

    #[test]
    fn slot_selection_crosses_bank_select_values() {
        assert_eq!(
            select_slot(1, 1, 1, 10).unwrap(),
            vec![vec![0xb0, 32, 0], vec![0xc0, 0]]
        );
        // Bank 26, slot 4 is linear index 128: the first program of Bank Select LSB 1.
        assert_eq!(
            select_slot(1, 26, 4, 125).unwrap(),
            vec![vec![0xb0, 32, 1], vec![0xc0, 0]]
        );
        assert_eq!(
            select_slot(16, 125, 5, 125).unwrap(),
            vec![vec![0xbf, 32, 4], vec![0xcf, 112]]
        );
        assert!(select_slot(1, 11, 1, 10).is_err());
        assert!(select_slot(1, 126, 1, 125).is_err());
        assert!(select_slot(1, 1, 1, 126).is_err());
        assert!(select_slot(1, 1, 6, 125).is_err());
        assert!(select_slot(0, 1, 1, 125).is_err());
    }
}
