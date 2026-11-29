const test = require('node:test');
const assert = require('node:assert/strict');
const WorkoutBackup = require('../app/backup.js');
const SessionRules = require('../app/session.js');
const WorkoutStorage = require('../app/storage.js');

const SESSION = {
  formatVersion: 1, id: 'kept', planId: 'PL-0001', planTitle: 'Pro Tennis Gym Workout',
  startedAt: '2026-11-20T18:05:00.000Z', endedAt: '2026-11-20T19:12:00.000Z', timeZone: 'America/New_York',
  localDate: '2026-11-20', endedBy: 'finish', status: 'completed', trainingMs: 3900000, warmupMs: 0, cooldownMs: 0,
  exercises: [{ exerciseId: 'EX-0001', name: 'Barbell Back Squat', target: { sets: 1, reps: 6 },
    sets: [{ done: true, reps: 6, load: { type: 'weight', lb: 135 }, durationMs: 42000 }] }],
  updatedAt: '2026-11-20T19:12:00.000Z', deletedAt: null,
};
const MARKER = { id: 'gone', updatedAt: '2026-11-22T09:00:00.000Z', deletedAt: '2026-11-22T09:00:00.000Z' };

test('a backup holds every record given, deletion markers included, with the time it was made', () => {
  const now = Date.UTC(2026, 10, 29, 15, 30);

  const file = WorkoutBackup.build([SESSION, MARKER], now, 'America/New_York');

  assert.equal(file.name, 'workout-history-2026-11-29.json');
  assert.deepEqual(JSON.parse(file.text), {
    type: 'workout-history-backup', backupVersion: 1, exportedAt: '2026-11-29T15:30:00.000Z',
    sessions: [SESSION, MARKER],
  });
});

test("the file is named by the device's local date, which can differ from the UTC date", () => {
  /* 03:30 UTC on 29 November is still the evening of 28 November in New York, and the morning of 29 November in Tokyo */
  const now = Date.UTC(2026, 10, 29, 3, 30);

  assert.equal(WorkoutBackup.build([], now, 'America/New_York').name, 'workout-history-2026-11-28.json');
  assert.equal(WorkoutBackup.build([], now, 'Asia/Tokyo').name, 'workout-history-2026-11-29.json');
});

test('an empty history still makes a backup, with no sessions', () => {
  const file = WorkoutBackup.build([], Date.UTC(2026, 10, 29, 15, 30), 'UTC');

  assert.deepEqual(JSON.parse(file.text), {
    type: 'workout-history-backup', backupVersion: 1, exportedAt: '2026-11-29T15:30:00.000Z', sessions: [],
  });
});

/* ---------- Checking a backup file before restoring ---------- */

const fileOf = (sessions, top = {}) => JSON.stringify({ type: 'workout-history-backup', backupVersion: 1, exportedAt: '2026-11-29T15:30:00.000Z', sessions, ...top });

test('a file that isn’t JSON is rejected, saying so', () => {
  const result = WorkoutBackup.check('{ not json');

  assert.equal(result.ok, false);
  assert.match(result.reason, /isn’t a backup file/);
});

test('JSON that isn’t a workout history backup is rejected', () => {
  for(const text of ['null', '[]', '"text"', JSON.stringify({ type: 'something-else', backupVersion: 1, sessions: [] }),
    JSON.stringify({ type: 'workout-history-backup', backupVersion: 1 })]){
    const result = WorkoutBackup.check(text);
    assert.equal(result.ok, false, text);
    assert.match(result.reason, /isn’t a workout history backup/, text);
  }
});

test('a backup from a newer version of the app is rejected, saying to update', () => {
  const result = WorkoutBackup.check(fileOf([], { backupVersion: 2 }));

  assert.equal(result.ok, false);
  assert.match(result.reason, /newer version of the app/);
});

test('a backup of sessions and deletion markers is accepted whole', () => {
  const band = { ...SESSION, id: 'band', exercises: [{ exerciseId: 'EX-0007', name: 'Band Pull-Apart', target: { sets: 2, reps: 15 },
    sets: [{ done: true, reps: 15, load: { type: 'band', level: 'Light' }, durationMs: null },
      { done: false, reps: null, load: null, durationMs: null }] }] };

  const result = WorkoutBackup.check(fileOf([SESSION, MARKER, band]));

  assert.deepEqual(result, { ok: true, records: [SESSION, MARKER, band] });
});

