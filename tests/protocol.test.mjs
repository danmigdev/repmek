// Expected bytes are the worked examples in the KEMPER PROFILER MIDI Parameter Documentation 14.1.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cc, nrpn, split14, join14, request, requestAddress, renderRequest, selectSlot, parseSysex } from '../app/protocol.js';

test('14-bit encoding covers every value without losing high bits', () => {
  for (let value = 0; value <= 16383; value++) assert.equal(join14(...split14(value)), value);
  for (const value of [-1, 16384, NaN, 1.5, '12']) assert.throws(() => split14(value));
});
test('documented Mix examples use four ordered MIDI CCs', () => {
  assert.deepEqual(nrpn(1, 50, 4, 10000), [[0xb0, 0x63, 0x32], [0xb0, 0x62, 0x04], [0xb0, 0x06, 0x4e], [0xb0, 0x26, 0x10]]);
  assert.deepEqual(nrpn(1, 50, 4, 8192), [[0xb0, 99, 50], [0xb0, 98, 4], [0xb0, 6, 64], [0xb0, 38, 0]]);
  assert.deepEqual(cc(16, 17, 1), [0xbf, 17, 1]);
  for (const channel of [0, 17, 1.5]) assert.throws(() => cc(channel, 17, 1));
});
test('requests match the published worked examples', () => {
  assert.deepEqual(request(0, 1, { string: true, product: 2 }), [0xf0, 0, 0x20, 0x33, 2, 0x7f, 0x43, 0, 0, 1, 0xf7]);
  assert.deepEqual(request(0x34, 0, { product: 2 }), [0xf0, 0, 0x20, 0x33, 2, 0x7f, 0x41, 0, 0x34, 0, 0xf7]);
  assert.deepEqual(requestAddress(0x34 * 128, { product: 2 }), request(0x34, 0, { product: 2 }));
  assert.deepEqual(renderRequest(0x3c * 128 + 0x35, 8192, { product: 2 }), [0xf0, 0, 0x20, 0x33, 2, 0x7f, 0x7c, 0, 0x3c, 0x35, 0x40, 0, 0xf7]);
  assert.throws(() => request(10, 4, { product: 1 }));
  assert.throws(() => requestAddress(16384));
  assert.throws(() => renderRequest(1284, 16384));
});
test('absolute slot selection crosses Bank Select values', () => {
  assert.deepEqual(selectSlot(2, 10, 5), [[0xb1, 32, 0], [0xc1, 49]]);
  assert.deepEqual(selectSlot(1, 26, 3, 125), [[0xb0, 32, 0], [0xc0, 127]]);
  assert.deepEqual(selectSlot(1, 26, 4), [[0xb0, 32, 1], [0xc0, 0]]);
  assert.deepEqual(selectSlot(1, 125, 5, 125), [[0xb0, 32, 4], [0xc0, 112]]);
  assert.throws(() => selectSlot(1, 11, 1, 10));
  assert.throws(() => selectSlot(1, 126, 1));
  assert.throws(() => selectSlot(1, 1, 1, 126));
  assert.throws(() => selectSlot(1, 1, 6));
});
test('numeric replies keep an optional morph value separate', () => {
  const reply = [0xf0, 0, 0x20, 0x33, 2, 0x7f, 1, 0, 0x32, 4, 0x40, 0, 0x7f, 0x7f, 0xf7];
  assert.deepEqual(parseSysex(reply), { product: 2, device: 127, page: 50, parameter: 4, address: 6404, kind: 'parameter', value: 8192, morph: 16383 });
  assert.equal(parseSysex([...reply.slice(0, 12), 0xf7]).morph, undefined);
});
test('the documented render reply yields the device text', () => {
  const reply = [0xf0, 0, 0x20, 0x33, 2, 0x7f, 0x3c, 0, 0x3c, 0x35, 0x40, 0, 0x3c, 0x30, 0x2e, 0x30, 0x3e, 0, 0xf7];
  const parsed = parseSysex(reply);
  assert.equal(parsed.kind, 'rendered'); assert.equal(parsed.address, 0x3c * 128 + 0x35);
  assert.equal(parsed.value, 8192); assert.equal(parsed.text, '<0.0>');
  assert.equal(parseSysex([...reply.slice(0, -2), 0xf7]), null);
});
test('string replies and malformed or unrelated messages are distinguished', () => {
  const reply = [0xf0, 0, 0x20, 0x33, 2, 0x7f, 3, 0, 0, 1, 0x48, 0x65, 0x6c, 0x6c, 0x6f, 0, 0xf7];
  assert.equal(parseSysex(reply).value, 'Hello');
  for (const invalid of [[], reply.slice(0, -1), [...reply.slice(0, -2), 0xf7],
    reply.map((v, i) => i === 3 ? 52 : v), reply.map((v, i) => i === 10 ? 128 : v),
    reply.map((v, i) => i === 7 ? 1 : v), request(10, 4)]) assert.equal(parseSysex(invalid), null);
});
