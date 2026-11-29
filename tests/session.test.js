const test = require('node:test');
const assert = require('node:assert/strict');
const SessionRules = require('../plans/session.js');

test('at least 75% of sets done is completed, below it is partial, with no rounding', () => {
  assert.equal(SessionRules.status(30, 40, 'finish'), 'completed');
  assert.equal(SessionRules.status(29, 40, 'finish'), 'partial');
  assert.equal(SessionRules.status(22, 30, 'finish'), 'partial'); /* 73.3% */
  assert.equal(SessionRules.status(3, 4, 'finish'), 'completed');
  assert.equal(SessionRules.status(40, 40, 'finish'), 'completed');
});

test('no sets done means no session', () => {
  assert.equal(SessionRules.status(0, 40, 'finish'), null);
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

test('a session ID is a random UUID made without crypto.randomUUID (plain HTTP on a local network)', () => {
  const crypto = { getRandomValues: (bytes) => { bytes.fill(0xff); return bytes; } }; /* no randomUUID */

  assert.equal(SessionRules.newId(crypto), 'ffffffff-ffff-4fff-bfff-ffffffffffff');
});

const STARTED = Date.UTC(2026, 10, 28, 18, 5); /* 13:05 in New York */
const ENDED = Date.UTC(2026, 10, 28, 19, 12);

function row(fields) {
  return { reps: '6', weight: '', band: 'Medium', weightTouched: false, bandTouched: false, repsTouched: false,
    done: false, doneMode: null, start: null, dur: null, ...fields };
}

/* An active session as workout.html saves it once Finish is confirmed */
function finishedActive(overrides) {
  return {
    savedAt: ENDED + 5000,
    id: '0b6f8c1e-8d3a-4a57-9c2e-3f1d2a4b5c6d',
    planId: 'tennis-fullbody',
    planTitle: 'Pro Tennis Gym Workout',
    startedAt: STARTED,
    timeZone: 'America/New_York',
    localDate: '2026-11-28',
    endedAt: ENDED,
    keepInHistory: true,
    clock: { state: 'finished', elapsed: 3900000, ended: true },
    rest: 60,
    phases: [
      { elapsed: 360000, on: false, done: true, shelved: false },
      { elapsed: 300000, on: false, done: true, shelved: false },
    ],
    steps: [
      {
        id: 'EX-0001', name: 'Barbell Back Squat', target: { sets: 4, reps: 6 }, logsLoad: true, mode: 'weight',
        plan: { mode: 'weight', band: 'Medium', weight: '135', reps: 6 },
        rows: [
          row({ weight: '135', done: true, doneMode: 'weight', dur: 42000 }),
          row({ reps: '5', weight: '', done: true, doneMode: 'weight', dur: 40000 }), /* blank weight */
          row({ reps: '6', weight: 'abc', done: true, doneMode: 'weight', dur: null }), /* invalid weight, no time */
          row({ weight: '135' }), /* not done */
        ],
      },
      {
        id: 'EX-0002', name: 'Lateral Bound', target: { sets: 4, reps: 6 }, logsLoad: false, mode: 'weight',
        plan: { mode: 'weight', band: 'Medium', weight: '', reps: 6 },
        rows: [row({ done: true, doneMode: 'weight', dur: 30000 }), row({}), row({}), row({}), row({})], /* a set added */
      },
      {
        id: 'EX-0009', name: 'Half-Kneeling Cable Chop', target: { sets: 4, reps: 10 }, logsLoad: true, mode: 'weight',
        plan: { mode: 'band', band: 'Heavy', weight: '', reps: 10 },
        rows: [ /* switched to weight after this band set was done; sets removed */
          row({ reps: '10', weight: '20', band: 'Heavy', done: true, doneMode: 'band', dur: 35000 }),
        ],
      },
    ],
    ...overrides,
  };
}

test('a finished workout becomes a session record of what was in the workout when it ended', () => {
  const record = SessionRules.buildRecord(finishedActive(), 'finish', ENDED);

  assert.deepEqual(record, {
    formatVersion: 1,
    id: '0b6f8c1e-8d3a-4a57-9c2e-3f1d2a4b5c6d',
    planId: 'tennis-fullbody',
    planTitle: 'Pro Tennis Gym Workout',
    startedAt: '2026-11-28T18:05:00.000Z',
    endedAt: '2026-11-28T19:12:00.000Z',
    timeZone: 'America/New_York',
    localDate: '2026-11-28',
    endedBy: 'finish',
    status: 'partial', /* 5 of 10 sets */
    trainingMs: 3900000,
    warmupMs: 360000,
    cooldownMs: 300000,
    exercises: [
      {
        exerciseId: 'EX-0001', name: 'Barbell Back Squat', target: { sets: 4, reps: 6 },
        sets: [
          { done: true, reps: 6, load: { type: 'weight', lb: 135 }, durationMs: 42000 },
          { done: true, reps: 5, load: null, durationMs: 40000 },
          { done: true, reps: 6, load: null, durationMs: null },
          { done: false, reps: null, load: null, durationMs: null },
        ],
      },
      {
        exerciseId: 'EX-0002', name: 'Lateral Bound', target: { sets: 4, reps: 6 },
        sets: [
          { done: true, reps: 6, load: null, durationMs: 30000 },
          { done: false, reps: null, load: null, durationMs: null },
          { done: false, reps: null, load: null, durationMs: null },
          { done: false, reps: null, load: null, durationMs: null },
          { done: false, reps: null, load: null, durationMs: null },
        ],
      },
      {
        exerciseId: 'EX-0009', name: 'Half-Kneeling Cable Chop', target: { sets: 4, reps: 10 },
        sets: [{ done: true, reps: 10, load: { type: 'band', level: 'Heavy' }, durationMs: 35000 }],
      },
    ],
    updatedAt: '2026-11-28T19:12:00.000Z',
    deletedAt: null,
  });
});

test('a session record tells how many of its sets were done', () => {
  const record = SessionRules.buildRecord(finishedActive(), 'finish', ENDED);

  assert.deepEqual(SessionRules.setCounts(record), { done: 5, total: 10 });
});

test('status counts the sets in the workout when it ended, so removing unfinished sets raises it', () => {
  const active = finishedActive();
  active.steps[1].rows = active.steps[1].rows.slice(0, 1); /* 5 of 6 sets */

  assert.equal(SessionRules.buildRecord(active, 'finish', ENDED).status, 'completed');
});

test('a done set with blank reps is kept as 0 reps, as the Summary shows it', () => {
  const active = finishedActive();
  active.steps[0].rows[0].reps = '';

  assert.equal(SessionRules.buildRecord(active, 'finish', ENDED).exercises[0].sets[0].reps, 0);
});

test('a workout with no sets done gives no session record', () => {
  const active = finishedActive();
  active.steps.forEach((step) => step.rows.forEach((r) => { r.done = false; }));

  assert.equal(SessionRules.buildRecord(active, 'finish', ENDED), null);
});

test('a workout finished with the history preview on is kept as a session ended by Finish', () => {
  const record = SessionRules.endedSession(finishedActive());

  assert.equal(record.endedBy, 'finish');
  assert.equal(record.endedAt, '2026-11-28T19:12:00.000Z');
  assert.equal(record.id, '0b6f8c1e-8d3a-4a57-9c2e-3f1d2a4b5c6d');
});

test('the same finished workout always gives the same record, so saving it again changes nothing', () => {
  assert.deepEqual(SessionRules.endedSession(finishedActive()), SessionRules.endedSession(finishedActive({ savedAt: ENDED + 99999 })));
});

test('a workout that ended before the preview was turned on is not kept', () => {
  assert.equal(SessionRules.endedSession(finishedActive({ keepInHistory: undefined })), null);
  assert.equal(SessionRules.endedSession(finishedActive({ keepInHistory: false })), null);
});

test('an active session still going, or never started, is not kept yet', () => {
  for (const state of ['running', 'paused', 'idle']) {
    assert.equal(SessionRules.endedSession(finishedActive({ clock: { state, elapsed: 1000, ended: false } })), null, state);
  }
  assert.equal(SessionRules.endedSession(null), null);
});

const PLAN = {
  id: 'tennis-fullbody',
  title: 'Pro Tennis Gym Workout',
  legacySaveOrder: ['EX-0001', 'EX-0002'],
  exercises: [
    { id: 'EX-0001', name: 'Barbell Back Squat', sets: 4, reps: 6, logsLoad: true },
    { id: 'EX-0002', name: 'Lateral Bound', sets: 4, reps: 6, logsLoad: false },
  ],
};

/* Exactly what workout.html saved before this change: a paused workout, 30.5 minutes on the clock */
const OLD_SAVE = JSON.parse('{"savedAt":1795804200000,"clock":{"state":"paused","elapsed":1830000,"ended":false},'
  + '"rest":60,"phases":[{"elapsed":300000,"on":false,"done":true,"shelved":false},'
  + '{"elapsed":0,"on":false,"done":false,"shelved":false}],'
  + '"steps":[{"id":"EX-0001","mode":"weight","plan":{"mode":"weight","band":"Medium","weight":"135","reps":6},'
  + '"rows":[{"reps":"6","weight":"135","band":"Medium","weightTouched":true,"bandTouched":false,'
  + '"repsTouched":false,"done":true,"doneMode":"weight","dur":41000}]},'
  + '{"id":"EX-0002","mode":"weight","plan":{"mode":"weight","band":"Medium","weight":"","reps":6},'
  + '"rows":[{"reps":"6","weight":"","band":"Medium","weightTouched":false,"bandTouched":false,'
  + '"repsTouched":false,"done":false,"start":1795804100000}]}]}');
const CRYPTO = { getRandomValues: (bytes) => bytes.fill(0xab) };

test('an active session saved before this change gets an ID and plan information, losing nothing', () => {
  const before = structuredClone(OLD_SAVE);

  const upgraded = SessionRules.upgrade(OLD_SAVE, PLAN, 'America/New_York', CRYPTO);

  assert.deepEqual(OLD_SAVE, before, 'the saved data itself is left alone');
  const { id, planId, planTitle, startedAt, timeZone, localDate, steps, ...rest } = upgraded;
  const { steps: oldSteps, ...oldRest } = before;
  assert.deepEqual(rest, oldRest);
  assert.match(id, UUID);
  assert.equal(planId, 'tennis-fullbody');
  assert.equal(planTitle, 'Pro Tennis Gym Workout');
  assert.equal(startedAt, 1795804200000 - 1830000, 'estimated from the saved time and the clock');
  assert.equal(timeZone, 'America/New_York');
  assert.equal(localDate, '2026-11-27'); /* saved at 13:30 on 27 Nov in New York */
  assert.deepEqual(steps, [
    { ...oldSteps[0], name: 'Barbell Back Squat', target: { sets: 4, reps: 6 }, logsLoad: true },
    { ...oldSteps[1], name: 'Lateral Bound', target: { sets: 4, reps: 6 }, logsLoad: false },
  ]);
});

test('upgrading keeps what a newer save already has', () => {
  const active = finishedActive();

  assert.deepEqual(SessionRules.upgrade(active, PLAN, 'Asia/Tokyo', CRYPTO), active);
});

test('saves from before exercise IDs were kept follow the plan’s old save order', () => {
  const old = structuredClone(OLD_SAVE);
  old.steps.forEach((step) => delete step.id);

  const upgraded = SessionRules.upgrade(old, PLAN, 'America/New_York', CRYPTO);

  assert.deepEqual(upgraded.steps.map((s) => [s.id, s.name]), [['EX-0001', 'Barbell Back Squat'], ['EX-0002', 'Lateral Bound']]);
});

test('a workout not yet started gets no session ID when upgraded', () => {
  const idle = { ...structuredClone(OLD_SAVE), clock: { state: 'idle', elapsed: 0, ended: false } };

  const upgraded = SessionRules.upgrade(idle, PLAN, 'America/New_York', CRYPTO);

  assert.equal(upgraded.id, undefined);
  assert.equal(upgraded.startedAt, undefined);
  assert.equal(upgraded.planId, 'tennis-fullbody');
});

test('a workout that was finished before this change gets an ID but is not added to history', () => {
  const finished = { ...structuredClone(OLD_SAVE), clock: { state: 'finished', elapsed: 1830000, ended: true } };

  const upgraded = SessionRules.upgrade(finished, PLAN, 'America/New_York', CRYPTO);

  assert.match(upgraded.id, UUID);
  assert.equal(SessionRules.endedSession(upgraded), null);
});

test("Start Workout gives the session its ID, start time, time zone and the date at the start", () => {
  const lateEvening = Date.UTC(2026, 10, 29, 3, 30); /* 22:30 on 28 Nov in New York, 12:30 on 29 Nov in Tokyo */
  const crypto = { getRandomValues: (bytes) => bytes.fill(0xff) };

  assert.deepEqual(SessionRules.start(lateEvening, 'America/New_York', crypto), {
    id: 'ffffffff-ffff-4fff-bfff-ffffffffffff',
    startedAt: lateEvening,
    timeZone: 'America/New_York',
    localDate: '2026-11-28',
  });
  assert.equal(SessionRules.start(lateEvening, 'Asia/Tokyo', crypto).localDate, '2026-11-29');
});

test('session IDs are still made where the browser has no crypto at all', () => {
  const ids = new Set([SessionRules.newId(null), SessionRules.newId(null), SessionRules.newId(undefined)]);

  assert.equal(ids.size, 3);
  for (const id of ids) assert.match(id, UUID);
});

test('an exercise is named from the library by its ID, so a corrected library name shows on old sessions', () => {
  const library = { exercises: [{ id: 'EX-0001', name: 'Back Squat (Barbell)' }] };

  assert.equal(SessionRules.exerciseName({ exerciseId: 'EX-0001', name: 'Barbell Back Squat' }, library), 'Back Squat (Barbell)');
});

test('the saved name is used when the library could not load or no longer has the exercise', () => {
  const saved = { exerciseId: 'EX-0099', name: 'Barbell Back Squat' };

  assert.equal(SessionRules.exerciseName(saved, null), 'Barbell Back Squat');
  assert.equal(SessionRules.exerciseName(saved, { exercises: [{ id: 'EX-0001', name: 'Other' }] }), 'Barbell Back Squat');
});
