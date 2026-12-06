// End-to-end check of the interface in a real browser: demo mode first, then a
// simulated PROFILER behind a fake Web MIDI port. No hardware is contacted.
// Needs Microsoft Edge or Google Chrome. Run with: npm run test:ui
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { chromium } from 'playwright-core';

// Runs inside the page before the app loads. The fake device answers the
// documented requests (0x41, 0x43, 0x7C) and applies NRPN and CC messages.
function installFakeDevice() {
  const values = { 1284: 6000 };
  const strings = { 1: 'Simulated rig', 2: 'Smoke test', 10: 'Simulated amp', 32: 'Simulated cabinet' };
  const pages = [50, 51, 52, 53, 56, 58, 60, 61];
  const moduleCC = { 17: 50, 18: 51, 19: 52, 20: 53, 22: 56, 24: 58, 27: 60, 29: 61 };
  pages.forEach((page, i) => { values[page * 128] = [1, 0, 0, 0, 97, 0, 146, 178][i]; values[page * 128 + 3] = 1; values[page * 128 + 4] = 8192; });
  for (const page of [4, 5, 9, 10, 11, 12, 127]) for (let n = 0; n < 128; n++) values[page * 128 + n] ??= 1;
  for (let n = 5; n < 110; n++) values[50 * 128 + n] ??= 4000 + n;
  const fake = { values, strings, sent: [], nrpn: {} };
  const input = { id: 'in', name: 'Profiler', state: 'connected', onmidimessage: null, open: async () => {}, close: async () => {} };
  const reply = bytes => setTimeout(() => input.onmidimessage?.({ data: new Uint8Array(bytes) }), 1);
  const head = [0xf0, 0, 0x20, 0x33, 0, 0x7f];
  const output = {
    id: 'out', name: 'Profiler', state: 'connected', open: async () => {}, close: async () => {},
    send(data) {
      const b = Array.from(data); fake.sent.push(b);
      if (b[0] === 0xf0) {
        const address = b[8] * 128 + b[9];
        if (b[6] === 0x41 && values[address] !== undefined) reply([...head, 1, 0, b[8], b[9], values[address] >> 7, values[address] & 127, 0xf7]);
        if (b[6] === 0x43 && strings[address] !== undefined) reply([...head, 3, 0, b[8], b[9], ...[...strings[address]].map(c => c.charCodeAt(0)), 0, 0xf7]);
        if (b[6] === 0x7c) reply([...head, 0x3c, 0, b[8], b[9], b[10], b[11], ...[...`v=${b[10] * 128 + b[11]}`].map(c => c.charCodeAt(0)), 0, 0xf7]);
      } else if ((b[0] & 0xf0) === 0xb0) {
        const n = fake.nrpn;
        if (b[1] === 99) n.page = b[2]; else if (b[1] === 98) n.number = b[2]; else if (b[1] === 6) n.msb = b[2];
        else if (b[1] === 38) values[n.page * 128 + n.number] = n.msb * 128 + b[2];
        else if (moduleCC[b[1]]) values[moduleCC[b[1]] * 128 + 3] = b[2] ? 1 : 0;
        else if (b[1] === 32) fake.bank = b[2];
      } else if ((b[0] & 0xf0) === 0xc0) strings[1] = `Program ${(fake.bank ?? 0) * 128 + b[1]}`;
    },
  };
  window.__fake = fake;
  navigator.requestMIDIAccess = async () => ({ inputs: new Map([['in', input]]), outputs: new Map([['out', output]]) });
}

