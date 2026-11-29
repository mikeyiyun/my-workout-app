const test = require('node:test');
const assert = require('node:assert/strict');
const PlanRules = require('../app/plan.js');

const WARMUP = {
  subtitle: 'Wake up the hips.',
  badge: '4 min',
  steps: [{ name: 'Hip circles', detail: '10 each way' }]
};
const COOLDOWN = {
  subtitle: 'Slow it all down.',
  badge: '3 min',
  steps: [{ name: 'Child’s pose', detail: '60s, breathe into the back' }]
};
const APP_WARMUP = {
  subtitle: 'Get blood flowing and joints ready before your first set.',
  badge: '5–8 min',
  steps: [
    { name: 'Light cardio', detail: '2–3 min bike, row, jog or skipping' },
    { name: 'Dynamic mobility', detail: 'Leg swings and arm circles, 10 each way' },
    { name: 'Ramp-up set', detail: 'A light set of your first exercise' }
  ]
};
const APP_COOLDOWN = {
  subtitle: 'Bring your heart rate down and restore range of motion.',
  badge: '5 min',
  steps: [
    { name: 'Easy breathing', detail: '1–2 min slow nasal breathing, walk it out' },
    { name: 'Stretch what you trained', detail: '30–45s per side for each muscle you worked' }
  ]
};

/* Exercise IDs here are deliberately not EX- IDs: plans treat them as opaque */
function plan(extra) {
  return Object.assign({
    id: 'PL-0042', title: 'Test plan', summary: 'A short one.',
    hero: { headline: ['Line one.', 'Line two.'], intro: 'Hello.' },
    blocks: [{ title: 'Block', subtitle: 'Sub', badge: '3 sets',
      exercises: [{ id: '5b2c9e0a-custom', sets: 3, reps: 8 }] }]
  }, extra);
}

test('a plan with its own warm-up and cool-down shows them as written', () => {
  const shown = PlanRules.forDisplay(plan({ warmup: WARMUP, cooldown: COOLDOWN }));

  assert.deepEqual(shown.warmup, WARMUP);
  assert.deepEqual(shown.cooldown, COOLDOWN);
});

test('a plan with no warm-up shows the app’s, and keeps its own cool-down', () => {
  const shown = PlanRules.forDisplay(plan({ cooldown: COOLDOWN }));

  assert.deepEqual(shown.warmup, APP_WARMUP);
  assert.deepEqual(shown.cooldown, COOLDOWN);
});

test('a plan with no cool-down shows the app’s, and keeps its own warm-up', () => {
  const shown = PlanRules.forDisplay(plan({ warmup: WARMUP }));

  assert.deepEqual(shown.warmup, WARMUP);
  assert.deepEqual(shown.cooldown, APP_COOLDOWN);
});

test('a plan with neither shows the app’s warm-up and cool-down', () => {
  const shown = PlanRules.forDisplay(plan());

  assert.deepEqual(shown.warmup, APP_WARMUP);
  assert.deepEqual(shown.cooldown, APP_COOLDOWN);
});

test('everything else in the plan is shown unchanged, and the plan itself is not changed', () => {
  const original = plan({ source: { title: 'A video', url: 'https://example.com/v' } });
  const before = JSON.parse(JSON.stringify(original));

  const shown = PlanRules.forDisplay(original);

  assert.equal(shown.id, 'PL-0042');
  assert.equal(shown.title, 'Test plan');
  assert.deepEqual(shown.hero, { headline: ['Line one.', 'Line two.'], intro: 'Hello.' });
  assert.deepEqual(shown.source, { title: 'A video', url: 'https://example.com/v' });
  assert.deepEqual(shown.blocks, before.blocks);
  assert.deepEqual(original, before);
});

test('changing the shown warm-up never changes the app’s own', () => {
  PlanRules.forDisplay(plan()).warmup.steps[0].name = 'Changed';

  assert.deepEqual(PlanRules.forDisplay(plan()).warmup, APP_WARMUP);
});

/* The plan index as the build script writes it: IDs are opaque, and only the address names which plan runs */
const INDEX = { plans: [
  { id: 'PL-0001', title: 'First plan', file: 'plans/PL-0001-first/plan.json' },
  { id: 'tennis-fullbody', title: 'Pro Tennis Gym Workout', file: 'plans/tennis-fullbody/plan.json' }
] };

test('the plan named in the address is found in the index', () => {
  assert.deepEqual(PlanRules.fromAddress(INDEX, '?plan=tennis-fullbody'), INDEX.plans[1]);
});

test('an address naming no plan in the index, or no plan at all, finds nothing', () => {
  assert.equal(PlanRules.fromAddress(INDEX, '?plan=PL-9999'), null);
  assert.equal(PlanRules.fromAddress(INDEX, '?plan='), null);
  assert.equal(PlanRules.fromAddress(INDEX, ''), null);
  assert.equal(PlanRules.fromAddress({ plans: [] }, '?plan=PL-0001'), null);
});

test('the link to run a plan opens the shared workout page for it, and finds the same plan again', () => {
  assert.equal(PlanRules.link('tennis-fullbody'), 'workout.html?plan=tennis-fullbody');
  assert.equal(PlanRules.link('PL-0001'), 'workout.html?plan=PL-0001');

  const odd = { plans: [{ id: 'a b&c=d#e' }] }; /* a device-made ID is still opaque */
  const link = PlanRules.link('a b&c=d#e');
  assert.equal(link, 'workout.html?plan=a%20b%26c%3Dd%23e');
  assert.equal(PlanRules.fromAddress(odd, link.slice(link.indexOf('?'))), odd.plans[0]);
});

test('every plan in the generated plan index links to the shared page the way the app does', () => {
  const index = require('../library/plans.json');

  assert.ok(index.plans.length > 0);
  for (const entry of index.plans) assert.equal(entry.url, PlanRules.link(entry.id));
  assert.equal(PlanRules.fromAddress(index, '?plan=PL-0001').title, 'Pro Tennis Gym Workout');
});

test('a plan index with no former IDs has nothing to move', () => {
  assert.deepEqual(PlanRules.moves({ plans: [{ id: 'PL-0001', formerIds: [] }, { id: 'PL-0002' }] }), []);
  assert.deepEqual(PlanRules.moves({ plans: [] }), []);
  assert.deepEqual(PlanRules.moves(null), []);
});

test('a plan’s former ID moves to its current ID', () => {
  assert.deepEqual(PlanRules.moves({ plans: [{ id: 'PL-0001', formerIds: ['tennis-fullbody'] }] }),
    [{ from: 'tennis-fullbody', to: 'PL-0001' }]);
});

test('every former ID of every plan moves to the plan it now belongs to', () => {
  const index = { plans: [
    { id: 'PL-0001', formerIds: ['tennis-fullbody', 'tennis-v0'] },
    { id: 'PL-0002', formerIds: [] },
    { id: 'PL-0003', formerIds: ['legs-day'] }
  ] };

  assert.deepEqual(PlanRules.moves(index), [
    { from: 'tennis-fullbody', to: 'PL-0001' },
    { from: 'tennis-v0', to: 'PL-0001' },
    { from: 'legs-day', to: 'PL-0003' }
  ]);
});
