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

/* History messages every app page shows after trying again to save unsaved sessions */

function sessionRecord(id) {
  return { formatVersion: 1, id, startedAt: '2026-11-28T18:05:00.000Z', exercises: [] };
}

/* A device whose session store fails until it is told to work */
function deviceWithUnsavedSession(previewOn) {
  const local = memoryLocal();
  const store = WorkoutStorage.memorySessions();
  let working = false;
  const sessions = {
    insert: (record) => (working ? store.insert(record) : Promise.reject(new Error('disk full'))),
    getAll: () => store.getAll(),
  };
  const open = () => WorkoutStorage.create({ local, sessions });
  open().setPreview(previewOn);
  return {
    keep: (id = 'a') => open().sessions.save(sessionRecord(id)),
    startWorking: () => { working = true; },
    preview: () => WorkoutPreview.create({ storage: open() }),
    list: () => open().sessions.list(),
  };
}

test('a session still waiting to be saved is reported on the next open', async () => {
  const device = deviceWithUnsavedSession(true);
  await device.keep();

  assert.deepEqual(await device.preview().saveUnsavedSessions(), {
    problem: true,
    message: '1 session couldn’t be saved to History yet. It’s stored on this device, and saving will be tried again next time you open the app.',
  });
});

test('once saving works, an unsaved session is saved and nothing is said', async () => {
  const device = deviceWithUnsavedSession(true);
  await device.keep();
  device.startWorking();

  assert.deepEqual(await device.preview().saveUnsavedSessions(), { problem: false, message: '' });
  assert.deepEqual((await device.list()).sessions.map((s) => s.id), ['a']);
});

test('with the preview off, an unsaved session is still saved, and nothing is said either way', async () => {
  const device = deviceWithUnsavedSession(false);
  await device.keep();

  assert.deepEqual(await device.preview().saveUnsavedSessions(), { problem: false, message: '' });
  device.startWorking();
  assert.deepEqual(await device.preview().saveUnsavedSessions(), { problem: false, message: '' });
  assert.deepEqual((await device.list()).sessions.map((s) => s.id), ['a']);
});

test('with no history storage on the device, the page says history can’t be saved', async () => {
  const storage = WorkoutStorage.create({ local: memoryLocal() }); /* no session store */
  storage.setPreview(true);

  assert.deepEqual(await WorkoutPreview.create({ storage }).saveUnsavedSessions(), {
    problem: true,
    message: 'History can’t be saved on this device. Your workouts still work, but sessions won’t be added to History.',
  });
});

test('with the preview off, missing history storage isn’t mentioned', async () => {
  const storage = WorkoutStorage.create({ local: memoryLocal() });

  assert.deepEqual(await WorkoutPreview.create({ storage }).saveUnsavedSessions(), { problem: false, message: '' });
});

test('several sessions waiting are counted in the message', async () => {
  const device = deviceWithUnsavedSession(true);
  await device.keep('a');
  await device.keep('b');

  assert.equal((await device.preview().saveUnsavedSessions()).message,
    '2 sessions couldn’t be saved to History yet. They’re stored on this device, and saving will be tried again next time you open the app.');
});

test('with the preview off and nothing unsaved, History storage is not opened, so no database is created', async () => {
  let opened = 0;
  const sessions = { ...WorkoutStorage.memorySessions(), open: () => { opened++; return Promise.resolve(); } };
  const storage = WorkoutStorage.create({ local: memoryLocal(), sessions });

  await WorkoutPreview.create({ storage }).saveUnsavedSessions();
  assert.equal(opened, 0);

  storage.setPreview(true);
  await WorkoutPreview.create({ storage }).saveUnsavedSessions();
  assert.equal(opened, 1);
});