test('an empty backup is accepted', () => {
  assert.deepEqual(WorkoutBackup.check(fileOf([])), { ok: true, records: [] });
});

test('a backup of what this app records passes the check: finished and timed-out sessions, and deletion markers', async () => {
  const row = (changes) => ({ reps: '6', weight: '', band: 'Medium', done: false, doneMode: null, start: null, dur: null, ...changes });
  const started = Date.UTC(2026, 10, 28, 18, 5), ended = Date.UTC(2026, 10, 28, 19, 12);
  const active = (id, state) => ({
    id, planId: 'PL-0001', planTitle: 'Pro Tennis Gym Workout', startedAt: started, timeZone: 'America/New_York', localDate: '2026-11-28',
    endedAt: ended, keepInHistory: true, savedAt: ended, lastActionAt: started, clock: { state, elapsed: 3900000, ended: state === 'finished' },
    phases: [{ elapsed: 360000, on: false, done: true, shelved: false }, { elapsed: 0, on: false, done: false, shelved: false }],
    steps: [
      { id: 'EX-0001', name: 'Barbell Back Squat', target: { sets: 4, reps: 6 }, logsLoad: true, mode: 'weight', rows: [
        row({ weight: '135', done: true, doneMode: 'weight', dur: 0, doneAt: { clock: 1000, at: started + 1000 } }),
        row({ weight: 'abc', done: true, doneMode: 'weight' }), row({})] },
      { id: 'EX-0007', name: 'Band Pull-Apart', target: { sets: 1, reps: 15 }, logsLoad: true, mode: 'band', rows: [
        row({ reps: '15', band: 'Heavy', done: true, doneMode: 'band', dur: 30000, doneAt: { clock: 2000, at: started + 2000 } })] },
      { id: 'EX-0002', name: 'Lateral Bound', target: { sets: 1, reps: 6 }, logsLoad: false, mode: 'weight', rows: [row({ done: true, dur: 20000 })] },
    ],
  });
  const finished = SessionRules.endedSession(active('finished', 'finished'));
  const timedOut = SessionRules.timedOutRecord(active('timed-out', 'running'));
  const storage = WorkoutStorage.create({ local: null, sessions: WorkoutStorage.memorySessions() });
  for(const record of [finished, timedOut, { ...finished, id: 'deleted' }]) assert.equal((await storage.sessions.add(record)).ok, true);
  assert.equal((await storage.sessions.remove('deleted', '2026-11-29T10:00:00.000Z')).ok, true);
  const exported = await storage.sessions.exportAll();

  const result = WorkoutBackup.check(WorkoutBackup.build(exported.records, Date.UTC(2026, 10, 29, 15, 30), 'UTC').text);

  assert.equal(result.ok, true, result.reason);
  assert.equal(result.records.length, 3);
});

