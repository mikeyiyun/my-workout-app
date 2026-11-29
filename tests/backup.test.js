const test = require('node:test');
const assert = require('node:assert/strict');
const WorkoutBackup = require('../app/backup.js');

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
