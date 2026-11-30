const test = require('node:test');
const assert = require('node:assert/strict');
const WorkoutReports = require('../app/reports.js');

/* Sunday 29 November 2026, 15:30 UTC: still Sunday in New York and Tokyo */
const NOW = Date.UTC(2026, 10, 29, 15, 30);

/* A session record (session.js) on a local date. sets: [reps, load, durationMs] for each done set; notDone: sets not done. */
function session(id, localDate, { status = 'completed', trainingMs = 0, exercises = [], startedAt = localDate + 'T12:00:00.000Z', timeZone = 'UTC',
  planId = 'PL-0001', planTitle = 'Pro Tennis Gym Workout' } = {}) {
  return {
    formatVersion: 1, id, planId, planTitle,
    startedAt, endedAt: startedAt, timeZone, localDate, endedBy: status === 'abandoned' ? 'timeout' : 'finish', status,
    trainingMs, warmupMs: 0, cooldownMs: 0,
    exercises: exercises.map(({ id: exerciseId = 'EX-0001', sets = [], notDone = 0 }) => ({
      exerciseId, name: exerciseId, target: { sets: 3, reps: 8 },
      sets: sets.map(([reps, load, durationMs = 30000]) => ({ done: true, reps, load, durationMs }))
        .concat(Array.from({ length: notDone }, () => ({ done: false, reps: null, load: null, durationMs: null }))),
    })),
    updatedAt: startedAt, deletedAt: null,
  };
}
const lb = (n) => ({ type: 'weight', lb: n });
const band = (level) => ({ type: 'band', level });
const ids = (result) => result.sessions.map((s) => s.id);
const NOVEMBER = { ok: true, start: '2026-11-01', end: '2026-11-30' };

test('a range holds the sessions dated from its first day to its last, both included, in the order given', () => {
  const sessions = [
    session('dec-1', '2026-12-01'), session('nov-30', '2026-11-30'), session('nov-15', '2026-11-15'),
    session('nov-1', '2026-11-01'), session('oct-31', '2026-10-31'),
  ];

  assert.deepEqual(ids(WorkoutReports.report(sessions, NOVEMBER)), ['nov-30', 'nov-15', 'nov-1']);
});

test('all time holds every session', () => {
  const sessions = [session('a', '2027-03-01'), session('b', '1999-01-01')];

  assert.deepEqual(ids(WorkoutReports.report(sessions, { ok: true, start: null, end: null })), ['a', 'b']);
});

test("a session's date is the date where it started, whatever the time now or in UTC", () => {
  /* Started 23:30 on 30 November in New York, which is already 1 December in UTC */
  const lateNight = session('late', '2026-11-30', { startedAt: '2026-12-01T04:30:00.000Z', timeZone: 'America/New_York' });
  /* Started 08:00 on 1 December in Tokyo, which is still 30 November in UTC */
  const early = session('early', '2026-12-01', { startedAt: '2026-11-30T23:00:00.000Z', timeZone: 'Asia/Tokyo' });

  assert.deepEqual(ids(WorkoutReports.report([lateNight, early], NOVEMBER)), ['late']);
  assert.deepEqual(ids(WorkoutReports.report([lateNight, early], { ok: true, start: '2026-12-01', end: '2026-12-31' })), ['early']);
});

test('sessions are counted as completed or partial, with abandoned ones counted as partial', () => {
  const sessions = [
    session('a', '2026-11-03', { status: 'completed' }), session('b', '2026-11-04', { status: 'partial' }),
    session('c', '2026-11-05', { status: 'abandoned' }), session('d', '2026-11-06', { status: 'completed' }),
    session('outside', '2026-10-06', { status: 'completed' }),
  ];

  const { totals } = WorkoutReports.report(sessions, NOVEMBER);

  assert.deepEqual([totals.sessions, totals.completed, totals.partial], [4, 2, 2]);
});

test('volume is weight × reps of weighted sets; band and unweighted sets add reps but no volume, and are counted as left out', () => {
  const s = session('a', '2026-11-10', { exercises: [
    { id: 'EX-0001', sets: [[6, lb(135)], [5, lb(140)]], notDone: 1 }, /* 810 + 700 */
    { id: 'EX-0009', sets: [[10, band('Medium')], [12, band('Heavy')]] },
    { id: 'EX-0002', sets: [[8, null], [8, null], [8, null]] }, /* takes no weight */
  ] });

  const { totals } = WorkoutReports.report([s], NOVEMBER);

  assert.equal(totals.sets, 7);
  assert.equal(totals.reps, 6 + 5 + 10 + 12 + 24);
  assert.equal(totals.volumeLb, 1510);
  assert.deepEqual(totals.leftOutOfVolume, { band: 2, unweighted: 3 });
});