/* Each change makes one record invalid, so the whole file is rejected */
const set0 = (changes) => ({ ...SESSION, exercises: [{ ...SESSION.exercises[0], sets: [{ ...SESSION.exercises[0].sets[0], ...changes }] }] });
const INVALID = {
  'a record that isn’t an object': 'session',
  'another format version': { ...SESSION, formatVersion: 2 },
  'no ID': { ...SESSION, id: undefined },
  'an empty ID': { ...SESSION, id: '' },
  'a plan ID that isn’t text': { ...SESSION, planId: 7 },
  'a start that isn’t a time': { ...SESSION, startedAt: 'yesterday' },
  'an updatedAt that isn’t a time': { ...SESSION, updatedAt: '2026-11-20' },
  'a local date that isn’t a date': { ...SESSION, localDate: '20/11/2026' },
  'an unknown way of ending': { ...SESSION, endedBy: 'quit' },
  'an unknown status': { ...SESSION, status: 'great' },
  'a negative training time': { ...SESSION, trainingMs: -1 },
  'a session marked deleted but holding the session': { ...SESSION, deletedAt: '2026-11-22T09:00:00.000Z' },
  'a field the record doesn’t have': { ...SESSION, notes: 'hi' },
  'no exercises list': { ...SESSION, exercises: null },
  'a target that isn’t numbers': { ...SESSION, exercises: [{ ...SESSION.exercises[0], target: { sets: '4', reps: 6 } }] },
  'no set done': set0({ done: false, reps: null, load: null, durationMs: null }),
  'a done set with reps that aren’t whole': set0({ reps: 6.5 }),
  'a done set with an unknown load': set0({ load: { type: 'kettlebell', kg: 16 } }),
  'a done set with a negative weight': set0({ load: { type: 'weight', lb: -5 } }),
  'a done set with an unknown band level': set0({ load: { type: 'band', level: 'Extra heavy' } }),
  'a done set with a negative set time': set0({ durationMs: -1000 }),
  'a not-done set holding reps': { ...SESSION, exercises: [{ ...SESSION.exercises[0], sets: [SESSION.exercises[0].sets[0], { done: false, reps: 6, load: null, durationMs: null }] }] },
  'a marker holding more than its ID and times': { ...MARKER, planId: 'PL-0001' },
  'a marker with no deletion time': { ...MARKER, deletedAt: 'soon' },
};
for(const [what, record] of Object.entries(INVALID)){
  test(`a file holding a record with ${what} is rejected whole`, () => {
    const result = WorkoutBackup.check(fileOf([SESSION, record, MARKER]));

    assert.equal(result.ok, false);
    assert.match(result.reason, /^Entry 2 of 3 /);
  });
}

test('a file with the same ID twice is rejected', () => {
  const result = WorkoutBackup.check(fileOf([SESSION, { ...MARKER, id: SESSION.id }]));

  assert.equal(result.ok, false);
  assert.match(result.reason, /Entry 2 of 2 has the same ID as entry 1/);
});


/* ---------- What a restore would change ---------- */

const at = (hour) => `2026-11-2${hour < 10 ? 5 : 6}T${String(hour % 10).padStart(2, '0')}:00:00.000Z`;
const session = (id, updatedAt, changes = {}) => ({ ...SESSION, id, updatedAt, ...changes });
const marker = (id, updatedAt) => ({ id, updatedAt, deletedAt: updatedAt });
const MOVES = [{ from: 'tennis-fullbody', to: 'PL-0001' }];

test('a new ID is added; for a matching ID the later updatedAt wins, and an equal one keeps what is here', () => {
  const current = [session('older-here', at(1)), session('newer-here', at(5)), session('same', at(3)), session('to-delete', at(1)), session('untouched', at(1))];
  const imported = [session('new', at(2)), session('older-here', at(4), { trainingMs: 1 }), session('newer-here', at(2), { trainingMs: 2 }),
    session('same', at(3), { trainingMs: 3 }), marker('to-delete', at(6))];

  const result = WorkoutBackup.compare(imported, current, MOVES);

  assert.deepEqual(result.counts, { added: 1, updated: 1, deleted: 1, broughtBack: 0, unchanged: 2 });
  assert.deepEqual(result.writes, [imported[0], imported[1], imported[4]]);
});

test('restoring the same file again changes nothing', () => {
  const records = [session('a', at(1)), marker('b', at(2))];

  const result = WorkoutBackup.compare(records, records, MOVES);

  assert.deepEqual(result, { counts: { added: 0, updated: 0, deleted: 0, broughtBack: 0, unchanged: 2 }, writes: [], canBringBack: 0 });
});

test('a session deleted here after the backup was made stays deleted', () => {
  const result = WorkoutBackup.compare([session('a', at(1))], [marker('a', at(2))], MOVES);

  assert.deepEqual(result, { counts: { added: 0, updated: 0, deleted: 0, broughtBack: 0, unchanged: 1 }, writes: [], canBringBack: 1 });
});

test('a session that wins over one deleted here comes back, and counts as updated', () => {
  const corrected = session('a', at(3));

  const result = WorkoutBackup.compare([corrected], [marker('a', at(2))], MOVES);

  assert.deepEqual(result, { counts: { added: 0, updated: 1, deleted: 0, broughtBack: 0, unchanged: 0 }, writes: [corrected], canBringBack: 0 });
});

