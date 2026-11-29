const test = require('node:test');
const assert = require('node:assert/strict');
const WorkoutStorage = require('../plans/storage.js');
const WorkoutPreview = require('../plans/preview.js');

/* A stand-in for the browser's localStorage, kept in memory */
function memoryLocal() {
  const items = new Map();
  return {
    getItem: (key) => (items.has(key) ? items.get(key) : null),
    setItem: (key, value) => { items.set(key, String(value)); },
    removeItem: (key) => { items.delete(key); },
  };
}

function setup(options) {
  const local = memoryLocal();
  const preview = WorkoutPreview.create(Object.assign({ storage: WorkoutStorage.create({ local }) }, options));
  return { preview, reopen: () => WorkoutStorage.create({ local }) };
}

test('?preview=history turns the preview on and it stays on', () => {
  const { preview, reopen } = setup();

  preview.applyAddress('?preview=history');

  assert.equal(preview.isOn(), true);
  assert.equal(reopen().previewOn(), true);
});

test('?preview=off turns the preview off again', () => {
  const { preview, reopen } = setup();
  preview.applyAddress('?preview=history');

  preview.applyAddress('?plan=x&preview=off');

  assert.equal(preview.isOn(), false);
  assert.equal(reopen().previewOn(), false);
});

test('an address without a known preview value leaves the switch as it was', () => {
  const { preview } = setup();
  preview.applyAddress('?preview=history');

  for (const search of ['', '?', '?plan=x', '?preview=', '?preview=yes', '?nopreview=off']) {
    assert.equal(preview.applyAddress(search), null, search);
    assert.equal(preview.isOn(), true, search);
  }
});

const T0 = Date.UTC(2026, 10, 28, 18, 30);

function tapTimes(preview, count, start, gap) {
  const results = [];
  for (let i = 0; i < count; i++) results.push(preview.tap(start + i * gap));
  return results;
}

test('seven quick taps on the heading turn the preview on, with a confirmation', () => {
  const { preview, reopen } = setup();

  const results = tapTimes(preview, 7, T0, 300);

  assert.deepEqual(results.slice(0, 6), [null, null, null, null, null, null]);
  assert.equal(results[6].on, true);
  assert.equal(results[6].message, 'History preview on');
  assert.equal(reopen().previewOn(), true);
});

test('seven more taps turn it off again, with a confirmation', () => {
  const { preview } = setup();
  tapTimes(preview, 7, T0, 300);

  const results = tapTimes(preview, 7, T0 + 5000, 300);

  assert.equal(results[6].on, false);
  assert.equal(results[6].message, 'History preview off');
  assert.equal(preview.isOn(), false);
});

test('a pause of more than 2 seconds between taps starts the count again', () => {
  const { preview } = setup();

  tapTimes(preview, 6, T0, 300); /* last tap at T0 + 1500 */
  const restart = T0 + 1500 + 2001;
  const afterPause = tapTimes(preview, 6, restart, 300); /* last tap at restart + 1500 */
  const seventh = preview.tap(restart + 1500 + 2000); /* exactly 2 seconds later still counts */

  assert.ok(afterPause.every((r) => r === null));
  assert.equal(seventh.on, true);
});

test('a heading tap that cannot be saved says so and leaves the preview off', () => {
  const preview = WorkoutPreview.create({ storage: WorkoutStorage.create({ local: null }) });

  const result = tapTimes(preview, 7, T0, 300)[6];

  assert.equal(result.ok, false);
  assert.equal(result.on, false);
  assert.equal(result.message, 'The history preview could not be changed on this device');
});

test('turning the preview on asks the browser to keep storage', () => {
  let asked = 0;
  const { preview } = setup({ persist: () => { asked++; return Promise.resolve(true); } });

  preview.applyAddress('?preview=history');
  assert.equal(asked, 1);
  tapTimes(preview, 7, T0, 300); /* turns it off: no request */
  assert.equal(asked, 1);
  tapTimes(preview, 7, T0 + 5000, 300); /* on again */
  assert.equal(asked, 2);
});

test('a refused or failed storage request is treated as normal', async () => {
  for (const persist of [
    () => Promise.resolve(false),
    () => Promise.reject(new Error('not allowed')),
    () => { throw new Error('not allowed'); },
    null, /* browsers without the request */
  ]) {
    const { preview } = setup({ persist });
    const result = preview.applyAddress('?preview=history');
    await new Promise((resolve) => setImmediate(resolve)); /* let any rejection surface */

    assert.deepEqual(result, { ok: true, on: true });
    assert.equal(preview.isOn(), true);
  }
});
