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
  const { id, planId, planTitle, startedAt, timeZone, localDate, steps, lastActionAt, ...rest } = upgraded;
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

/* A saved session to correct: a squat (logs load: two weighted sets, one band, one not done)
   and a bodyweight bound (logs no load) */
function savedSession() {
  return {
    formatVersion: 1, id: 'S1', planId: 'tennis-fullbody', planTitle: 'Pro Tennis Gym Workout',
    startedAt: '2026-11-28T18:05:00.000Z', endedAt: '2026-11-28T19:12:00.000Z',
    timeZone: 'America/New_York', localDate: '2026-11-28', endedBy: 'finish', status: 'completed',
    trainingMs: 3900000, warmupMs: 360000, cooldownMs: 300000,
    exercises: [
      { exerciseId: 'EX-0001', name: 'Barbell Back Squat', target: { sets: 4, reps: 6 }, sets: [
        { done: true, reps: 6, load: { type: 'weight', lb: 135 }, durationMs: 42000 },
        { done: true, reps: 6, load: { type: 'weight', lb: 125 }, durationMs: 40000 },
        { done: true, reps: 5, load: { type: 'band', level: 'Medium' }, durationMs: 39000 },
        { done: false, reps: null, load: null, durationMs: null },
      ] },
      { exerciseId: 'EX-0002', name: 'Lateral Bound', target: { sets: 4, reps: 6 }, sets: [
        { done: true, reps: 6, load: null, durationMs: 20000 },
      ] },
    ],
    updatedAt: '2026-11-28T19:12:00.000Z', deletedAt: null,
  };
}
const LIBRARY = { exercises: [{ id: 'EX-0001', name: 'Barbell Back Squat', load: 'weight-or-band' },
  { id: 'EX-0002', name: 'Lateral Bound', load: 'none' }] };
const CORRECTED_AT = Date.UTC(2026, 10, 29, 9, 0);

test('a correction changes reps and load on done sets, sets updatedAt, and leaves everything else as it was', () => {
  const before = savedSession();
  const result = SessionRules.correct(before, [
    { exercise: 0, set: 0, reps: '8', weight: '145.5' },
    { exercise: 0, set: 2, reps: '0', band: 'Heavy' },
    { exercise: 1, set: 0, reps: '10' },
  ], CORRECTED_AT, LIBRARY);

  const expected = savedSession();
  expected.exercises[0].sets[0] = { done: true, reps: 8, load: { type: 'weight', lb: 145.5 }, durationMs: 42000 };
  expected.exercises[0].sets[2] = { done: true, reps: 0, load: { type: 'band', level: 'Heavy' }, durationMs: 39000 };
  expected.exercises[1].sets[0] = { done: true, reps: 10, load: null, durationMs: 20000 };
  expected.updatedAt = '2026-11-29T09:00:00.000Z';
  assert.deepEqual(result, { ok: true, changed: true, record: expected });
  assert.deepEqual(before, savedSession()); /* the saved session itself isn't changed */
});

test('a weight cannot be cleared: every done set of an exercise that logs load needs one', () => {
  for (const weight of ['', '  ', null]) {
    const result = SessionRules.correct(savedSession(), [{ exercise: 0, set: 0, weight }], CORRECTED_AT, LIBRARY);

    assert.deepEqual(result, { ok: false, problems: [{ exercise: 0, set: 0, field: 'weight', message: 'Enter the weight in lb.' }] });
  }
});

test('a session recorded with a missing weight can only be saved once that weight is entered', () => {
  const recorded = savedSession();
  recorded.exercises[0].sets[1].load = null;

  assert.deepEqual(SessionRules.correct(recorded, [{ exercise: 0, set: 0, reps: '7' }], CORRECTED_AT, LIBRARY),
    { ok: false, problems: [{ exercise: 0, set: 1, field: 'weight', message: 'Enter the weight in lb.' }] });
  const fixed = SessionRules.correct(recorded, [{ exercise: 0, set: 1, weight: '95' }], CORRECTED_AT, LIBRARY);
  assert.equal(fixed.ok, true);
  assert.deepEqual(fixed.record.exercises[0].sets[1].load, { type: 'weight', lb: 95 });
});