test('a one-sided exercise counts weight × reps once, not doubled', () => {
  const s = session('a', '2026-11-10', { exercises: [{ id: 'EX-0004', sets: [[8, lb(35)]] }] }); /* single-arm press */

  assert.equal(WorkoutReports.report([s], NOVEMBER).totals.volumeLb, 280);
});

test('a weight of 0 lb is a weighted set that adds no volume', () => {
  const s = session('a', '2026-11-10', { exercises: [{ sets: [[10, lb(0)]] }] });

  const { totals } = WorkoutReports.report([s], NOVEMBER);

  assert.equal(totals.volumeLb, 0);
  assert.deepEqual(totals.leftOutOfVolume, { band: 0, unweighted: 0 });
});

test('a done set saved without reps (before Finish checked them) counts as a set, with no reps or volume', () => {
  const s = session('a', '2026-11-10', { exercises: [{ sets: [[null, lb(135)], [6, lb(135)]] }] });

  const { totals } = WorkoutReports.report([s], NOVEMBER);

  assert.deepEqual([totals.sets, totals.reps, totals.volumeLb], [2, 6, 810]);
});

test('training time is the sum of the sessions’ training times, partial ones included', () => {
  const sessions = [
    session('a', '2026-11-10', { trainingMs: 3900000 }),
    session('b', '2026-11-11', { status: 'abandoned', trainingMs: 1200000 }),
    session('outside', '2026-12-01', { trainingMs: 999 }),
  ];

  assert.equal(WorkoutReports.report(sessions, NOVEMBER).totals.trainingMs, 5100000);
});

test('an empty range adds up to nothing', () => {
  assert.deepEqual(WorkoutReports.report([session('a', '2026-10-10')], NOVEMBER), {
    sessions: [],
    totals: { sessions: 0, completed: 0, partial: 0, sets: 0, reps: 0, volumeLb: 0, leftOutOfVolume: { band: 0, unweighted: 0 }, trainingMs: 0 },
    byExercise: false,
  });
});

test('a prepared set of sessions adds up to the totals worked out by hand', () => {
  /* Newest first, as History lists them. This week (Monday 23 – Sunday 29 November) holds sun, wed and mon. */
  const sessions = [
    session('sun', '2026-11-29', { status: 'completed', trainingMs: 3600000, exercises: [
      { id: 'EX-0001', sets: [[6, lb(135)], [6, lb(135)], [6, lb(135)]], notDone: 1 }, /* 3 sets, 18 reps, 2430 lb */
      { id: 'EX-0009', sets: [[10, band('Light')]] }, /* 1 set, 10 reps, band */
    ] }),
    session('wed', '2026-11-25', { status: 'abandoned', trainingMs: 1500000, exercises: [
      { id: 'EX-0007', sets: [[10, lb(50)], [8, lb(55)]], notDone: 4 }, /* 2 sets, 18 reps, 500 + 440 = 940 lb */
    ] }),
    session('mon', '2026-11-23', { status: 'partial', trainingMs: 2400000, exercises: [
      { id: 'EX-0002', sets: [[8, null], [8, null]], notDone: 2 }, /* 2 sets, 16 reps, unweighted */
      { id: 'EX-0004', sets: [[8, lb(37.5)]], notDone: 2 }, /* 1 set, 8 reps, 300 lb */
    ] }),
    session('sun-before', '2026-11-22', { status: 'completed', trainingMs: 3000000, exercises: [
      { id: 'EX-0001', sets: [[5, lb(155)], [5, lb(155)], [5, lb(155)]] }, /* 3 sets, 15 reps, 2325 lb */
    ] }),
    session('oct', '2026-10-31', { status: 'completed', trainingMs: 4000000, exercises: [
      { id: 'EX-0001', sets: [[6, lb(100)]] }, /* 1 set, 6 reps, 600 lb */
    ] }),
  ];

  const week = WorkoutReports.report(sessions, WorkoutReports.range({ kind: 'week' }, NOW, 'America/New_York'));
  assert.deepEqual(ids(week), ['sun', 'wed', 'mon']);
  assert.deepEqual(week.totals, {
    sessions: 3, completed: 1, partial: 2, sets: 9, reps: 70, volumeLb: 3670,
    leftOutOfVolume: { band: 1, unweighted: 2 }, trainingMs: 7500000,
  });

  const month = WorkoutReports.report(sessions, WorkoutReports.range({ kind: 'month' }, NOW, 'America/New_York'));
  assert.deepEqual(ids(month), ['sun', 'wed', 'mon', 'sun-before']);
  assert.deepEqual(month.totals, {
    sessions: 4, completed: 2, partial: 2, sets: 12, reps: 85, volumeLb: 5995,
    leftOutOfVolume: { band: 1, unweighted: 2 }, trainingMs: 10500000,
  });

  const all = WorkoutReports.report(sessions, WorkoutReports.range({ kind: 'all' }, NOW, 'America/New_York'));
  assert.deepEqual([all.totals.sessions, all.totals.sets, all.totals.reps, all.totals.volumeLb, all.totals.trainingMs],
    [5, 13, 91, 6595, 14500000]);
});