test('a deletion marker for a session History doesn’t show is kept, but changes nothing shown', () => {
  /* A new marker keeps that session deleted if a later restore brings it; one already deleted here is deleted already */
  const result = WorkoutBackup.compare([marker('never-here', at(1)), marker('gone', at(4))], [marker('gone', at(2))], MOVES);

  assert.deepEqual(result.counts, { added: 0, updated: 0, deleted: 0, broughtBack: 0, unchanged: 2 });
  assert.deepEqual(result.writes, [marker('never-here', at(1)), marker('gone', at(4))]);
});

test('a session recorded under a plan’s former ID is compared under its current ID, keeping its title', () => {
  const here = session('a', at(1), { planId: 'PL-0001' });
  const imported = [session('a', at(1), { planId: 'tennis-fullbody' }), session('b', at(1), { planId: 'tennis-fullbody', planTitle: 'Old title' })];

  const result = WorkoutBackup.compare(imported, [here], MOVES);

  assert.deepEqual(result.counts, { added: 1, updated: 0, deleted: 0, broughtBack: 0, unchanged: 1 });
  assert.deepEqual(result.writes, [session('b', at(1), { planId: 'PL-0001', planTitle: 'Old title' })]);
  assert.equal(imported[1].planId, 'tennis-fullbody', 'the checked records are left as they were');
});

/* ---------- Restoring ---------- */

const memoryLocal = () => {
  const items = new Map();
  return { getItem: (k) => (items.has(k) ? items.get(k) : null), setItem: (k, v) => { items.set(k, String(v)); },
    removeItem: (k) => { items.delete(k); }, get length() { return items.size; }, key: (i) => [...items.keys()][i] ?? null };
};
async function historyWith(records) {
  const store = WorkoutStorage.memorySessions();
  for (const record of records) await store.insert(record);
  return { store, storage: WorkoutStorage.create({ local: memoryLocal(), sessions: store }) };
}
const byId = (list) => [...list].sort((a, b) => (a.id < b.id ? -1 : 1));
async function everything(storage) { return byId((await storage.sessions.exportAll()).records); }

test('restoring adds new sessions, keeps the later updatedAt, deletes by marker, and keeps what is here on an equal one', async () => {
  const { storage } = await historyWith([session('older-here', at(1)), session('newer-here', at(5)), session('same', at(3)),
    session('to-delete', at(1)), session('untouched', at(1))]);
  const imported = [session('new', at(2)), session('older-here', at(4), { trainingMs: 1 }), session('newer-here', at(2), { trainingMs: 2 }),
    session('same', at(3), { trainingMs: 3 }), marker('to-delete', at(6))];

  const result = await WorkoutBackup.restore(storage.sessions, imported, MOVES);

  assert.deepEqual(result, { ok: true, counts: { added: 1, updated: 1, deleted: 1, broughtBack: 0, unchanged: 2 } });
  assert.deepEqual(await everything(storage), [
    session('new', at(2)), session('newer-here', at(5)), session('older-here', at(4), { trainingMs: 1 }),
    session('same', at(3)), marker('to-delete', at(6)), session('untouched', at(1)),
  ]);
});

test('restoring the same file a second time changes nothing', async () => {
  const { storage } = await historyWith([session('here', at(1))]);
  const file = [session('a', at(1)), marker('b', at(2)), session('here', at(3))];
  await WorkoutBackup.restore(storage.sessions, file, MOVES);
  const after = await everything(storage);

  const again = await WorkoutBackup.restore(storage.sessions, file, MOVES);

  assert.deepEqual(again, { ok: true, counts: { added: 0, updated: 0, deleted: 0, broughtBack: 0, unchanged: 3 } });
  assert.deepEqual(await everything(storage), after);
});

test('restoring a backup made before a session was deleted here keeps it deleted', async () => {
  const { storage } = await historyWith([session('a', at(1))]);
  await storage.sessions.remove('a', at(2));

  const result = await WorkoutBackup.restore(storage.sessions, [session('a', at(1))], MOVES);

  assert.deepEqual(result, { ok: true, counts: { added: 0, updated: 0, deleted: 0, broughtBack: 0, unchanged: 1 } });
  assert.deepEqual(await everything(storage), [marker('a', at(2))]);
  assert.deepEqual((await storage.sessions.list()).sessions, []);
});