test('without the library nothing can be corrected, because whether an exercise takes a weight is not guessed', () => {
  const problem = { exercise: null, set: null, field: 'library',
    message: 'The exercise library couldn’t be loaded, so this session can’t be corrected now. Try again later.' };

  assert.deepEqual(SessionRules.correct(savedSession(), [{ exercise: 0, set: 0, reps: '7' }], CORRECTED_AT, null),
    { ok: false, problems: [problem] });
  const missingOne = { exercises: [LIBRARY.exercises[0]] }; /* the bound, which has a done set, isn't in it */
  assert.deepEqual(SessionRules.correct(savedSession(), [{ exercise: 0, set: 0, reps: '7' }], CORRECTED_AT, missingOne).problems[0].field, 'library');
});

test('reps that are not a whole number of 0 or more are refused with a message', () => {
  for (const reps of ['', '-1', '6.5', 'six', '1e2', null]) {
    const result = SessionRules.correct(savedSession(), [{ exercise: 0, set: 0, reps }], CORRECTED_AT, LIBRARY);

    assert.equal(result.ok, false, `reps ${JSON.stringify(reps)}`);
    assert.deepEqual(result.problems, [{ exercise: 0, set: 0, field: 'reps', message: 'Reps must be a whole number, 0 or more.' }]);
  }
});

test('a weight that is not a number of 0 or more is refused with a message', () => {
  for (const weight of ['-5', 'heavy', '1e2', 'Infinity', '12lb']) {
    const result = SessionRules.correct(savedSession(), [{ exercise: 0, set: 0, weight }], CORRECTED_AT, LIBRARY);

    assert.equal(result.ok, false, `weight ${JSON.stringify(weight)}`);
    assert.deepEqual(result.problems, [{ exercise: 0, set: 0, field: 'weight', message: 'Weight must be a number of lb, 0 or more.' }]);
  }
  assert.deepEqual(SessionRules.correct(savedSession(), [{ exercise: 0, set: 0, weight: '0' }], CORRECTED_AT, LIBRARY)
    .record.exercises[0].sets[0].load, { type: 'weight', lb: 0 });
});

test('a correction with any refused entry changes nothing, and every problem is reported', () => {
  const result = SessionRules.correct(savedSession(), [
    { exercise: 0, set: 0, reps: '7', weight: '-1' },
    { exercise: 0, set: 1, reps: 'x' },
  ], CORRECTED_AT, LIBRARY);

  assert.equal(result.ok, false);
  assert.equal(result.record, undefined);
  assert.deepEqual(result.problems.map((p) => [p.exercise, p.set, p.field]), [[0, 0, 'weight'], [0, 1, 'reps']]);
});

function problemFor(edit) {
  const result = SessionRules.correct(savedSession(), [edit], CORRECTED_AT, LIBRARY);
  assert.equal(result.ok, false, JSON.stringify(edit));
  return result.problems[0];
}

test('only done sets can be corrected', () => {
  assert.deepEqual(problemFor({ exercise: 0, set: 3, reps: '6' }),
    { exercise: 0, set: 3, field: 'set', message: 'Only done sets can be corrected.' });
  assert.equal(problemFor({ exercise: 0, set: 9, reps: '6' }).field, 'set'); /* no such set */
  assert.equal(problemFor({ exercise: 5, set: 0, reps: '6' }).field, 'set'); /* no such exercise */
});

test('a set cannot be switched between weight and band', () => {
  assert.deepEqual(problemFor({ exercise: 0, set: 2, weight: '135' }),
    { exercise: 0, set: 2, field: 'weight', message: 'A band set can’t be changed to a weight.' });
  assert.deepEqual(problemFor({ exercise: 0, set: 0, band: 'Heavy' }),
    { exercise: 0, set: 0, field: 'band', message: 'Only a band set can have a band level.' });
  assert.equal(problemFor({ exercise: 0, set: 1, band: 'Heavy' }).field, 'band'); /* a weight set */
  assert.equal(problemFor({ exercise: 0, set: 0, weight: '135', band: 'Heavy' }).field, 'band');
});