test('this month runs from its first day to its last, both included', () => {
  assert.deepEqual(WorkoutReports.range({ kind: 'month' }, NOW, 'America/New_York'),
    { ok: true, start: '2026-11-01', end: '2026-11-30' });
});

test('this week starts on Monday, even when today is Sunday or Monday', () => {
  /* Sunday 29 November is the last day of the week that began Monday 23 November */
  assert.deepEqual(WorkoutReports.range({ kind: 'week' }, NOW, 'UTC'), { ok: true, start: '2026-11-23', end: '2026-11-29' });
  const monday = Date.UTC(2026, 10, 30, 12);
  assert.deepEqual(WorkoutReports.range({ kind: 'week' }, monday, 'UTC'), { ok: true, start: '2026-11-30', end: '2026-12-06' });
});

test('this year runs from 1 January to 31 December', () => {
  assert.deepEqual(WorkoutReports.range({ kind: 'year' }, NOW, 'UTC'), { ok: true, start: '2026-01-01', end: '2026-12-31' });
});

test('all time has no first or last date', () => {
  assert.deepEqual(WorkoutReports.range({ kind: 'all' }, NOW, 'UTC'), { ok: true, start: null, end: null });
});

test('this month ends on the last day of February, in a leap year too', () => {
  assert.deepEqual(WorkoutReports.range({ kind: 'month' }, Date.UTC(2027, 1, 10), 'UTC'), { ok: true, start: '2027-02-01', end: '2027-02-28' });
  assert.deepEqual(WorkoutReports.range({ kind: 'month' }, Date.UTC(2028, 1, 10), 'UTC'), { ok: true, start: '2028-02-01', end: '2028-02-29' });
});

test("today is the device's date, so just after midnight UTC it can still be last month or last year", () => {
  const newYearUtc = Date.UTC(2027, 0, 1, 3, 0); /* 22:00 on 31 December 2026 in New York */
  assert.deepEqual(WorkoutReports.range({ kind: 'month' }, newYearUtc, 'America/New_York'), { ok: true, start: '2026-12-01', end: '2026-12-31' });
  assert.deepEqual(WorkoutReports.range({ kind: 'year' }, newYearUtc, 'America/New_York'), { ok: true, start: '2026-01-01', end: '2026-12-31' });
  assert.deepEqual(WorkoutReports.range({ kind: 'year' }, newYearUtc, 'Asia/Tokyo'), { ok: true, start: '2027-01-01', end: '2027-12-31' });
});

test('a custom range runs from its start date to its end date, both included', () => {
  assert.deepEqual(WorkoutReports.range({ kind: 'custom', start: '2026-10-15', end: '2026-11-02' }, NOW, 'UTC'),
    { ok: true, start: '2026-10-15', end: '2026-11-02' });
  assert.deepEqual(WorkoutReports.range({ kind: 'custom', start: '2026-11-02', end: '2026-11-02' }, NOW, 'UTC'),
    { ok: true, start: '2026-11-02', end: '2026-11-02' });
});

