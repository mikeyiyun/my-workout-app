const test = require('node:test');
const assert = require('node:assert/strict');
const WorkoutStorage = require('../app/storage.js');

/* A stand-in for the browser's localStorage, kept in memory */
function memoryLocal(initial) {
  const items = new Map(Object.entries(initial || {}));
  return {
    getItem: (key) => (items.has(key) ? items.get(key) : null),
    setItem: (key, value) => { items.set(key, String(value)); },
    removeItem: (key) => { items.delete(key); },
    raw: (key) => items.get(key),
    keys: () => [...items.keys()],
    get length() { return items.size; },
    key: (i) => [...items.keys()][i] ?? null,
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

function sessionRecord(id, startedAt, fields) {
  return {
    formatVersion: 1, id, planId: 'tennis-fullbody', planTitle: 'Pro Tennis Gym Workout',
    startedAt, endedAt: startedAt, timeZone: 'America/New_York', localDate: startedAt.slice(0, 10),
    endedBy: 'finish', status: 'completed', trainingMs: 3900000, warmupMs: 0, cooldownMs: 0,
    exercises: [{ exerciseId: 'EX-0001', name: 'Barbell Back Squat', target: { sets: 1, reps: 6 },
      sets: [{ done: true, reps: 6, load: { type: 'weight', lb: 135 }, durationMs: 42000 }] }],
    updatedAt: startedAt, deletedAt: null, ...fields,
  };
}

function withSessions() {
  return WorkoutStorage.create({ local: memoryLocal(), sessions: WorkoutStorage.memorySessions() });
}

test('a session that is added can be listed', async () => {
  const storage = withSessions();
  const session = sessionRecord('a', '2026-11-28T18:05:00.000Z');

  assert.deepEqual(await storage.sessions.add(session), { ok: true, added: true });
  assert.deepEqual(await storage.sessions.list(), { ok: true, sessions: [session] });
});

test('adding a session again changes nothing, so a reloaded Summary never makes a second one', async () => {
  const storage = withSessions();
  const first = sessionRecord('a', '2026-11-28T18:05:00.000Z');
  await storage.sessions.add(first);

  const again = await storage.sessions.add(sessionRecord('a', '2026-11-28T18:05:00.000Z', { trainingMs: 1 }));

  assert.deepEqual(again, { ok: true, added: false });
  assert.deepEqual((await storage.sessions.list()).sessions, [first]);
});

test('sessions are listed newest first', async () => {
  const storage = withSessions();
  await storage.sessions.add(sessionRecord('middle', '2026-11-20T18:00:00.000Z'));
  await storage.sessions.add(sessionRecord('newest', '2026-11-28T07:00:00.000Z'));
  await storage.sessions.add(sessionRecord('oldest', '2026-10-01T18:00:00.000Z'));

  const { sessions } = await storage.sessions.list();

  assert.deepEqual(sessions.map((s) => s.id), ['newest', 'middle', 'oldest']);
});

test('a session can be got by its ID, and an unknown ID gets none', async () => {
  const storage = withSessions();
  const session = sessionRecord('a', '2026-11-28T18:05:00.000Z');
  await storage.sessions.add(session);
  await storage.sessions.add(sessionRecord('b', '2026-11-27T18:05:00.000Z'));

  assert.deepEqual(await storage.sessions.get('a'), { ok: true, session });
  assert.deepEqual(await storage.sessions.get('missing'), { ok: true, session: null });
});

test('getting a session reports failure when the store fails or is missing', async () => {
  const broken = WorkoutStorage.create({ local: memoryLocal(), sessions: { getAll: () => Promise.reject(new Error('cannot read')) } });

  assert.equal((await broken.sessions.get('a')).ok, false);
  assert.equal((await WorkoutStorage.create({ local: memoryLocal() }).sessions.get('a')).ok, false);
});

test('a session store that fails reports failure for adding and listing', async () => {
  const broken = {
    insert: () => Promise.reject(new Error('disk full')),
    getAll: () => Promise.reject(new Error('cannot read')),
  };
  const storage = WorkoutStorage.create({ local: memoryLocal(), sessions: broken });

  assert.equal((await storage.sessions.add(sessionRecord('a', '2026-11-28T18:05:00.000Z'))).ok, false);
  assert.equal((await storage.sessions.list()).ok, false);
});

test('with no session store at all, adding and listing report failure and nothing throws', async () => {
  const storage = WorkoutStorage.create({ local: memoryLocal() });

  assert.equal((await storage.sessions.add(sessionRecord('a', '2026-11-28T18:05:00.000Z'))).ok, false);
  assert.equal((await storage.sessions.list()).ok, false);
});

/* A session store that fails until it is told to work, like a device that is full or busy */
function flakySessions() {
  const store = WorkoutStorage.memorySessions();
  let working = false;
  return {
    insert: (record) => (working ? store.insert(record) : Promise.reject(new Error('disk full'))),
    getAll: () => (working ? store.getAll() : Promise.reject(new Error('cannot read'))),
    startWorking: () => { working = true; },
  };
}

test('a failed save stores the session on the device, and the next open saves it exactly once', async () => {
  const local = memoryLocal();
  const store = flakySessions();
  const session = sessionRecord('a', '2026-11-28T18:05:00.000Z');

  const saved = await WorkoutStorage.create({ local, sessions: store }).sessions.save(session);
  assert.equal(saved.ok, false);
  assert.equal(saved.stored, true);

  store.startWorking();
  const reopened = WorkoutStorage.create({ local, sessions: store });
  assert.deepEqual(await reopened.sessions.saveUnsaved(), { ok: true, saved: 1, waiting: 0 });
  assert.deepEqual(await reopened.sessions.saveUnsaved(), { ok: true, saved: 0, waiting: 0 });
  assert.deepEqual((await reopened.sessions.list()).sessions, [session]);
});

test('a save that works leaves nothing waiting to be saved', async () => {
  const storage = withSessions();

  const saved = await storage.sessions.save(sessionRecord('a', '2026-11-28T18:05:00.000Z'));

  assert.deepEqual(saved, { ok: true, added: true, stored: false });
  assert.deepEqual(await storage.sessions.saveUnsaved(), { ok: true, saved: 0, waiting: 0 });
});

test('a session that can be neither saved nor stored is reported as not stored', async () => {
  const local = memoryLocal();
  local.setItem = () => { throw new Error('QuotaExceededError'); };
  const storage = WorkoutStorage.create({ local, sessions: flakySessions() });

  const saved = await storage.sessions.save(sessionRecord('a', '2026-11-28T18:05:00.000Z'));

  assert.equal(saved.ok, false);
  assert.equal(saved.stored, false);
});

test('unsaved sessions stay stored while saving keeps failing', async () => {
  const local = memoryLocal();
  const store = flakySessions();
  await WorkoutStorage.create({ local, sessions: store }).sessions.save(sessionRecord('a', '2026-11-28T18:05:00.000Z'));
  await WorkoutStorage.create({ local, sessions: store }).sessions.save(sessionRecord('b', '2026-11-28T20:05:00.000Z'));

  assert.deepEqual(await WorkoutStorage.create({ local, sessions: store }).sessions.saveUnsaved(), { ok: false, saved: 0, waiting: 2 });
  assert.deepEqual(await WorkoutStorage.create({ local }).sessions.saveUnsaved(), { ok: false, saved: 0, waiting: 2 });
});

test('an unsaved session that reached History before is not added twice', async () => {
  const local = memoryLocal();
  const store = flakySessions();
  const session = sessionRecord('a', '2026-11-28T18:05:00.000Z');
  await WorkoutStorage.create({ local, sessions: store }).sessions.save(session);
  store.startWorking();
  const reopened = WorkoutStorage.create({ local, sessions: store });
  await reopened.sessions.add(session); /* another tab saved it first */

  assert.deepEqual(await reopened.sessions.saveUnsaved(), { ok: true, saved: 1, waiting: 0 });
  assert.equal((await reopened.sessions.list()).sessions.length, 1);
});

test('with no session store on the device, an ended session is reported as unavailable and not stored', async () => {
  const storage = WorkoutStorage.create({ local: memoryLocal() });

  const saved = await storage.sessions.save(sessionRecord('a', '2026-11-28T18:05:00.000Z'));

  assert.equal(saved.ok, false);
  assert.equal(saved.unavailable, true);
  assert.equal(saved.stored, false);
  assert.deepEqual(await storage.sessions.saveUnsaved(), { ok: true, saved: 0, waiting: 0 });
});

test('history storage reports whether it can be used on this device', async () => {
  const cannotOpen = { ...WorkoutStorage.memorySessions(), open: () => Promise.reject(new Error('blocked')) };

  assert.deepEqual(await withSessions().sessions.available(), { ok: true });
  assert.equal((await WorkoutStorage.create({ local: memoryLocal() }).sessions.available()).ok, false);
  assert.equal((await WorkoutStorage.create({ local: memoryLocal(), sessions: cannotOpen }).sessions.available()).ok, false);
});

test('every storage name starts with "workout"', async () => {
  const local = memoryLocal();
  const storage = WorkoutStorage.create({ local, sessions: flakySessions() });

  storage.saveActiveSession('tennis-fullbody', { savedAt: NOW });
  storage.setPreview(true);
  await storage.sessions.save(sessionRecord('a', '2026-11-28T18:05:00.000Z')); /* fails, so it is stored */
  storage.setLastDownload('2026-11-28T19:00:00.000Z');

  assert.ok(local.keys().length >= 4);
  for (const key of local.keys()) assert.match(key, /^workout/);
});

test('a corrected session is kept, and still read back after a reload', async () => {
  const store = WorkoutStorage.memorySessions();
  const storage = WorkoutStorage.create({ local: memoryLocal(), sessions: store });
  await storage.sessions.add(sessionRecord('a', '2026-11-28T18:05:00.000Z'));
  const corrected = sessionRecord('a', '2026-11-28T18:05:00.000Z', { updatedAt: '2026-11-29T09:00:00.000Z' });
  corrected.exercises[0].sets[0].reps = 8;

  assert.deepEqual(await storage.sessions.correct(corrected), { ok: true });

  const reloaded = WorkoutStorage.create({ local: memoryLocal(), sessions: store });
  assert.deepEqual(await reloaded.sessions.get('a'), { ok: true, session: corrected });
});

test('adding a session again after a correction changes nothing', async () => {
  const storage = withSessions();
  await storage.sessions.add(sessionRecord('a', '2026-11-28T18:05:00.000Z'));
  const corrected = sessionRecord('a', '2026-11-28T18:05:00.000Z', { updatedAt: '2026-11-29T09:00:00.000Z' });
  corrected.exercises[0].sets[0].reps = 8;
  await storage.sessions.correct(corrected);

  assert.deepEqual(await storage.sessions.add(sessionRecord('a', '2026-11-28T18:05:00.000Z')), { ok: true, added: false });
  assert.deepEqual((await storage.sessions.get('a')).session, corrected);
});

test('a session that is not in History cannot be corrected, and is not added by trying', async () => {
  const storage = withSessions();

  const result = await storage.sessions.correct(sessionRecord('missing', '2026-11-28T18:05:00.000Z'));

  assert.equal(result.ok, false);
  assert.deepEqual((await storage.sessions.list()).sessions, []);
});

test('a correction the store fails to save is reported, and the previous values are kept', async () => {
  const store = WorkoutStorage.memorySessions();
  const original = sessionRecord('a', '2026-11-28T18:05:00.000Z');
  await store.insert(original);
  const failing = { ...store, update: () => Promise.reject(new Error('disk full')) };
  const storage = WorkoutStorage.create({ local: memoryLocal(), sessions: failing });

  const result = await storage.sessions.correct(sessionRecord('a', '2026-11-28T18:05:00.000Z', { trainingMs: 1 }));

  assert.equal(result.ok, false);
  assert.deepEqual((await storage.sessions.get('a')).session, original);
  assert.equal((await WorkoutStorage.create({ local: memoryLocal() }).sessions.correct(original)).ok, false); /* no store at all */
});

test('storage refuses a correction that changes anything a correction can’t, and keeps the session as it was', async () => {
  const storage = withSessions();
  const original = sessionRecord('a', '2026-11-28T18:05:00.000Z');
  await storage.sessions.add(original);
  const toBand = sessionRecord('a', '2026-11-28T18:05:00.000Z');
  toBand.exercises[0].sets[0].load = { type: 'band', level: 'Heavy' };
  const refused = [
    sessionRecord('a', '2026-11-28T18:05:00.000Z', { trainingMs: 1 }),
    sessionRecord('a', '2026-11-28T18:05:00.000Z', { endedAt: '2026-11-28T19:00:00.000Z' }),
    sessionRecord('a', '2026-11-28T18:05:00.000Z', { localDate: '2026-11-27' }),
    sessionRecord('a', '2026-11-28T18:05:00.000Z', { exercises: [] }),
    toBand,
  ];

  for (const record of refused) assert.equal((await storage.sessions.correct(record)).ok, false, JSON.stringify(record));
  assert.deepEqual((await storage.sessions.get('a')).session, original);
});

test('a session deleted since it was opened is not brought back by a correction', async () => {
  const store = WorkoutStorage.memorySessions();
  await store.insert({ id: 'a', updatedAt: '2026-11-29T08:00:00.000Z', deletedAt: '2026-11-29T08:00:00.000Z' });
  const storage = WorkoutStorage.create({ local: memoryLocal(), sessions: store });

  assert.equal((await storage.sessions.correct(sessionRecord('a', '2026-11-28T18:05:00.000Z'))).ok, false);
  assert.equal((await store.getAll())[0].deletedAt, '2026-11-29T08:00:00.000Z');
});

test('deleting a session leaves only a marker, and list and get no longer show it, even after a reload', async () => {
  const store = WorkoutStorage.memorySessions();
  const storage = WorkoutStorage.create({ local: memoryLocal(), sessions: store });
  await storage.sessions.add(sessionRecord('a', '2026-11-28T18:05:00.000Z'));
  await storage.sessions.add(sessionRecord('b', '2026-11-27T18:05:00.000Z'));

  assert.deepEqual(await storage.sessions.remove('a', '2026-11-29T09:00:00.000Z'), { ok: true });

  assert.deepEqual(await store.getAll().then((all) => all.find((s) => s.id === 'a')),
    { id: 'a', updatedAt: '2026-11-29T09:00:00.000Z', deletedAt: '2026-11-29T09:00:00.000Z' });
  const reloaded = WorkoutStorage.create({ local: memoryLocal(), sessions: store });
  assert.deepEqual((await reloaded.sessions.list()).sessions.map((s) => s.id), ['b']);
  assert.deepEqual(await reloaded.sessions.get('a'), { ok: true, session: null });
});

test('a deleted session is not brought back by adding or saving it again, as a reloaded Summary does', async () => {
  const local = memoryLocal();
  const storage = WorkoutStorage.create({ local, sessions: WorkoutStorage.memorySessions() });
  await storage.sessions.save(sessionRecord('a', '2026-11-28T18:05:00.000Z'));
  await storage.sessions.remove('a', '2026-11-29T09:00:00.000Z');

  assert.deepEqual(await storage.sessions.add(sessionRecord('a', '2026-11-28T18:05:00.000Z')), { ok: true, added: false });
  const saved = await storage.sessions.save(sessionRecord('a', '2026-11-28T18:05:00.000Z'));

  assert.equal(saved.ok, true);
  assert.equal(saved.stored, false); /* nothing left waiting to be saved */
  assert.deepEqual(await storage.sessions.saveUnsaved(), { ok: true, saved: 0, waiting: 0 });
  assert.deepEqual((await storage.sessions.list()).sessions, []);
  assert.deepEqual(await storage.sessions.get('a'), { ok: true, session: null });
});

test('a delete the store fails to save is reported, and the session stays in History', async () => {
  const store = WorkoutStorage.memorySessions();
  const original = sessionRecord('a', '2026-11-28T18:05:00.000Z');
  await store.insert(original);
  const failing = { ...store, update: () => Promise.reject(new Error('disk full')) };
  const storage = WorkoutStorage.create({ local: memoryLocal(), sessions: failing });

  assert.equal((await storage.sessions.remove('a', '2026-11-29T09:00:00.000Z')).ok, false);

  assert.deepEqual((await storage.sessions.get('a')).session, original);
  assert.equal((await WorkoutStorage.create({ local: memoryLocal() }).sessions.remove('a', '2026-11-29T09:00:00.000Z')).ok, false); /* no store at all */
});

test('deleting a session that is not in History fails and adds nothing', async () => {
  const storage = withSessions();

  assert.equal((await storage.sessions.remove('missing', '2026-11-29T10:00:00.000Z')).ok, false);

  assert.deepEqual((await storage.sessions.list()).sessions, []);
});

test('deleting a session already deleted, as from another tab, works and keeps its first marker', async () => {
  const store = WorkoutStorage.memorySessions();
  const storage = WorkoutStorage.create({ local: memoryLocal(), sessions: store });
  await storage.sessions.add(sessionRecord('a', '2026-11-28T18:05:00.000Z'));
  await storage.sessions.remove('a', '2026-11-29T09:00:00.000Z');

  assert.deepEqual(await storage.sessions.remove('a', '2026-11-29T10:00:00.000Z'), { ok: true });

  assert.deepEqual(await store.getAll(),
    [{ id: 'a', updatedAt: '2026-11-29T09:00:00.000Z', deletedAt: '2026-11-29T09:00:00.000Z' }]);
});

test('a deletion marker is never older than the session it replaces, so restoring a backup cannot bring it back', async () => {
  const store = WorkoutStorage.memorySessions();
  const storage = WorkoutStorage.create({ local: memoryLocal(), sessions: store });
  await storage.sessions.add(sessionRecord('a', '2026-11-28T18:05:00.000Z', { updatedAt: '2026-11-29T12:00:00.000Z' }));

  await storage.sessions.remove('a', '2026-11-29T09:00:00.000Z'); /* the clock went back since the correction */

  assert.deepEqual(await store.getAll(),
    [{ id: 'a', updatedAt: '2026-11-29T12:00:00.000Z', deletedAt: '2026-11-29T09:00:00.000Z' }]);
});

test('a correction may change which sets are done, their set times and the status, and is kept', async () => {
  const storage = withSessions();
  const original = sessionRecord('a', '2026-11-28T18:05:00.000Z');
  original.exercises[0].sets.push({ done: false, reps: null, load: null, durationMs: null });
  await storage.sessions.add(original);
  const corrected = JSON.parse(JSON.stringify(original));
  corrected.exercises[0].sets[0] = { done: false, reps: null, load: null, durationMs: null };
  corrected.exercises[0].sets[1] = { done: true, reps: 5, load: { type: 'band', level: 'Light' }, durationMs: 30000 };
  corrected.status = 'partial';
  corrected.updatedAt = '2026-11-29T09:00:00.000Z';

  assert.deepEqual(await storage.sessions.correct(corrected), { ok: true });
  assert.deepEqual((await storage.sessions.get('a')).session, corrected);
});

test('storage refuses a correction that retimes a done set, adds a set, changes status while the same sets are done, leaves values on a not-done set, or leaves no set done', async () => {
  const storage = withSessions();
  const original = sessionRecord('a', '2026-11-28T18:05:00.000Z');
  original.exercises[0].sets.push({ done: false, reps: null, load: null, durationMs: null });
  await storage.sessions.add(original);
  const variant = (change) => { const r = JSON.parse(JSON.stringify(original)); change(r); return r; };
  const refused = {
    retimed: variant((r) => { r.exercises[0].sets[0].durationMs = 1000; }),
    extraSet: variant((r) => { r.exercises[0].sets.push({ done: true, reps: 5, load: null, durationMs: 1000 }); }),
    statusOnly: variant((r) => { r.status = 'partial'; }),
    valuesOnNotDone: variant((r) => { r.exercises[0].sets[1].reps = 5; }),
    noneDone: variant((r) => { r.exercises[0].sets[0] = { done: false, reps: null, load: null, durationMs: null }; r.status = 'partial'; }),
  };

  for (const [name, record] of Object.entries(refused)) assert.equal((await storage.sessions.correct(record)).ok, false, name);
  assert.deepEqual((await storage.sessions.get('a')).session, original);
});

const DAY = 24 * 60 * 60 * 1000;
function draft(sessionId, fields) {
  return { sessionId, sessionUpdatedAt: '2026-11-28T18:05:00.000Z', savedAt: NOW,
    sets: [{ exercise: 0, set: 0, done: true, kind: null, values: { reps: '9', weight: '140' } }], ...fields };
}

test('a correction draft is kept on the device, read back after a reload, and cleared', () => {
  const local = memoryLocal();
  const storage = WorkoutStorage.create({ local });

  assert.deepEqual(storage.correctionDrafts.save(draft('a')), { ok: true });
  storage.correctionDrafts.save(draft('b'));

  const reloaded = WorkoutStorage.create({ local });
  assert.deepEqual(reloaded.correctionDrafts.load('a', '2026-11-28T18:05:00.000Z', NOW + DAY), { draft: draft('a'), stale: false });
  for (const key of local.keys()) assert.match(key, /^workout/);

  assert.deepEqual(reloaded.correctionDrafts.clear('a'), { ok: true });
  assert.deepEqual(reloaded.correctionDrafts.load('a', '2026-11-28T18:05:00.000Z', NOW), { draft: null, stale: false });
  assert.equal(reloaded.correctionDrafts.load('b', '2026-11-28T18:05:00.000Z', NOW).draft.sessionId, 'b');
});

test('a correction draft older than 7 days is not offered, and is removed', () => {
  const storage = WorkoutStorage.create({ local: memoryLocal() });
  storage.correctionDrafts.save(draft('a'));

  assert.equal(storage.correctionDrafts.load('a', '2026-11-28T18:05:00.000Z', NOW + 7 * DAY).draft.sessionId, 'a');
  assert.deepEqual(storage.correctionDrafts.load('a', '2026-11-28T18:05:00.000Z', NOW + 7 * DAY + 1), { draft: null, stale: false });
  assert.deepEqual(storage.correctionDrafts.load('a', '2026-11-28T18:05:00.000Z', NOW), { draft: null, stale: false }); /* gone */
});

test('a correction draft made from an earlier version of the session is not offered, is removed, and is reported', () => {
  const storage = WorkoutStorage.create({ local: memoryLocal() });
  storage.correctionDrafts.save(draft('a'));

  assert.deepEqual(storage.correctionDrafts.load('a', '2026-11-29T09:00:00.000Z', NOW), { draft: null, stale: true });
  assert.deepEqual(storage.correctionDrafts.load('a', '2026-11-28T18:05:00.000Z', NOW), { draft: null, stale: false });
});

test('saving a draft also removes other expired drafts', () => {
  const local = memoryLocal();
  const storage = WorkoutStorage.create({ local });
  storage.correctionDrafts.save(draft('old', { savedAt: NOW - 8 * DAY }));

  storage.correctionDrafts.save(draft('a'));

  assert.doesNotMatch(local.raw('workout:correction-drafts'), /"old"/);
});

test('with no browser storage, drafts report failure and are never offered, and nothing throws', () => {
  const broken = memoryLocal();
  broken.setItem = () => { throw new Error('SecurityError'); };
  broken.getItem = () => { throw new Error('SecurityError'); };
  for (const local of [broken, null]) {
    const storage = WorkoutStorage.create({ local });
    assert.equal(storage.correctionDrafts.save(draft('a')).ok, false);
    assert.deepEqual(storage.correctionDrafts.load('a', '2026-11-28T18:05:00.000Z', NOW), { draft: null, stale: false });
    assert.equal(storage.correctionDrafts.clear('a').ok, true); /* nothing there to clear */
  }
});

test('a draft whose correction was saved, even after the page moved on or reloaded, is dropped without a message', () => {
  const storage = WorkoutStorage.create({ local: memoryLocal() });
  storage.correctionDrafts.save(draft('a', { savingAs: '2026-11-29T09:00:00.000Z' })); /* Save changes was tapped */

  assert.deepEqual(storage.correctionDrafts.load('a', '2026-11-29T09:00:00.000Z', NOW), { draft: null, stale: false });
  assert.deepEqual(storage.correctionDrafts.load('a', '2026-11-29T09:00:00.000Z', NOW), { draft: null, stale: false }); /* gone */
});

test('a draft whose save failed is still offered', () => {
  const storage = WorkoutStorage.create({ local: memoryLocal() });
  storage.correctionDrafts.save(draft('a', { savingAs: '2026-11-29T09:00:00.000Z' }));

  assert.equal(storage.correctionDrafts.load('a', '2026-11-28T18:05:00.000Z', NOW).draft.sessionId, 'a');
});

test('deleting a session drops its draft, whichever tab the draft was made in', async () => {
  const local = memoryLocal();
  const store = WorkoutStorage.memorySessions();
  const storage = WorkoutStorage.create({ local, sessions: store });
  await storage.sessions.add(sessionRecord('a', '2026-11-28T18:05:00.000Z'));
  WorkoutStorage.create({ local, sessions: store }).correctionDrafts.save(draft('a')); /* another tab */

  await storage.sessions.remove('a', '2026-11-29T09:00:00.000Z');

  assert.equal(local.raw('workout:correction-drafts'), undefined);
});

test('a draft that cannot be saved (storage full) removes the older draft for that session, so old entries are never offered', () => {
  const local = memoryLocal();
  const storage = WorkoutStorage.create({ local });
  storage.correctionDrafts.save(draft('a'));
  const setItem = local.setItem;
  local.setItem = (key, value) => { if (value.length > 300) throw new Error('QuotaExceededError'); setItem(key, value); };

  const bigger = draft('a', { savedAt: NOW + 1, sets: [{ exercise: 0, set: 0, done: true, kind: null, values: { reps: '9'.repeat(400) } }] });
  assert.equal(storage.correctionDrafts.save(bigger).ok, false);

  assert.deepEqual(storage.correctionDrafts.load('a', '2026-11-28T18:05:00.000Z', NOW + 2), { draft: null, stale: false });
});

test('a draft saved with the clock ahead is not kept past 7 days by it', () => {
  const storage = WorkoutStorage.create({ local: memoryLocal() });
  storage.correctionDrafts.save(draft('a', { savedAt: NOW + 30 * DAY }));

  assert.deepEqual(storage.correctionDrafts.load('a', '2026-11-28T18:05:00.000Z', NOW), { draft: null, stale: false });
});

test('the plans with an active session stored are listed, so any page can check them', () => {
  const local = memoryLocal({
    'workout:preview': 'history',
    'workout:unsaved-sessions': '{}',
    'workout:tennis-fullbody:v1': '{}',
    'workout:sprint-day:v1': '{}',
    'other-site:thing:v1': '{}',
  });

  assert.deepEqual(WorkoutStorage.create({ local }).activeSessionPlanIds().sort(), ['sprint-day', 'tennis-fullbody']);
});

test('no plans are listed when storage is blocked', () => {
  const local = memoryLocal();
  Object.defineProperty(local, 'length', { get: () => { throw new Error('SecurityError'); } });

  assert.deepEqual(WorkoutStorage.create({ local }).activeSessionPlanIds(), []);
  assert.deepEqual(WorkoutStorage.create({ local: null }).activeSessionPlanIds(), []);
});

/* ---------- Moving data saved under a plan's former ID (PlanRules.moves builds the list) ---------- */
const MOVES = [{ from: 'tennis-fullbody', to: 'PL-0001' }];
function activeSession(planId, savedAt, fields) {
  return { savedAt, planId, planTitle: 'Pro Tennis Gym Workout', clock: { state: 'paused', elapsed: 60000, ended: false },
    steps: [{ id: 'EX-0001', rows: [{ reps: '6', done: true }] }], ...fields };
}

test('with nothing saved under a former ID, moving changes nothing', async () => {
  const local = memoryLocal({ 'workout:PL-0001:v1': JSON.stringify(activeSession('PL-0001', NOW)) });
  const sessions = WorkoutStorage.memorySessions();
  const other = sessionRecord('b', '2026-11-28T18:05:00.000Z', { planId: 'PL-0001' });
  await sessions.insert(other);
  const before = local.keys().map((k) => [k, local.raw(k)]);

  assert.deepEqual(await WorkoutStorage.create({ local, sessions }).movePlans(MOVES), { ok: true });
  assert.deepEqual(local.keys().map((k) => [k, local.raw(k)]), before);
  assert.deepEqual(await sessions.getAll(), [other]);
  assert.deepEqual(await WorkoutStorage.create({ local, sessions }).movePlans([]), { ok: true });
});

test('an active session under a former ID moves to the current ID, with its plan ID rewritten, and still resumes', async () => {
  const saved = activeSession('tennis-fullbody', NOW);
  const local = memoryLocal({ 'workout:tennis-fullbody:v1': JSON.stringify(saved) });
  const storage = WorkoutStorage.create({ local, sessions: WorkoutStorage.memorySessions() });

  assert.deepEqual(await storage.movePlans(MOVES), { ok: true });

  assert.deepEqual(storage.loadActiveSession('PL-0001'), { ...saved, planId: 'PL-0001' });
  assert.equal(storage.loadActiveSession('tennis-fullbody'), null);
  assert.deepEqual(storage.activeSessionPlanIds(), ['PL-0001']);
});

test('an active session saved before plan IDs were kept moves too, and stays without one', async () => {
  const saved = activeSession(undefined, NOW);
  delete saved.planId;
  const local = memoryLocal({ 'workout:tennis-fullbody:v1': JSON.stringify(saved) });
  const storage = WorkoutStorage.create({ local });

  assert.deepEqual(await storage.movePlans(MOVES), { ok: true });
  assert.deepEqual(storage.loadActiveSession('PL-0001'), saved);
  assert.equal(storage.loadActiveSession('tennis-fullbody'), null);
});

test('an older save with no saved time loses to one under the current ID', async () => {
  const undated = activeSession('tennis-fullbody', undefined);
  delete undated.savedAt;
  const local = memoryLocal({ 'workout:tennis-fullbody:v1': JSON.stringify(undated),
    'workout:PL-0001:v1': JSON.stringify(activeSession('PL-0001', NOW)) });
  const storage = WorkoutStorage.create({ local });

  assert.deepEqual(await storage.movePlans(MOVES), { ok: true });
  assert.deepEqual(storage.loadActiveSession('PL-0001'), activeSession('PL-0001', NOW));
  assert.deepEqual(local.keys(), ['workout:PL-0001:v1']);
});

test('with active sessions under both IDs, the more recently saved one is kept and the other dropped', async () => {
  const older = activeSession('PL-0001', NOW - 60000);
  const newer = activeSession('tennis-fullbody', NOW, { rest: 90 });
  const local = memoryLocal({ 'workout:tennis-fullbody:v1': JSON.stringify(newer), 'workout:PL-0001:v1': JSON.stringify(older) });
  const storage = WorkoutStorage.create({ local });
  assert.deepEqual(await storage.movePlans(MOVES), { ok: true });
  assert.deepEqual(storage.loadActiveSession('PL-0001'), { ...newer, planId: 'PL-0001' });
  assert.equal(local.raw('workout:tennis-fullbody:v1'), undefined);

  const local2 = memoryLocal({ 'workout:tennis-fullbody:v1': JSON.stringify(activeSession('tennis-fullbody', NOW - 60000)),
    'workout:PL-0001:v1': JSON.stringify(activeSession('PL-0001', NOW)) });
  const storage2 = WorkoutStorage.create({ local: local2 });
  assert.deepEqual(await storage2.movePlans(MOVES), { ok: true });
  assert.deepEqual(storage2.loadActiveSession('PL-0001'), activeSession('PL-0001', NOW));
  assert.equal(local2.raw('workout:tennis-fullbody:v1'), undefined);
});

test('History sessions under a former ID get the current ID, keeping their titles, and others are untouched', async () => {
  const sessions = WorkoutStorage.memorySessions();
  const old1 = sessionRecord('a', '2026-11-20T18:05:00.000Z', { planTitle: 'Tennis Gym (old name)' });
  const old2 = sessionRecord('b', '2026-11-21T18:05:00.000Z');
  const other = sessionRecord('c', '2026-11-22T18:05:00.000Z', { planId: 'PL-0002', planTitle: 'Legs' });
  for (const s of [old1, old2, other]) await sessions.insert(s);
  await sessions.update('d', () => null); /* updating an ID that isn't there changes nothing */
  const storage = WorkoutStorage.create({ local: memoryLocal(), sessions });
  await storage.sessions.add(sessionRecord('d', '2026-11-23T18:05:00.000Z'));
  await storage.sessions.remove('d', '2026-11-24T00:00:00.000Z');

  assert.deepEqual(await storage.movePlans(MOVES), { ok: true });

  const byId = Object.fromEntries((await sessions.getAll()).map((s) => [s.id, s]));
  assert.deepEqual(byId.a, { ...old1, planId: 'PL-0001' });
  assert.deepEqual(byId.b, { ...old2, planId: 'PL-0001' });
  assert.deepEqual(byId.c, other);
  assert.deepEqual(byId.d, { id: 'd', updatedAt: '2026-11-24T00:00:00.000Z', deletedAt: '2026-11-24T00:00:00.000Z' });
  assert.deepEqual((await storage.sessions.list()).sessions.map((s) => s.planId), ['PL-0002', 'PL-0001', 'PL-0001']);
});

test('sessions waiting to be saved get the current ID, and are saved to History under it', async () => {
  const local = memoryLocal();
  const store = flakySessions();
  const waiting = sessionRecord('a', '2026-11-28T18:05:00.000Z');
  await WorkoutStorage.create({ local, sessions: store }).sessions.save(waiting);

  store.startWorking();
  const reopened = WorkoutStorage.create({ local, sessions: store });
  assert.deepEqual(await reopened.movePlans(MOVES), { ok: true });
  assert.deepEqual(await reopened.sessions.saveUnsaved(), { ok: true, saved: 1, waiting: 0 });
  assert.deepEqual((await reopened.sessions.list()).sessions, [{ ...waiting, planId: 'PL-0001' }]);
});

test('moving a second time changes nothing more', async () => {
  const local = memoryLocal({ 'workout:tennis-fullbody:v1': JSON.stringify(activeSession('tennis-fullbody', NOW)) });
  const sessions = WorkoutStorage.memorySessions();
  await sessions.insert(sessionRecord('a', '2026-11-20T18:05:00.000Z'));
  const storage = WorkoutStorage.create({ local, sessions });
  await storage.movePlans(MOVES);
  const once = { local: local.keys().map((k) => [k, local.raw(k)]), sessions: await sessions.getAll() };

  let updates = 0;
  const counting = { ...sessions, update: (id, change) => { updates++; return sessions.update(id, change); } };
  assert.deepEqual(await WorkoutStorage.create({ local, sessions: counting }).movePlans(MOVES), { ok: true });

  assert.deepEqual({ local: local.keys().map((k) => [k, local.raw(k)]), sessions: await sessions.getAll() }, once);
  assert.equal(updates, 0);
});

test('a move stopped after writing the current ID but before removing the former one is finished by the next run', async () => {
  const saved = activeSession('tennis-fullbody', NOW);
  /* What the first run left: the new form written, the old one not yet removed */
  const local = memoryLocal({ 'workout:tennis-fullbody:v1': JSON.stringify(saved),
    'workout:PL-0001:v1': JSON.stringify({ ...saved, planId: 'PL-0001' }) });
  const storage = WorkoutStorage.create({ local });

  assert.deepEqual(await storage.movePlans(MOVES), { ok: true });
  assert.deepEqual(local.keys(), ['workout:PL-0001:v1']);
  assert.deepEqual(storage.loadActiveSession('PL-0001'), { ...saved, planId: 'PL-0001' });
});

test('a move the browser refuses is reported, and the active session stays readable under its former ID', async () => {
  const saved = activeSession('tennis-fullbody', NOW);
  const local = memoryLocal({ 'workout:tennis-fullbody:v1': JSON.stringify(saved) });
  const refusing = { ...local, setItem: () => { throw new Error('QuotaExceededError'); }, get length() { return local.length; } };
  const storage = WorkoutStorage.create({ local: refusing });

  const result = await storage.movePlans(MOVES);
  assert.equal(result.ok, false);
  assert.ok(result.error instanceof Error);
  assert.deepEqual(storage.loadActiveSession('tennis-fullbody'), saved);
});

test('a History store that fails is reported, and its sessions stay readable under the former ID', async () => {
  const sessions = WorkoutStorage.memorySessions();
  const old = sessionRecord('a', '2026-11-20T18:05:00.000Z');
  await sessions.insert(old);
  const failing = { ...sessions, update: () => Promise.reject(new Error('disk full')) };
  const local = memoryLocal({ 'workout:tennis-fullbody:v1': JSON.stringify(activeSession('tennis-fullbody', NOW)) });
  const storage = WorkoutStorage.create({ local, sessions: failing });

  const result = await storage.movePlans(MOVES);
  assert.equal(result.ok, false);
  assert.ok(result.error instanceof Error);
  assert.deepEqual(await sessions.getAll(), [old]);
  assert.ok(storage.loadActiveSession('PL-0001'), 'the active session still moved');
});

test('with no session store or no browser storage at all, moving still works where it can and nothing throws', async () => {
  const local = memoryLocal({ 'workout:tennis-fullbody:v1': JSON.stringify(activeSession('tennis-fullbody', NOW)) });
  const noHistory = WorkoutStorage.create({ local, sessions: null });
  assert.deepEqual(await noHistory.movePlans(MOVES), { ok: true });
  assert.ok(noHistory.loadActiveSession('PL-0001'));

  /* Nothing can be read, so there is nothing to move */
  assert.deepEqual(await WorkoutStorage.create({ local: null, sessions: null }).movePlans(MOVES), { ok: true });
});

test('export all gives every History record, deletion markers included, and nothing waiting to be saved or active', async () => {
  const local = memoryLocal();
  const store = WorkoutStorage.memorySessions();
  const storage = WorkoutStorage.create({ local, sessions: store });
  const kept = sessionRecord('kept', '2026-11-20T18:05:00.000Z');
  await storage.sessions.add(kept);
  await storage.sessions.add(sessionRecord('gone', '2026-11-21T18:05:00.000Z'));
  await storage.sessions.remove('gone', '2026-11-22T09:00:00.000Z');
  storage.saveActiveSession('PL-0001', { savedAt: NOW, clock: { state: 'running', elapsed: 1000, ended: false } });
  /* A session whose save failed waits on the device; it isn't in History yet */
  await WorkoutStorage.create({ local, sessions: { insert: () => Promise.reject(new Error('disk full')) } })
    .sessions.save(sessionRecord('waiting', '2026-11-23T18:05:00.000Z'));

  const result = await storage.sessions.exportAll();

  assert.equal(result.ok, true);
  assert.deepEqual(result.records.sort((a, b) => (a.id < b.id ? -1 : 1)), [
    { id: 'gone', updatedAt: '2026-11-22T09:00:00.000Z', deletedAt: '2026-11-22T09:00:00.000Z' },
    kept,
  ]);
});

test('export all reports failure when the store fails or is missing, and nothing throws', async () => {
  const broken = WorkoutStorage.create({ local: memoryLocal(), sessions: { getAll: () => Promise.reject(new Error('cannot read')) } });

  assert.equal((await broken.sessions.exportAll()).ok, false);
  assert.equal((await WorkoutStorage.create({ local: memoryLocal() }).sessions.exportAll()).ok, false);
});

test('the time of the last backup download is remembered on the device, and there is none at first', () => {
  const local = memoryLocal();
  const storage = WorkoutStorage.create({ local, sessions: WorkoutStorage.memorySessions() });
  assert.equal(storage.lastDownload(), null);

  assert.deepEqual(storage.setLastDownload('2026-11-28T19:00:00.000Z'), { ok: true });

  assert.equal(WorkoutStorage.create({ local }).lastDownload(), '2026-11-28T19:00:00.000Z');
});

test('with no browser storage, the last download reads as none and remembering it reports failure', () => {
  const storage = WorkoutStorage.create({ local: null });

  assert.equal(storage.lastDownload(), null);
  assert.equal(storage.setLastDownload('2026-11-28T19:00:00.000Z').ok, false);
});