test('a band level must be Light, Medium or Heavy', () => {
  assert.deepEqual(problemFor({ exercise: 0, set: 2, band: 'Extra heavy' }),
    { exercise: 0, set: 2, field: 'band', message: 'Band level must be Light, Medium or Heavy.' });
});

test('no weight can be added on an exercise that logs no load', () => {
  assert.deepEqual(problemFor({ exercise: 1, set: 0, weight: '20' }),
    { exercise: 1, set: 0, field: 'weight', message: 'This exercise logs no weight.' });
});

test('a correction that changes nothing keeps the record as it was, updatedAt included', () => {
  const before = savedSession();
  const result = SessionRules.correct(before, [{ exercise: 0, set: 0, reps: ' 6 ', weight: '135.0' }, { exercise: 0, set: 2, band: 'Medium' }],
    CORRECTED_AT, LIBRARY);

  assert.deepEqual(result, { ok: true, changed: false, record: before });
});

/* An active session's step for the Finish check: rows as the workout page saves them */
function finishStep(fields, rows) {
  return { id: 'EX-0001', name: 'Barbell Back Squat', target: { sets: 2, reps: 6 }, logsLoad: true, mode: 'weight', ...fields,
    rows: rows.map((r) => row({ done: true, doneMode: fields.mode || 'weight', ...r })) };
}

test('Finish finds done sets with no reps, or no weight on an exercise that logs load', () => {
  const active = { steps: [
    finishStep({}, [{ reps: '6', weight: '135' }, { reps: '', weight: '135' }, { reps: '6', weight: '' }, { reps: '6', weight: '-5' }]),
    finishStep({ id: 'EX-0002', name: 'Lateral Bound', logsLoad: false }, [{ reps: '6', weight: '' }]),
    finishStep({ mode: 'band' }, [{ reps: '6', band: 'Heavy' }, { reps: '6.5', band: 'Heavy' }]),
  ] };

  assert.deepEqual(SessionRules.missingEntries(active), [
    { step: 0, row: 1, field: 'reps' },
    { step: 0, row: 2, field: 'weight' },
    { step: 0, row: 3, field: 'weight' },
    { step: 2, row: 1, field: 'reps' },
  ]);
});

test('sets not done are not checked at Finish', () => {
  const active = { steps: [finishStep({}, [{ done: false, doneMode: null, reps: '', weight: '' }])] };

  assert.deepEqual(SessionRules.missingEntries(active), []);
});

test('a done set marked not done loses its reps, load and set time, and status follows the 75% rule again', () => {
  const result = SessionRules.correct(savedSession(), [{ exercise: 0, set: 0, done: false }], CORRECTED_AT, LIBRARY);

  const expected = savedSession();
  expected.exercises[0].sets[0] = { done: false, reps: null, load: null, durationMs: null };
  expected.status = 'partial'; /* 3 of 5 sets done */
  expected.updatedAt = '2026-11-29T09:00:00.000Z';
  assert.deepEqual(result, { ok: true, changed: true, record: expected });
});

test('a set newly marked done takes its reps, a weight or band level, and a set time, and status follows', () => {
  const undone = SessionRules.correct(savedSession(), [{ exercise: 0, set: 0, done: false }, { exercise: 0, set: 1, done: false }],
    CORRECTED_AT, LIBRARY).record; /* 2 of 5 done: partial */

  const weight = SessionRules.correct(undone, [{ exercise: 0, set: 3, done: true, reps: '6', weight: '115', time: '0:45' }], CORRECTED_AT, LIBRARY);
  const band = SessionRules.correct(undone, [{ exercise: 0, set: 3, done: true, reps: '6', band: 'Light', time: '1:02:03' }], CORRECTED_AT, LIBRARY);
  const seconds = SessionRules.correct(savedSession(), [{ exercise: 0, set: 3, done: true, reps: '4', weight: '0', time: '50' }], CORRECTED_AT, LIBRARY);

  assert.deepEqual(weight.record.exercises[0].sets[3], { done: true, reps: 6, load: { type: 'weight', lb: 115 }, durationMs: 45000 });
  assert.equal(weight.record.status, 'partial'); /* 3 of 5 */
  assert.deepEqual(band.record.exercises[0].sets[3], { done: true, reps: 6, load: { type: 'band', level: 'Light' }, durationMs: 3723000 });
  assert.equal(seconds.record.exercises[0].sets[3].durationMs, 50000);
  assert.equal(seconds.record.status, 'completed'); /* 5 of 5 */
  assert.equal(seconds.record.trainingMs, 3900000); /* training time stays as recorded */
});