test('a custom range needs both dates, real ones, with the start not after the end', () => {
  for (const choice of [
    { kind: 'custom', start: '', end: '2026-11-02' },
    { kind: 'custom', start: '2026-11-01', end: '' },
    { kind: 'custom', start: '2026-02-30', end: '2026-03-02' },
    { kind: 'custom', start: 'soon', end: '2026-03-02' },
  ]) {
    const result = WorkoutReports.range(choice, NOW, 'UTC');
    assert.equal(result.ok, false, JSON.stringify(choice));
    assert.match(result.reason, /start and end date/);
  }
  const backwards = WorkoutReports.range({ kind: 'custom', start: '2026-11-03', end: '2026-11-02' }, NOW, 'UTC');
  assert.equal(backwards.ok, false);
  assert.match(backwards.reason, /after/);
});

test('a week can run across the end of a month and of a year', () => {
  const thursday = Date.UTC(2026, 11, 31, 12); /* Thursday 31 December 2026 */
  assert.deepEqual(WorkoutReports.range({ kind: 'week' }, thursday, 'UTC'), { ok: true, start: '2026-12-28', end: '2027-01-03' });
});

/* Filters: { plans: [planId, ...] }, applied to whole sessions */
const legs = (id, localDate, more = {}) => session(id, localDate, { planId: 'PL-0002', planTitle: 'Legs', ...more });
const core = (id, localDate, more = {}) => session(id, localDate, { planId: 'PL-0003', planTitle: 'Core', ...more });

test('a plan filter keeps only the sessions of that plan, and the totals are theirs alone', () => {
  const sessions = [
    legs('legs-2', '2026-11-20', { trainingMs: 1000, exercises: [{ sets: [[5, lb(100)]] }] }),
    session('tennis', '2026-11-18', { trainingMs: 5000, exercises: [{ sets: [[8, lb(50)]] }] }),
    legs('legs-1', '2026-11-02', { status: 'partial', trainingMs: 2000, exercises: [{ sets: [[10, null]] }] }),
  ];

  const result = WorkoutReports.report(sessions, NOVEMBER, { plans: ['PL-0002'] });

  assert.deepEqual(ids(result), ['legs-2', 'legs-1']);
  assert.deepEqual(result.totals, {
    sessions: 2, completed: 1, partial: 1, sets: 2, reps: 15, volumeLb: 500,
    leftOutOfVolume: { band: 0, unweighted: 1 }, trainingMs: 3000,
  });
});

test('several plans mean any of them, and choosing none means every plan', () => {
  const sessions = [legs('legs', '2026-11-20'), session('tennis', '2026-11-18'), core('core', '2026-11-10')];

  assert.deepEqual(ids(WorkoutReports.report(sessions, NOVEMBER, { plans: ['PL-0003', 'PL-0002'] })), ['legs', 'core']);
  assert.deepEqual(ids(WorkoutReports.report(sessions, NOVEMBER, { plans: [] })), ['legs', 'tennis', 'core']);
});

test('a plan with no sessions in the range adds up to nothing, while its sessions elsewhere stay out', () => {
  const sessions = [legs('legs-oct', '2026-10-20'), session('tennis', '2026-11-18', { exercises: [{ sets: [[8, lb(50)]] }] })];

  const result = WorkoutReports.report(sessions, NOVEMBER, { plans: ['PL-0002'] });

  assert.deepEqual(result.sessions, []);
  assert.deepEqual([result.totals.sessions, result.totals.sets, result.totals.volumeLb], [0, 0, 0]);
});

test('the plan filter offers each plan in History once, by its current title, or its saved title once retired', () => {
  const index = { plans: [{ id: 'PL-0001', title: 'Pro Tennis Gym Workout' }, { id: 'PL-0002', title: 'Leg Day' }, { id: 'PL-0009', title: 'Never followed' }] };
  const sessions = [ /* newest first */
    legs('legs-new', '2026-11-20', { planTitle: 'Legs' }),
    session('retired-new', '2026-11-12', { planId: 'PL-0005', planTitle: 'Arms, renamed' }),
    session('tennis', '2026-11-11'),
    session('retired-old', '2025-03-12', { planId: 'PL-0005', planTitle: 'Arms' }),
  ];

  assert.deepEqual(WorkoutReports.planChoices(sessions, index), [
    { id: 'PL-0005', title: 'Arms, renamed' },
    { id: 'PL-0002', title: 'Leg Day' },
    { id: 'PL-0001', title: 'Pro Tennis Gym Workout' },
  ]);
  /* Without the plan index (offline, say), the saved titles name every plan */
  assert.deepEqual(WorkoutReports.planChoices(sessions, null).map((p) => p.title), ['Arms, renamed', 'Legs', 'Pro Tennis Gym Workout']);
});

