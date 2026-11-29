const test = require('node:test');
const assert = require('node:assert/strict');
const WorkoutStorage = require('../plans/storage.js');

/* A stand-in for the browser's localStorage, kept in memory */
function memoryLocal(initial) {
  const items = new Map(Object.entries(initial || {}));
  return {
    getItem: (key) => (items.has(key) ? items.get(key) : null),
    setItem: (key, value) => { items.set(key, String(value)); },
    removeItem: (key) => { items.delete(key); },
    raw: (key) => items.get(key),
    keys: () => [...items.keys()],
  };
}

const NOW = Date.UTC(2026, 10, 28, 18, 30);

test('an active session is saved and read back unchanged', () => {
  const storage = WorkoutStorage.create({ local: memoryLocal() });
  const session = {
    savedAt: NOW,
    clock: { state: 'running', elapsed: 125000, ended: false },
    rest: 90,
    phases: [{ elapsed: 360000, on: false, done: true, shelved: false }],
    steps: [{
      id: 'EX-0001', mode: 'weight',
      plan: { mode: 'weight', band: 'Medium', weight: '135', reps: 6 },
      rows: [{ reps: '6', weight: '135', band: 'Medium', weightTouched: true, bandTouched: false,
        repsTouched: false, done: true, doneMode: 'weight', start: null, dur: 42000 }],
    }],
  };

  assert.deepEqual(storage.saveActiveSession('tennis-fullbody', session), { ok: true });
  assert.deepEqual(storage.loadActiveSession('tennis-fullbody'), session);
});

test("an active session saved by today's app still loads", () => {
  /* Exactly what workout.html wrote before the storage component existed */
  const saved = '{"savedAt":1795804200000,"clock":{"state":"paused","elapsed":1830000,"ended":false},'
    + '"rest":60,"phases":[{"elapsed":300000,"on":false,"done":true,"shelved":false},'
    + '{"elapsed":0,"on":false,"done":false,"shelved":false}],'
    + '"steps":[{"id":"EX-0001","mode":"weight","plan":{"mode":"weight","band":"Medium","weight":"135","reps":6},'
    + '"rows":[{"reps":"6","weight":"135","band":"Medium","weightTouched":true,"bandTouched":false,'
    + '"repsTouched":false,"done":true,"doneMode":"weight","dur":41000},'
    + '{"reps":"6","weight":"135","band":"Medium","weightTouched":false,"bandTouched":false,'
    + '"repsTouched":false,"done":false,"start":1795804100000}]}]}';
  const storage = WorkoutStorage.create({ local: memoryLocal({ 'workout:tennis-fullbody:v1': saved }) });

  const session = storage.loadActiveSession('tennis-fullbody');

  assert.equal(session.savedAt, 1795804200000);
  assert.deepEqual(session.clock, { state: 'paused', elapsed: 1830000, ended: false });
  assert.equal(session.steps[0].rows[0].dur, 41000);
  assert.equal(session.steps[0].rows[1].start, 1795804100000);
});

test('the active session keeps the same storage key and format as today', () => {
  const local = memoryLocal();
  const storage = WorkoutStorage.create({ local });

  storage.saveActiveSession('tennis-fullbody', { savedAt: NOW, clock: { state: 'idle', elapsed: 0, ended: false } });

  assert.equal(local.raw('workout:tennis-fullbody:v1'),
    '{"savedAt":' + NOW + ',"clock":{"state":"idle","elapsed":0,"ended":false}}');
});

test('no saved active session reads back as nothing', () => {
  const storage = WorkoutStorage.create({ local: memoryLocal() });
  assert.equal(storage.loadActiveSession('tennis-fullbody'), null);
});

test('a damaged saved active session reads back as nothing', () => {
  const storage = WorkoutStorage.create({ local: memoryLocal({ 'workout:tennis-fullbody:v1': '{not json' }) });
  assert.equal(storage.loadActiveSession('tennis-fullbody'), null);
});

test('a save that the browser refuses is reported as failed', () => {
  const local = memoryLocal();
  local.setItem = () => { throw new Error('QuotaExceededError'); };
  const storage = WorkoutStorage.create({ local });

  assert.equal(storage.saveActiveSession('tennis-fullbody', { savedAt: NOW }).ok, false);
});

test('with no browser storage at all, saving the active session reports failure and nothing throws', () => {
  const storage = WorkoutStorage.create({ local: null });

  assert.equal(storage.saveActiveSession('tennis-fullbody', { savedAt: NOW }).ok, false);
  assert.equal(storage.loadActiveSession('tennis-fullbody'), null);
});

test('the history preview is off by default', () => {
  const storage = WorkoutStorage.create({ local: memoryLocal() });
  assert.equal(storage.previewOn(), false);
});

test('turning the history preview on is remembered on the device, and off again', () => {
  const local = memoryLocal();

  assert.deepEqual(WorkoutStorage.create({ local }).setPreview(true), { ok: true });
  assert.equal(WorkoutStorage.create({ local }).previewOn(), true);

  WorkoutStorage.create({ local }).setPreview(false);
  assert.equal(WorkoutStorage.create({ local }).previewOn(), false);
});

test('with no browser storage, the preview stays off and the change is reported as failed', () => {
  const storage = WorkoutStorage.create({ local: null });

  assert.equal(storage.setPreview(true).ok, false);
  assert.equal(storage.previewOn(), false);
});

test('every storage name starts with "workout"', () => {
  const local = memoryLocal();
  const storage = WorkoutStorage.create({ local });

  storage.saveActiveSession('tennis-fullbody', { savedAt: NOW });
  storage.setPreview(true);

  assert.ok(local.keys().length >= 2);
  for (const key of local.keys()) assert.match(key, /^workout/);
});