test('a timed-out session below 75% stays abandoned when its done sets change', () => {
  const timedOut = { ...savedSession(), endedBy: 'timeout' };
  assert.equal(SessionRules.correct(timedOut, [{ exercise: 0, set: 0, done: false }], CORRECTED_AT, LIBRARY).record.status, 'abandoned');
});

test('a set newly marked done is refused without its reps, load or set time', () => {
  assert.deepEqual(SessionRules.correct(savedSession(), [{ exercise: 0, set: 3, done: true }], CORRECTED_AT, LIBRARY).problems, [
    { exercise: 0, set: 3, field: 'time', message: 'Enter the set time as minutes and seconds, like 1:30.' },
    { exercise: 0, set: 3, field: 'reps', message: 'Reps must be a whole number, 0 or more.' },
    { exercise: 0, set: 3, field: 'weight', message: 'Enter the weight in lb.' },
  ]);
  for (const time of ['0:00', '0', '1:60', '1:5', '-1:00', 'soon', '']) {
    assert.equal(problemFor({ exercise: 0, set: 3, done: true, reps: '6', weight: '100', time }).field, 'time', `time ${JSON.stringify(time)}`);
  }
  assert.equal(problemFor({ exercise: 0, set: 3, done: true, reps: '6', weight: '100', band: 'Light', time: '1:00' }).field, 'band');
});

test('a set time can only be entered for a set newly marked done', () => {
  assert.deepEqual(problemFor({ exercise: 0, set: 0, time: '1:00' }),
    { exercise: 0, set: 0, field: 'time', message: 'Set times can’t be changed.' });
});

test('at least one set must stay done', () => {
  const session = savedSession();
  session.exercises = [session.exercises[1]];

  assert.deepEqual(SessionRules.correct(session, [{ exercise: 0, set: 0, done: false }], CORRECTED_AT, LIBRARY).problems,
    [{ exercise: null, set: null, field: 'set', message: 'At least one set must stay done. To remove the whole session, delete it.' }]);
});

test('without the library no set can be newly marked done, even when no set was done on that exercise', () => {
  const session = savedSession();
  session.exercises.push({ exerciseId: 'EX-0009', name: 'Cable Chop', target: { sets: 1, reps: 6 }, sets: [{ done: false, reps: null, load: null, durationMs: null }] });

  assert.equal(SessionRules.correct(session, [{ exercise: 2, set: 0, done: true, reps: '6', time: '0:30' }], CORRECTED_AT, LIBRARY).problems[0].field, 'library');
});

/* Timeout: an active session left 6 hours without a workout action ends by itself */

const HOUR = 60 * 60 * 1000;
const LAST_ACTION = Date.UTC(2026, 10, 28, 19, 0);

/* An active session left paused or running, as workout.html saves it, its last workout action at LAST_ACTION.
   Each done set's completion: the workout clock and the real time when it was marked done. */
function leftActive(overrides) {
  const active = finishedActive({
    savedAt: LAST_ACTION + 60000,
    lastActionAt: LAST_ACTION,
    endedAt: undefined,
    keepInHistory: undefined,
    clock: { state: 'paused', elapsed: 3300000, ended: false },
    ...overrides,
  });
  delete active.endedAt; delete active.keepInHistory;
  return active;
}