/* Exercise-level filters: { exercises, movements, bodyParts, equipment }, matched against the library passed in */
const LIBRARY = { exercises: [
  { id: 'EX-SQ-BB', name: 'Barbell Squat', movement: 'squat', body_primary: ['legs', 'glutes'], body_secondary: ['core'], equipment: ['barbell'] },
  { id: 'EX-SQ-DB', name: 'Goblet Squat', movement: 'squat', body_primary: ['legs'], body_secondary: [], equipment: ['dumbbell'] },
  { id: 'EX-LU-DB', name: 'Dumbbell Lunge', movement: 'lunge', body_primary: ['legs', 'glutes'], body_secondary: [], equipment: ['dumbbell', 'bench'] },
  { id: 'EX-PR-DB', name: 'Dumbbell Press', movement: 'push', body_primary: ['chest'], body_secondary: ['arms', 'legs'], equipment: ['dumbbell', 'bench'] },
  { id: 'EX-ROW', name: 'Cable Row', movement: 'pull', body_primary: ['back'], body_secondary: [], equipment: ['cable'] },
] };

test('a movement filter keeps sessions with a done set from a matching exercise, and counts only that exercise’s sets', () => {
  const sessions = [
    session('mixed', '2026-11-20', { trainingMs: 3600000, exercises: [
      { id: 'EX-SQ-BB', sets: [[5, lb(200), 40000], [5, lb(200), 45000]], notDone: 1 }, /* 2 sets, 10 reps, 2000 lb, 85 s */
      { id: 'EX-PR-DB', sets: [[8, lb(50), 30000]] },
    ] }),
    session('squat-not-done', '2026-11-18', { exercises: [{ id: 'EX-SQ-DB', notDone: 3 }, { id: 'EX-ROW', sets: [[10, lb(80)]] }] }),
    session('rows', '2026-11-10', { exercises: [{ id: 'EX-ROW', sets: [[10, lb(80)]] }] }),
  ];

  const result = WorkoutReports.report(sessions, NOVEMBER, { movements: ['squat'] }, LIBRARY);

  assert.deepEqual(ids(result), ['mixed']);
  assert.deepEqual(result.totals, {
    sessions: 1, completed: 1, partial: 0, sets: 2, reps: 10, volumeLb: 2000,
    leftOutOfVolume: { band: 0, unweighted: 0 }, matchingSetsMs: 85000, setsWithoutTime: 0,
  });
  assert.equal(result.byExercise, true);
});

test('different filters must all match the same exercise: (squat or lunge) and dumbbell skips a barbell squat beside a dumbbell press', () => {
  const sessions = [
    session('bb-squat-db-press', '2026-11-20', { exercises: [{ id: 'EX-SQ-BB', sets: [[5, lb(200)]] }, { id: 'EX-PR-DB', sets: [[8, lb(50)]] }] }),
    session('db-lunge', '2026-11-19', { exercises: [{ id: 'EX-LU-DB', sets: [[10, lb(30)]] }, { id: 'EX-SQ-BB', sets: [[5, lb(200)]] }] }),
    session('db-squat', '2026-11-18', { exercises: [{ id: 'EX-SQ-DB', sets: [[12, lb(40)]] }] }),
  ];

  const result = WorkoutReports.report(sessions, NOVEMBER, { movements: ['squat', 'lunge'], equipment: ['dumbbell'] }, LIBRARY);

  assert.deepEqual(ids(result), ['db-lunge', 'db-squat']);
  assert.deepEqual([result.totals.sets, result.totals.reps, result.totals.volumeLb], [2, 22, 300 + 480]);
});

test('body part matches any of an exercise’s primary body parts, never its secondary ones', () => {
  const sessions = [
    session('lunge', '2026-11-20', { exercises: [{ id: 'EX-LU-DB', sets: [[10, lb(30)]] }] }), /* primary legs, glutes */
    session('press', '2026-11-19', { exercises: [{ id: 'EX-PR-DB', sets: [[8, lb(50)]] }] }), /* legs only secondary */
    session('row', '2026-11-18', { exercises: [{ id: 'EX-ROW', sets: [[10, lb(80)]] }] }),
  ];

  assert.deepEqual(ids(WorkoutReports.report(sessions, NOVEMBER, { bodyParts: ['glutes'] }, LIBRARY)), ['lunge']);
  assert.deepEqual(ids(WorkoutReports.report(sessions, NOVEMBER, { bodyParts: ['legs'] }, LIBRARY)), ['lunge']);
  assert.deepEqual(ids(WorkoutReports.report(sessions, NOVEMBER, { bodyParts: ['legs', 'back'] }, LIBRARY)), ['lunge', 'row']);
});

