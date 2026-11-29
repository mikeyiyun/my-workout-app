const test = require('node:test');
const assert = require('node:assert/strict');
const WorkoutStorage = require('../plans/storage.js');
const WorkoutPreview = require('../plans/preview.js');
const SessionRules = require('../plans/session.js');

/* A stand-in for the browser's localStorage, kept in memory */
function memoryLocal() {
  const items = new Map();
  return {
    getItem: (key) => (items.has(key) ? items.get(key) : null),
    setItem: (key, value) => { items.set(key, String(value)); },
    removeItem: (key) => { items.delete(key); },
    get length() { return items.size; },
    key: (i) => [...items.keys()][i] ?? null,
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

/* Timed-out workouts: any app page ends them from stored data alone */

const HOUR = 60 * 60 * 1000;
const LAST_ACTION = Date.UTC(2026, 10, 28, 19, 0);

/* A paused workout as workout.html stores it: one complete squat set, one done without its weight */
function leftWorkout(id = 'a1b2c3d4-0000-4000-8000-000000000001') {
  const setRow = (fields) => ({ reps: '6', weight: '135', band: 'Medium', weightTouched: false, bandTouched: false,
    repsTouched: false, done: false, doneMode: null, start: null, dur: null, ...fields });
  return {
    savedAt: LAST_ACTION, lastActionAt: LAST_ACTION, planId: 'tennis-fullbody', planTitle: 'Pro Tennis Gym Workout',
    id, startedAt: LAST_ACTION - HOUR, timeZone: 'America/New_York', localDate: '2026-11-28',
    clock: { state: 'paused', elapsed: 1800000, ended: false }, rest: 60,
    phases: [{ elapsed: 300000, on: false, done: true, shelved: false }, { elapsed: 0, on: false, done: false, shelved: false }],
    steps: [{
      id: 'EX-0001', name: 'Barbell Back Squat', target: { sets: 4, reps: 6 }, logsLoad: true, mode: 'weight',
      plan: { mode: 'weight', band: 'Medium', weight: '135', reps: 6 },
      rows: [
        setRow({ done: true, doneMode: 'weight', dur: 40000, doneAt: { clock: 900000, at: LAST_ACTION - 10 * 60000 } }),
        setRow({ weight: '', done: true, doneMode: 'weight', dur: 40000, doneAt: { clock: 1700000, at: LAST_ACTION - 60000 } }),
        setRow({}), setRow({}),
      ],
    }],
  };
}

function timeoutDevice({ previewOn = true, sessions } = {}) {
  const local = memoryLocal();
  const setItem = local.setItem;
  let full = false;
  local.setItem = (key, value) => { if (full) throw new Error('QuotaExceededError'); setItem(key, value); };
  const store = sessions || WorkoutStorage.memorySessions();
  const open = () => WorkoutStorage.create({ local, sessions: store });
  open().setPreview(previewOn);
  return {
    leave: (active = leftWorkout()) => open().saveActiveSession(active.planId, active),
    preview: () => WorkoutPreview.create({ storage: open(), rules: SessionRules }),
    active: () => open().loadActiveSession('tennis-fullbody'),
    list: async () => (await open().sessions.list()).sessions,
    fillUp: () => { full = true; },
  };
}

test('opening any page after 6 hours saves the timed-out workout to History once, and the next workout starts fresh', async () => {
  const device = timeoutDevice();
  device.leave();

  const result = await device.preview().endTimedOutSessions(LAST_ACTION + 6 * HOUR);
  await device.preview().endTimedOutSessions(LAST_ACTION + 7 * HOUR); /* opened again */

  const saved = await device.list();
  assert.equal(saved.length, 1);
  assert.equal(saved[0].endedBy, 'timeout');
  assert.deepEqual(saved[0].exercises[0].sets.map((set) => set.done), [true, false, false, false]);
  assert.equal(device.active().clock.state, 'idle');
  assert.equal(device.active().id, undefined);
  assert.equal(result.ended, 1);
  assert.equal(result.message, 'A workout left for 6 hours without activity ended by itself, and was saved to History.');
});

test('a workout left just under 6 hours is not changed', async () => {
  const device = timeoutDevice();
  device.leave();

  const result = await device.preview().endTimedOutSessions(LAST_ACTION + 6 * HOUR - 1);

  assert.deepEqual(device.active(), leftWorkout());
  assert.deepEqual(await device.list(), []);
  assert.deepEqual(result, { ended: 0, message: '' });
});

test('with the preview off, a workout left for 6 hours is not changed', async () => {
  const device = timeoutDevice({ previewOn: false });
  device.leave();

  await device.preview().endTimedOutSessions(LAST_ACTION + 9 * HOUR);

  assert.deepEqual(device.active(), leftWorkout());
});

test('a timed-out workout with no complete set is cleared without saving', async () => {
  const device = timeoutDevice();
  const active = leftWorkout();
  active.steps[0].rows[0].weight = '';
  device.leave(active);

  const result = await device.preview().endTimedOutSessions(LAST_ACTION + 9 * HOUR);

  assert.deepEqual(await device.list(), []);
  assert.equal(device.active().clock.state, 'idle');
  assert.equal(result.message, 'A workout left for 6 hours without activity ended by itself. No set was done with its reps and weight or band level, so nothing was saved to History.');
});

test('a timed-out workout that can be neither saved nor kept on the device is left as it is', async () => {
  const failing = { insert: () => Promise.reject(new Error('disk full')), getAll: () => Promise.resolve([]) };
  const device = timeoutDevice({ sessions: failing });
  device.leave();
  device.fillUp(); /* nothing new can be stored */

  const result = await device.preview().endTimedOutSessions(LAST_ACTION + 9 * HOUR);

  assert.deepEqual(device.active(), leftWorkout());
  assert.equal(result.ended, 0);
});

test('a timed-out workout whose save failed is cleared once it is kept on the device to be saved later', async () => {
  const failing = { insert: () => Promise.reject(new Error('disk full')), getAll: () => Promise.resolve([]) };
  const device = timeoutDevice({ sessions: failing });
  device.leave();

  const result = await device.preview().endTimedOutSessions(LAST_ACTION + 9 * HOUR);

  assert.equal(device.active().clock.state, 'idle');
  assert.match(result.message, /couldn’t be saved to History yet\. It’s stored on this device/);
});

test('ending a timed-out workout never clears a different workout started since', async () => {
  const device = timeoutDevice();
  const next = leftWorkout('a1b2c3d4-0000-4000-8000-000000000002');
  next.lastActionAt = LAST_ACTION + 9 * HOUR;
  device.leave(next);

  const result = await device.preview().endTimedOut('tennis-fullbody', leftWorkout(), LAST_ACTION + 9 * HOUR);

  assert.equal(result.ended, true);
  assert.equal((await device.list()).length, 1);
  assert.deepEqual(device.active(), next);
});

test('for checking by hand, a stored workout can be made to look hours older, and then times out once', async () => {
  const device = timeoutDevice();
  device.leave();

  const aged = device.preview().ageActiveSessions('?age=7', 'localhost');
  const result = await device.preview().endTimedOutSessions(LAST_ACTION + HOUR);
  await device.preview().endTimedOutSessions(LAST_ACTION + HOUR);

  assert.equal(aged, 1);
  const saved = await device.list();
  assert.equal(saved.length, 1);
  assert.equal(saved[0].endedAt, new Date(LAST_ACTION - 7 * HOUR - 10 * 60000).toISOString());
  assert.equal(saved[0].startedAt, new Date(LAST_ACTION - 8 * HOUR).toISOString());
  assert.equal(result.ended, 1);
});

test('making a workout look older works only on this computer, never on the published site', () => {
  const device = timeoutDevice();
  device.leave();

  for (const host of ['example.github.io', '192.168.1.20', 'localhost.example.com']) {
    assert.equal(device.preview().ageActiveSessions('?age=7', host), 0, host);
  }
  assert.equal(device.preview().ageActiveSessions('?age=lots', '127.0.0.1'), 0);
  assert.equal(device.preview().ageActiveSessions('', 'localhost'), 0);
  assert.deepEqual(device.active(), leftWorkout());
});