test('a workout times out once 6 hours have passed since its last workout action, and not before', () => {
  assert.equal(SessionRules.timedOut(leftActive(), LAST_ACTION + 6 * HOUR - 1), false);
  assert.equal(SessionRules.timedOut(leftActive(), LAST_ACTION + 6 * HOUR), true);
  assert.equal(SessionRules.timedOut(leftActive({ clock: { state: 'running', elapsed: 3300000, ended: false } }), LAST_ACTION + 7 * HOUR), true);
});

test('an active session saved before lastActionAt was kept times out from the time it was saved', () => {
  const old = leftActive(); /* as the version before this one saved it */
  delete old.lastActionAt;

  assert.equal(SessionRules.timedOut(old, old.savedAt + 6 * HOUR - 1), false);
  assert.equal(SessionRules.timedOut(old, old.savedAt + 6 * HOUR), true);
});

test('upgrading uses the saved time once as the last workout action, so later saves keep it', () => {
  const upgraded = SessionRules.upgrade(OLD_SAVE, PLAN, 'America/New_York', CRYPTO);

  assert.equal(upgraded.lastActionAt, OLD_SAVE.savedAt);
  const resaved = { ...upgraded, savedAt: OLD_SAVE.savedAt + 5 * HOUR };
  assert.equal(SessionRules.timedOut(resaved, OLD_SAVE.savedAt + 6 * HOUR), true);
});

test('a workout not started, or finished, never times out', () => {
  assert.equal(SessionRules.timedOut(leftActive({ clock: { state: 'idle', elapsed: 0, ended: false } }), LAST_ACTION + 9 * HOUR), false);
  assert.equal(SessionRules.timedOut(finishedActive(), ENDED + 9 * HOUR), false);
});

const MIN = 60 * 1000;
const NOT_DONE = { done: false, reps: null, load: null, durationMs: null };

/* Left with three complete sets, two done sets missing their weight, and the warm-up done */
function leftWithCompletions() {
  const active = leftActive();
  active.phases[0].doneAt = { clock: 360000, at: LAST_ACTION - 50 * MIN };
  active.phases[1] = { elapsed: 0, on: false, done: false, shelved: false };
  const [squat, bound, chop] = active.steps;
  squat.rows[0].doneAt = { clock: 600000, at: LAST_ACTION - 40 * MIN };
  squat.rows[1].doneAt = { clock: 2700000, at: LAST_ACTION - 5 * MIN }; /* blank weight */
  squat.rows[2].doneAt = { clock: 2800000, at: LAST_ACTION - 3 * MIN }; /* invalid weight */
  bound.rows[0].doneAt = { clock: 1500000, at: LAST_ACTION - 25 * MIN };
  chop.rows[0].doneAt = { clock: 2400000, at: LAST_ACTION - 10 * MIN };
  return active;
}

test('a timed-out workout is saved with only its complete sets, ending at the last completion that counts', () => {
  const record = SessionRules.timedOutRecord(leftWithCompletions());

  assert.equal(record.endedBy, 'timeout');
  assert.equal(record.status, 'abandoned'); /* 3 complete of 10 */
  assert.equal(record.trainingMs, 2400000);
  assert.equal(record.endedAt, new Date(LAST_ACTION - 10 * MIN).toISOString());
  assert.equal(record.updatedAt, record.endedAt);
  assert.equal(record.warmupMs, 360000);
  assert.deepEqual(record.exercises.map((ex) => ex.sets), [
    [{ done: true, reps: 6, load: { type: 'weight', lb: 135 }, durationMs: 42000 }, NOT_DONE, NOT_DONE, NOT_DONE],
    [{ done: true, reps: 6, load: null, durationMs: 30000 }, NOT_DONE, NOT_DONE, NOT_DONE, NOT_DONE],
    [{ done: true, reps: 10, load: { type: 'band', level: 'Heavy' }, durationMs: 35000 }],
  ]);
});