test('equipment matches an exercise listing several pieces when any one of them is chosen', () => {
  const sessions = [
    session('lunge', '2026-11-20', { exercises: [{ id: 'EX-LU-DB', sets: [[10, lb(30)]] }] }), /* dumbbell, bench */
    session('row', '2026-11-18', { exercises: [{ id: 'EX-ROW', sets: [[10, lb(80)]] }] }), /* cable */
  ];

  assert.deepEqual(ids(WorkoutReports.report(sessions, NOVEMBER, { equipment: ['bench'] }, LIBRARY)), ['lunge']);
  assert.deepEqual(ids(WorkoutReports.report(sessions, NOVEMBER, { equipment: ['barbell', 'cable'] }, LIBRARY)), ['row']);
});

test('the exercise filter matches by exercise, any of several, and combines with the plan and category filters', () => {
  const sessions = [
    legs('legs-squat', '2026-11-21', { exercises: [{ id: 'EX-SQ-BB', sets: [[5, lb(200)]] }] }),
    session('squat', '2026-11-20', { exercises: [{ id: 'EX-SQ-BB', sets: [[5, lb(200)]] }, { id: 'EX-ROW', sets: [[10, lb(80)]] }] }),
    session('row', '2026-11-18', { exercises: [{ id: 'EX-ROW', sets: [[10, lb(80)]] }] }),
    session('press', '2026-11-17', { exercises: [{ id: 'EX-PR-DB', sets: [[8, lb(50)]] }] }),
  ];

  const squat = WorkoutReports.report(sessions, NOVEMBER, { exercises: ['EX-SQ-BB'] }, LIBRARY);
  assert.deepEqual(ids(squat), ['legs-squat', 'squat']);
  assert.deepEqual([squat.totals.sets, squat.totals.volumeLb], [2, 2000]);
  assert.deepEqual(ids(WorkoutReports.report(sessions, NOVEMBER, { exercises: ['EX-SQ-BB', 'EX-PR-DB'] }, LIBRARY)), ['legs-squat', 'squat', 'press']);
  assert.deepEqual(ids(WorkoutReports.report(sessions, NOVEMBER, { plans: ['PL-0001'], exercises: ['EX-SQ-BB'] }, LIBRARY)), ['squat']);
  assert.deepEqual(ids(WorkoutReports.report(sessions, NOVEMBER, { exercises: ['EX-SQ-BB', 'EX-ROW'], movements: ['pull'] }, LIBRARY)), ['squat', 'row']);
});

test('categories come from the current library, so a corrected movement applies to old sessions; an exercise it lacks matches none', () => {
  const sessions = [
    session('old', '2025-03-01', { exercises: [{ id: 'EX-ROW', sets: [[10, lb(80)]] }] }),
    session('gone', '2025-03-02', { exercises: [{ id: 'EX-GONE', sets: [[10, lb(80)]] }] }),
  ];
  const corrected = { exercises: [{ ...LIBRARY.exercises[4], movement: 'hinge' }] };
  const ALL = { ok: true, start: null, end: null };

  assert.deepEqual(ids(WorkoutReports.report(sessions, ALL, { movements: ['hinge'] }, corrected)), ['old']);
  assert.deepEqual(ids(WorkoutReports.report(sessions, ALL, { movements: ['pull'] }, corrected)), []);
  assert.deepEqual(ids(WorkoutReports.report(sessions, ALL, { exercises: ['EX-GONE'] }, corrected)), ['gone']);
});

test('time in matching sets adds their recorded durations, and counts the sets with no recorded duration', () => {
  const s = session('a', '2026-11-20', { trainingMs: 3600000, exercises: [
    { id: 'EX-SQ-BB', sets: [[5, lb(200), 40000], [5, lb(200), null], [5, lb(200), 50000]] },
    { id: 'EX-ROW', sets: [[10, lb(80), 99000]] },
  ] });

  const { totals } = WorkoutReports.report([s], NOVEMBER, { movements: ['squat'] }, LIBRARY);

  assert.deepEqual([totals.matchingSetsMs, totals.setsWithoutTime, totals.trainingMs], [90000, 1, undefined]);
});