const server = await createServer({ server: { port: 14520, strictPort: false, host: '127.0.0.1' }, logLevel: 'error' });
await server.listen();
const url = server.resolvedUrls.local[0];
let browser;
for (const channel of ['msedge', 'chrome']) { try { browser = await chromium.launch({ channel, headless: true }); break; } catch { /* try the next browser */ } }
if (!browser) { await server.close(); throw Error('Microsoft Edge or Google Chrome is required for this check.'); }
const problems = [];
let steps = 0;
const step = async (name, run) => { await run(); steps++; console.log(`ok  ${name}`); };
try {
  const page = await browser.newPage({ viewport: { width: 1500, height: 1100 } });
  page.on('pageerror', error => problems.push(`page error: ${error.message}`));
  page.on('console', message => { if (message.type() === 'error') problems.push(`console error: ${message.text()}`); });
  await page.addInitScript(installFakeDevice);
  await page.goto(url);
  const valueOf = label => page.locator(`button[aria-label="Enter ${label} MIDI value"]`);
  const numberOf = label => page.locator(`input[aria-label="${label} MIDI value"]`);
  const type = async (label, value) => { await numberOf(label).fill(String(value)); await numberOf(label).press('Tab'); };
  const cells = () => page.locator('.editor-panel .parameter-cell');

  await step('demo mode starts without a device', async () => {
    await page.waitForSelector('[data-testid=rig-name]');
    assert.equal(await page.textContent('[data-testid=rig-name]'), 'Midnight bloom');
    assert.equal(await page.textContent('[data-testid=status]'), 'Demo mode');
    assert.equal(await page.evaluate(() => window.__fake.sent.length), 0);
    assert.match(await page.textContent('[data-testid=version]'), /^\d+\.\d+\.\d+$/);
  });
  await step('a module lists every documented address and filters by name', async () => {
    await page.locator('.effect-select').first().click();
    assert.equal(await page.textContent('.panel-heading h3'), 'Wah Wah');
    const all = await cells().count();
    assert.equal(all, 103); // 102 documented module addresses plus the effect type
    await page.getByLabel('Only names matching this effect').check();
    const named = await cells().count();
    assert(named > 5 && named < all, `named filter kept ${named} of ${all}`);
    await page.getByLabel('Search effect parameters').fill('peak');
    assert.equal(await cells().count(), 4);
    await page.getByLabel('Search effect parameters').fill('');
    await page.getByLabel('Only names matching this effect').uncheck();
  });
  await step('demo edits, steps, undo and redo', async () => {
    assert.equal(await valueOf('Mix').textContent(), '8192 MIDI');
    await type('Mix', 9000);
    assert.equal(await valueOf('Mix').textContent(), '9000 MIDI');
    await page.locator('button[aria-label="Increase Mix by one"]').click();
    assert.equal(await valueOf('Mix').textContent(), '9001 MIDI');
    await page.locator('button[aria-label="Undo last edit"]').first().click();
    await page.locator('button[aria-label="Undo last edit"]').first().click();
    assert.equal(await valueOf('Mix').textContent(), '8192 MIDI');
    await page.locator('button[aria-label="Redo last edit"]').first().click();
    assert.equal(await valueOf('Mix').textContent(), '9000 MIDI');
    await type('Mix', 20000);
    assert.equal(await valueOf('Mix').textContent(), '9000 MIDI');
  });
  await step('graphic equalizer shows eight band faders', async () => {
    await page.locator('.effect-select').nth(4).click();
    assert.equal(await page.textContent('.panel-heading h3'), 'Graphic Equalizer');
    assert.equal(await page.locator('.eq-bank .parameter-cell').count(), 8);
    assert.equal((await page.locator('.eq-bank .control-label').first().textContent()).trim(), '63 Hz');
  });
  await step('every block opens with controls', async () => {
    await page.locator('button[aria-label="Open Amplifier block"]').click();
    for (const [label, count] of [['CAB', 10], ['Input', 3], ['Fixed FX', 20], ['Rig', 14], ['Output', 32], ['AMP', 21]]) {
      await page.locator('.segmented button', { hasText: new RegExp(`^${label}$`) }).click();
      assert.equal(await cells().count(), count, label);
    }
  });
  await step('pins, snapshots and the connection view', async () => {
    await page.locator('button[aria-label="Pin AMP Generic Gain"]').click();
    await page.getByRole('button', { name: 'Quick controls' }).click();
    assert.equal(await page.locator('.pinned-card').count(), 1);
    await page.getByRole('button', { name: 'Library' }).click();
    await page.getByLabel('Snapshot name').fill('Smoke snapshot');
    await page.getByRole('button', { name: '＋ Save snapshot' }).click();
    await page.waitForSelector('text=Parameter snapshot saved to the local library.');
    assert(await page.locator('text=Smoke snapshot').count() > 0);
    await page.getByRole('button', { name: 'Connection', exact: true }).click();
    assert.equal(await page.textContent('.view-heading h1'), 'Connection');
  });
  await step('connects to the simulated PROFILER and reads it', async () => {
    await page.getByLabel('Model').selectOption('player');
    await page.getByRole('button', { name: '↻ Scan MIDI ports' }).click();
    await page.getByRole('button', { name: 'Connect PROFILER', exact: true }).last().click();
    await page.waitForFunction(() => document.querySelector('[data-testid=status]')?.textContent === 'PROFILER connected');
    await page.waitForFunction(() => document.querySelector('[data-testid=rig-name]')?.textContent === 'Simulated rig');
    // The chosen model, a Player below Level III, holds ten banks.
    assert.equal(await page.locator('select[aria-label="Bank"] option').count(), 10);
  });
  await step('an edit is written as NRPN, read back and labelled with device text', async () => {
    await page.locator('button[aria-label="Open Amplifier block"]').click();
    await page.waitForFunction(() => document.querySelector('button[aria-label="Enter Generic Gain MIDI value"]')?.textContent === 'v=6000');
    await type('Generic Gain', 5000);
    await page.waitForFunction(() => document.querySelector('button[aria-label="Enter Generic Gain MIDI value"]')?.textContent === 'v=5000');
    assert.equal(await page.evaluate(() => window.__fake.values[1284]), 5000);
    const nrpn = await page.evaluate(() => window.__fake.sent.filter(b => (b[0] & 0xf0) === 0xb0 && [99, 98, 6, 38].includes(b[1])).slice(-4));
    assert.deepEqual(nrpn, [[0xb0, 99, 10], [0xb0, 98, 4], [0xb0, 6, 39], [0xb0, 38, 8]]);
  });
  await step('module power and rig recall use the documented controllers', async () => {
    await page.locator('button[aria-label="Enable effect A"]').click();
    await page.waitForFunction(() => window.__fake.values[50 * 128 + 3] === 0);
    await page.waitForFunction(() => document.querySelector('button[aria-label="Enable effect A"]')?.getAttribute('aria-pressed') === 'false');
    await page.locator('button[aria-label="Recall slot 3"]').click();
    await page.getByRole('button', { name: 'Recall rig' }).click();
    await page.waitForFunction(() => document.querySelector('[data-testid=rig-name]')?.textContent === 'Program 2');
    const tail = await page.evaluate(() => window.__fake.sent.filter(b => b[0] !== 0xf0).slice(-2));
    assert.deepEqual(tail, [[0xb0, 32, 0], [0xc0, 2]]);
  });
  await step('disconnecting returns to an idle session', async () => {
    await page.getByRole('button', { name: 'Connection', exact: true }).click();
    await page.getByRole('button', { name: 'Disconnect' }).click();
    await page.waitForFunction(() => document.querySelector('[data-testid=status]')?.textContent === 'Disconnected');
  });
  assert.deepEqual(problems, []);
  console.log(`\n${steps} interface checks passed with no page or console errors.`);
} finally {
  await browser.close();
  await server.close();
}