test('training time after undoing a set, or resetting the warm-up, is the latest completion still applying', () => {
  const undone = leftWithCompletions();
  undone.steps[2].rows[0] = { ...undone.steps[2].rows[0], done: false, doneMode: null, dur: null, doneAt: null };
  let record = SessionRules.timedOutRecord(undone);
  assert.equal(record.trainingMs, 1500000);
  assert.equal(record.endedAt, new Date(LAST_ACTION - 25 * MIN).toISOString());

  const warmupLast = leftWithCompletions();
  warmupLast.phases[0].doneAt = { clock: 3000000, at: LAST_ACTION - 2 * MIN }; /* marked done again, later */
  assert.equal(SessionRules.timedOutRecord(warmupLast).trainingMs, 3000000);
  warmupLast.phases[0] = { elapsed: 0, on: false, done: false, shelved: false }; /* then reset */
  assert.equal(SessionRules.timedOutRecord(warmupLast).trainingMs, 2400000);
});

test('a timed-out workout with at least 75% of its sets complete is completed', () => {
  const active = leftWithCompletions();
  active.steps[0].rows = active.steps[0].rows.slice(0, 1);
  active.steps[1].rows = active.steps[1].rows.slice(0, 1); /* 3 complete of 3 */

  assert.equal(SessionRules.timedOutRecord(active).status, 'completed');
});

test('a timed-out workout with no complete set gives no session record, even with the warm-up done', () => {
  const active = leftWithCompletions();
  active.steps[0].rows[0].weight = '';
  active.steps[1].rows[0].reps = '';
  active.steps[2].rows[0].band = '';

  assert.equal(SessionRules.timedOutRecord(active), null);
});

test('an old save that has timed out uses its saved clock, at most 6 hours, and its saved time', () => {
  const old = SessionRules.upgrade(OLD_SAVE, PLAN, 'America/New_York', CRYPTO); /* one complete set, no completion times */
  let record = SessionRules.timedOutRecord(old);
  assert.equal(record.trainingMs, 1830000);
  assert.equal(record.endedAt, new Date(OLD_SAVE.savedAt).toISOString());
  assert.equal(record.endedBy, 'timeout');

  const long = SessionRules.upgrade({ ...OLD_SAVE, clock: { state: 'running', elapsed: 9 * HOUR, ended: false } }, PLAN, 'America/New_York', CRYPTO);
  assert.equal(SessionRules.timedOutRecord(long).trainingMs, 6 * HOUR);
});

test('a timed-out workout is cleared to a fresh one that keeps the plan settings, as Reset does', () => {
  const left = leftWithCompletions();

  const fresh = SessionRules.cleared(left, LAST_ACTION + 7 * HOUR);

  const blank = (reps, weight, band) => row({ reps, weight, band });
  assert.deepEqual(fresh, {
    savedAt: LAST_ACTION + 7 * HOUR,
    planId: 'tennis-fullbody',
    planTitle: 'Pro Tennis Gym Workout',
    clock: { state: 'idle', elapsed: 0, ended: false },
    rest: 60,
    phases: [
      { elapsed: 0, on: false, done: false, shelved: false },
      { elapsed: 0, on: false, done: false, shelved: false },
    ],
    steps: [
      { ...left.steps[0], mode: 'weight', rows: [1, 2, 3, 4].map(() => blank('6', '135', 'Medium')) },
      { ...left.steps[1], mode: 'weight', rows: [1, 2, 3, 4, 5].map(() => blank('6', '', 'Medium')) },
      { ...left.steps[2], mode: 'band', rows: [blank('10', '', 'Heavy')] },
    ],
  });
  assert.equal(SessionRules.timedOut(fresh, LAST_ACTION + 99 * HOUR), false);
});

test('a save without its session ID or exercise details waits for its workout page to upgrade it before timing out', () => {
  const late = OLD_SAVE.savedAt + 9 * HOUR;
  assert.equal(SessionRules.timedOut({ ...structuredClone(OLD_SAVE), clock: { state: 'paused', elapsed: 1, ended: false } }, late), false,
    'no ID, and its exercises have no names or targets');
  const noId = leftActive(); delete noId.id;
  assert.equal(SessionRules.timedOut(noId, LAST_ACTION + 9 * HOUR), false);
  assert.equal(SessionRules.timedOut(SessionRules.upgrade(OLD_SAVE, PLAN, 'America/New_York', CRYPTO), late), true);
});