test('with no exercise-level filter chosen (empty lists), the report is by session, with training time', () => {
  const s = session('a', '2026-11-20', { trainingMs: 3600000, exercises: [{ id: 'EX-ROW', sets: [[10, lb(80)]] }] });

  const result = WorkoutReports.report([s], NOVEMBER, { plans: [], exercises: [], movements: [], bodyParts: [], equipment: [] }, LIBRARY);

  assert.equal(result.byExercise, false);
  assert.equal(result.totals.trainingMs, 3600000);
});

test('the exercise filter offers each exercise in History once, by its library name, or its saved name if the library lacks it', () => {
  const sessions = [
    session('new', '2026-11-20', { exercises: [{ id: 'EX-ROW', sets: [[10, lb(80)]] }, { id: 'EX-GONE', notDone: 2 }] }),
    session('old', '2025-03-01', { exercises: [{ id: 'EX-SQ-BB', sets: [[5, lb(200)]] }, { id: 'EX-ROW', sets: [[10, lb(80)]] }] }),
  ];

  assert.deepEqual(WorkoutReports.exerciseChoices(sessions, LIBRARY), [
    { id: 'EX-SQ-BB', title: 'Barbell Squat' },
    { id: 'EX-ROW', title: 'Cable Row' },
    { id: 'EX-GONE', title: 'EX-GONE' }, /* the test sessions save the ID as the name */
  ]);
});

test('the category filters offer the library’s values that an exercise in History has, in the library’s order', () => {
  const library = { ...LIBRARY, attributes: {
    movement: ['squat', 'hinge', 'lunge', 'push', 'pull'],
    body_primary: ['legs', 'glutes', 'chest', 'back', 'core'],
    equipment: ['barbell', 'dumbbell', 'cable', 'bench', 'band'],
  } };
  const sessions = [
    session('a', '2026-11-20', { exercises: [{ id: 'EX-ROW', sets: [[10, lb(80)]] }, { id: 'EX-LU-DB', notDone: 2 }, { id: 'EX-GONE', notDone: 1 }] }),
    session('b', '2025-03-01', { exercises: [{ id: 'EX-SQ-BB', sets: [[5, lb(200)]] }] }),
  ];

  assert.deepEqual(WorkoutReports.categoryChoices(sessions, library), {
    movements: ['squat', 'lunge', 'pull'],
    bodyParts: ['legs', 'glutes', 'back'],
    equipment: ['barbell', 'dumbbell', 'cable', 'bench'],
  });
});

/* The trend: the same totals, period by period */
const periods = (result) => result.periods.map((p) => [p.start, p.end, p.totals.sessions]);

test('a trend by week shows every week of the range from Monday, the first and last cut to the range, empty weeks as zero', () => {
  /* November 2026 starts on a Sunday and ends on a Monday */
  const sessions = [session('nov-30', '2026-11-30'), session('nov-4', '2026-11-04'), session('nov-3', '2026-11-03'),
    session('nov-1', '2026-11-01'), session('oct-31', '2026-10-31')];

  assert.deepEqual(periods(WorkoutReports.trend(sessions, NOVEMBER, null, null, 'week', NOW, 'UTC')), [
    ['2026-11-01', '2026-11-01', 1],
    ['2026-11-02', '2026-11-08', 2],
    ['2026-11-09', '2026-11-15', 0],
    ['2026-11-16', '2026-11-22', 0],
    ['2026-11-23', '2026-11-29', 0],
    ['2026-11-30', '2026-11-30', 1],
  ]);
});

test('a trend by month runs across the end of a year, each month to its last day, February in a leap year too', () => {
  const span = { ok: true, start: '2027-12-15', end: '2028-03-02' };
  const sessions = [session('mar-2', '2028-03-02'), session('feb-29', '2028-02-29'), session('dec-31', '2027-12-31'),
    session('dec-15', '2027-12-15'), session('dec-14', '2027-12-14')];

  assert.deepEqual(periods(WorkoutReports.trend(sessions, span, null, null, 'month', NOW, 'UTC')), [
    ['2027-12-15', '2027-12-31', 2],
    ['2028-01-01', '2028-01-31', 0],
    ['2028-02-01', '2028-02-29', 1],
    ['2028-03-01', '2028-03-02', 1],
  ]);
});

