// MIDI messages for the KEMPER PROFILER, written from the public
// "KEMPER PROFILER MIDI Parameter Documentation 14.1" (Rev. May 2026).
// Section references below are to that document.
//
// The SysEx header table gives product type 0x00 while every worked example
// uses 0x02. Both are accepted on input; the outgoing value is a setting.
const integer = (value, max, label) => {
  if (!Number.isInteger(value) || value < 0 || value > max) throw new RangeError(`${label}: 0..${max}`);
  return value;
};
const header = (product, device) => {
  if (![0, 2].includes(product)) throw new RangeError('Unsupported product byte');
  return [0xf0, 0, 0x20, 0x33, product, integer(device, 127, 'Device')];
};

// "NRPN Definition": values are 14 bit, sent as MSB then LSB.
export const split14 = value => [integer(value, 16383, '14-bit value') >> 7, value & 127];
export const join14 = (msb, lsb) => (integer(msb, 127, 'MSB') << 7) | integer(lsb, 127, 'LSB');

export function cc(channel, controller, value) {
  integer(channel - 1, 15, 'MIDI channel - 1');
  return [0xb0 | (channel - 1), integer(controller, 127, 'CC'), integer(value, 127, 'CC value')];
}

// "NRPN Definition", table 3: CC 99 (address page), CC 98 (address number),
// CC 6 (value MSB), CC 38 (value LSB), in that order.
export function nrpn(channel, page, parameter, value) {
  const [msb, lsb] = split14(value);
  return [cc(channel, 99, page), cc(channel, 98, parameter), cc(channel, 6, msb), cc(channel, 38, lsb)];
}

// "Request Single Parameter" (0x41) and "Request String Parameter" (0x43).
export function request(page, parameter, { string = false, product = 0, device = 127 } = {}) {
  return [...header(product, device), string ? 0x43 : 0x41, 0,
    integer(page, 127, 'Page'), integer(parameter, 127, 'Parameter'), 0xf7];
}
export function requestAddress(address, options = {}) {
  integer(address, 16383, 'Address');
  return request(address >> 7, address & 127, options);
}

// "Request Parameter Value as Rendered String" (0x7C). The device answers
// with function 0x3C and the text it would display for that value.
export function renderRequest(address, value, { product = 0, device = 127 } = {}) {
  integer(address, 16383, 'Address');
  return [...header(product, device), 0x7c, 0, address >> 7, address & 127, ...split14(value), 0xf7];
}

// Slot selection. The MIDI document addresses 125 Performances of five Slots
// (CC 47 and CC 50-54). Kemper support states that all 625 Slots are reached by
// combining MIDI Bank Select LSB with a Program Change, and that these never
// trigger Morphing (forum.kemper-amps.com threads 64988 and 66332). Bank Select
// LSB is CC 32 in the MIDI standard. Slots are counted linearly, five per bank
// (Performance), 128 programs per Bank Select value. `banks` is how many the
// connected model holds: 125, or 10 on a PROFILER Player below Level III.
export function selectSlot(channel, bank, slot, banks = 125) {
  if (!Number.isInteger(banks) || banks < 1 || banks > 125) throw new RangeError('Banks: 1..125');
  integer(bank - 1, banks - 1, 'Bank - 1');
  integer(slot - 1, 4, 'Slot - 1');
  const index = (bank - 1) * 5 + slot - 1;
  return [cc(channel, 32, Math.floor(index / 128)), [0xc0 | (channel - 1), index % 128]];
}

const text = bytes => bytes.at(-1) === 0 && !bytes.slice(0, -1).includes(0) && bytes.length <= 4096
  ? String.fromCharCode(...bytes.slice(0, -1)) : null;

// "General Message Layout": F0 00 20 33 <product> <device> <function> <instance> ... F7.
export function parseSysex(data) {
  const bytes = Array.from(data);
  if (bytes.length < 11 || bytes[0] !== 0xf0 || bytes.at(-1) !== 0xf7 ||
      bytes[1] !== 0 || bytes[2] !== 0x20 || bytes[3] !== 0x33 ||
      ![0, 2].includes(bytes[4]) || bytes[7] !== 0 ||
      bytes.slice(1, -1).some(v => !Number.isInteger(v) || v < 0 || v > 127)) return null;
  const [page, parameter] = bytes.slice(8, 10);
  const result = { product: bytes[4], device: bytes[5], page, parameter, address: page * 128 + parameter };
  const payload = bytes.slice(10, -1);
  if (bytes[6] === 1 && [2, 4].includes(payload.length)) {
    return { ...result, kind: 'parameter', value: join14(payload[0], payload[1]),
      morph: payload.length === 4 ? join14(payload[2], payload[3]) : undefined };
  }
  if (bytes[6] === 3 && payload.length > 0) {
    const value = text(payload);
    return value === null ? null : { ...result, kind: 'string', value };
  }
  if (bytes[6] === 0x3c && payload.length > 2) {
    const rendered = text(payload.slice(2));
    return rendered === null ? null : { ...result, kind: 'rendered', value: join14(payload[0], payload[1]), text: rendered };
  }
  return null;
}