test('a session restored from under a plan’s former ID is stored under its current ID, keeping its title', async () => {
  const { storage } = await historyWith([]);

  await WorkoutBackup.restore(storage.sessions, [session('b', at(1), { planId: 'tennis-fullbody', planTitle: 'Old title' })], MOVES);

  assert.deepEqual(await everything(storage), [session('b', at(1), { planId: 'PL-0001', planTitle: 'Old title' })]);
});

test('with no plan moves (the plan index didn’t load), restore still stores sessions as the file has them', async () => {
  const { storage } = await historyWith([]);

  const result = await WorkoutBackup.restore(storage.sessions, [session('b', at(1), { planId: 'tennis-fullbody' })], []);

  assert.equal(result.ok, true);
  assert.deepEqual(await everything(storage), [session('b', at(1), { planId: 'tennis-fullbody' })]);
});

test('a change made since the file was compared, as in another tab, is not overwritten by an older record', async () => {
  const { storage } = await historyWith([session('a', at(1))]);
  const file = [session('a', at(3), { trainingMs: 1 })];
  assert.deepEqual(WorkoutBackup.compare(file, await everything(storage), MOVES).counts, { added: 0, updated: 1, deleted: 0, broughtBack: 0, unchanged: 0 });
  await storage.sessions.remove('a', at(4)); /* in another tab, before Restore is tapped */

  const result = await WorkoutBackup.restore(storage.sessions, file, MOVES);

  assert.deepEqual(result, { ok: true, counts: { added: 0, updated: 0, deleted: 0, broughtBack: 0, unchanged: 1 } });
  assert.deepEqual(await everything(storage), [marker('a', at(4))]);
});

test('a restore the store fails partway through changes nothing, and says so', async () => {
  const { store, storage: plain } = await historyWith([session('here', at(1))]);
  /* Fails on the second record, after choosing the first */
  let calls = 0;
  const failing = { ...store, merge: (list, choose) => store.merge(list, (mine, record) => {
    if (++calls === 2) throw new Error('disk full');
    return choose(mine, record);
  }) };
  const storage = WorkoutStorage.create({ local: memoryLocal(), sessions: failing });

  const result = await WorkoutBackup.restore(storage.sessions, [session('new', at(2)), session('here', at(3))], MOVES);

  assert.equal(result.ok, false);
  assert.match(result.error.message, /disk full/);
  assert.deepEqual(await everything(plain), [session('here', at(1))]);
});

test('with no session store on the device, restore reports failure and nothing throws', async () => {
  const storage = WorkoutStorage.create({ local: memoryLocal() });

  assert.equal((await WorkoutBackup.restore(storage.sessions, [session('a', at(1))], MOVES)).ok, false);
});

test('a correction draft for a session the restore deletes is dropped, and one for a session it updates is reported as dropped', async () => {
  const local = memoryLocal();
  const store = WorkoutStorage.memorySessions();
  await store.insert(session('deleted', at(1)));
  await store.insert(session('updated', at(1)));
  await store.insert(session('kept', at(1)));
  const storage = WorkoutStorage.create({ local, sessions: store });
  const draft = (id) => ({ sessionId: id, sessionUpdatedAt: at(1), savedAt: Date.parse(at(2)), sets: [] });
  ['deleted', 'updated', 'kept'].forEach((id) => storage.correctionDrafts.save(draft(id)));

  await WorkoutBackup.restore(storage.sessions, [marker('deleted', at(3)), session('updated', at(3))], MOVES);

  /* Asked for the version it was made from, the deleted session's draft would still be offered had it been kept */
  assert.deepEqual(storage.correctionDrafts.load('deleted', at(1), Date.parse(at(4))), { draft: null, stale: false });
  assert.deepEqual(storage.correctionDrafts.load('updated', at(3), Date.parse(at(4))), { draft: null, stale: true });
  assert.deepEqual(storage.correctionDrafts.load('kept', at(1), Date.parse(at(4))), { draft: draft('kept'), stale: false });
});

/* ---------- Bringing back deleted sessions ---------- */

const RESTORED_AT = Date.parse('2026-11-29T12:00:00.000Z');