test('a trend by week runs across the end of a year, and a range inside one week is that one period', () => {
  const sessions = [session('jan-3', '2027-01-03'), session('dec-28', '2026-12-28')];

  assert.deepEqual(periods(WorkoutReports.trend(sessions, { ok: true, start: '2026-12-27', end: '2027-01-04' }, null, null, 'week', NOW, 'UTC')), [
    ['2026-12-27', '2026-12-27', 0],
    ['2026-12-28', '2027-01-03', 2],
    ['2027-01-04', '2027-01-04', 0],
  ]);
  assert.deepEqual(periods(WorkoutReports.trend(sessions, { ok: true, start: '2026-12-29', end: '2026-12-30' }, null, null, 'week', NOW, 'UTC')), [
    ['2026-12-29', '2026-12-30', 0],
  ]);
});

test('all time trends from the first matching session to today on the device, and with no sessions has no periods', () => {
  const ALL = { ok: true, start: null, end: null };
  const sessions = [session('nov-17', '2026-11-17'), session('nov-10', '2026-11-10')];

  assert.deepEqual(periods(WorkoutReports.trend(sessions, ALL, null, null, 'week', NOW, 'UTC')), [
    ['2026-11-10', '2026-11-15', 1],
    ['2026-11-16', '2026-11-22', 1],
    ['2026-11-23', '2026-11-29', 0],
  ]);
  /* In Tokyo it is already Monday 30 November */
  assert.deepEqual(periods(WorkoutReports.trend(sessions, ALL, null, null, 'month', NOW, 'Asia/Tokyo')), [
    ['2026-11-10', '2026-11-30', 2],
  ]);
  assert.deepEqual(WorkoutReports.trend([], ALL, null, null, 'week', NOW, 'UTC'), { periods: [] });
  assert.deepEqual(WorkoutReports.trend(sessions, ALL, { plans: ['PL-0002'] }, null, 'week', NOW, 'UTC'), { periods: [] });
});

test('a trend follows the filters and totals: exercise filters count only matching sets, with time in matching sets', () => {
  const sessions = [
    session('dec-2', '2026-12-02', { exercises: [{ id: 'EX-SQ-DB', sets: [[12, lb(40), 30000]] }] }),
    session('nov-24', '2026-11-24', { trainingMs: 3000000, exercises: [
      { id: 'EX-SQ-BB', sets: [[5, lb(200), 40000], [5, lb(200), null]] }, /* one set with no recorded time */
      { id: 'EX-PR-DB', sets: [[8, lb(50), 30000]] },
    ] }),
    session('nov-23-rows', '2026-11-23', { exercises: [{ id: 'EX-ROW', sets: [[10, lb(80)]] }] }),
    session('nov-3', '2026-11-03', { trainingMs: 2400000, exercises: [{ id: 'EX-SQ-DB', sets: [[10, lb(40), 30000], [10, band('Heavy'), 25000]] }] }),
  ];
  const span = { ok: true, start: '2026-11-01', end: '2026-12-31' };

  const byMonth = WorkoutReports.trend(sessions, span, { movements: ['squat'] }, LIBRARY, 'month', NOW, 'UTC').periods;

  assert.deepEqual(byMonth.map((p) => [p.start, p.end]), [['2026-11-01', '2026-11-30'], ['2026-12-01', '2026-12-31']]);
  assert.deepEqual(byMonth[0].totals, {
    sessions: 2, completed: 2, partial: 0, sets: 4, reps: 30, volumeLb: 2400,
    leftOutOfVolume: { band: 1, unweighted: 0 }, matchingSetsMs: 95000, setsWithoutTime: 1,
  });
  assert.deepEqual([byMonth[1].totals.sessions, byMonth[1].totals.sets, byMonth[1].totals.matchingSetsMs], [1, 1, 30000]);

  /* With no exercise filter, a period's time is its sessions' training time */
  const byWeek = WorkoutReports.trend(sessions, NOVEMBER, { plans: [] }, LIBRARY, 'week', NOW, 'UTC').periods;
  assert.deepEqual(byWeek.map((p) => [p.totals.sessions, p.totals.sets, p.totals.trainingMs]),
    [[0, 0, 0], [1, 2, 2400000], [0, 0, 0], [0, 0, 0], [2, 4, 3000000], [0, 0, 0]]);
});