test('the comparison says how many deleted sessions the file could bring back, and off by default brings none', () => {
  const current = [marker('deleted', at(2)), marker('deleted-too', at(2)), marker('gone', at(2))];
  const imported = [session('deleted', at(1)), session('deleted-too', at(1)), marker('gone', at(1))];

  const result = WorkoutBackup.compare(imported, current, MOVES);

  assert.equal(result.canBringBack, 2);
  assert.deepEqual(result.counts, { added: 0, updated: 0, deleted: 0, broughtBack: 0, unchanged: 3 });
  assert.deepEqual(result.writes, []);
});

test('bringing back deleted sessions stores them as the file has them, changed at the time of the restore', () => {
  const current = [marker('deleted', at(2)), session('here', at(1))];
  const imported = [session('deleted', at(1)), session('here', at(1)), session('new', at(1))];

  const result = WorkoutBackup.compare(imported, current, MOVES, { bringBack: true, now: RESTORED_AT });

  assert.deepEqual(result.counts, { added: 1, updated: 0, deleted: 0, broughtBack: 1, unchanged: 1 });
  assert.deepEqual(result.writes, [session('deleted', '2026-11-29T12:00:00.000Z'), session('new', at(1))]);
});

test('restoring with deleted sessions brought back stores them changed at the time of the restore, and lists them again', async () => {
  const { storage } = await historyWith([session('deleted', at(1)), session('here', at(1))]);
  await storage.sessions.remove('deleted', at(2));
  const file = [session('deleted', at(1)), marker('here', at(3))];

  const result = await WorkoutBackup.restore(storage.sessions, file, MOVES, { bringBack: true, now: RESTORED_AT });

  assert.deepEqual(result, { ok: true, counts: { added: 0, updated: 0, deleted: 1, broughtBack: 1, unchanged: 0 } });
  assert.deepEqual(await everything(storage), [session('deleted', '2026-11-29T12:00:00.000Z'), marker('here', at(3))]);
  assert.deepEqual((await storage.sessions.list()).sessions.map((s) => s.id), ['deleted']);
});

test('a session brought back stays when a later restore holds its marker, and restoring again changes nothing, ticked or not', async () => {
  const { storage } = await historyWith([session('a', at(1))]);
  const older = [session('a', at(1))];
  await storage.sessions.remove('a', at(2));
  const laterBackup = (await storage.sessions.exportAll()).records; /* holds the marker */
  await WorkoutBackup.restore(storage.sessions, older, MOVES, { bringBack: true, now: RESTORED_AT });
  const after = await everything(storage);

  for (const [file, options] of [[laterBackup, {}], [older, {}], [older, { bringBack: true, now: RESTORED_AT + 60000 }]]) {
    const again = await WorkoutBackup.restore(storage.sessions, file, MOVES, options);
    assert.deepEqual(again.counts, { added: 0, updated: 0, deleted: 0, broughtBack: 0, unchanged: 1 });
  }
  assert.deepEqual(await everything(storage), after);
});

test('a session brought back is changed after its marker even if the clock is behind it', async () => {
  const { storage } = await historyWith([session('a', at(1))]);
  await storage.sessions.remove('a', '2026-11-29T12:00:00.000Z');

  await WorkoutBackup.restore(storage.sessions, [session('a', at(1))], MOVES, { bringBack: true, now: Date.parse('2026-11-29T11:00:00.000Z') });

  assert.deepEqual(await everything(storage), [session('a', '2026-11-29T12:00:00.001Z')]);
});

test('a session no longer deleted here by the time of the restore, as when another tab restored it, follows the usual rule', async () => {
  const { storage } = await historyWith([session('a', at(1))]);
  await storage.sessions.remove('a', at(2));
  const file = [session('a', at(1))];
  assert.equal(WorkoutBackup.compare(file, await everything(storage), MOVES).canBringBack, 1);
  /* In another tab, before Restore is tapped: a newer copy of the session is restored there */
  await WorkoutBackup.restore(storage.sessions, [session('a', at(3), { trainingMs: 1 })], MOVES);

  const result = await WorkoutBackup.restore(storage.sessions, file, MOVES, { bringBack: true, now: RESTORED_AT });

  assert.deepEqual(result.counts, { added: 0, updated: 0, deleted: 0, broughtBack: 0, unchanged: 1 });
  assert.deepEqual(await everything(storage), [session('a', at(3), { trainingMs: 1 })]);
});
