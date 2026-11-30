/* Smoke test: Reports on the real History page, in headless Chromium.
   The Sessions / Reports switch, the date range (this month by default, the others, custom dates), the totals,
   the matching sessions opening their details and coming back, a deletion showing in the totals, and the preview off.
   Usage (from scripts/smoke): npm run setup once, then npm test. Exits 1 on the first failure.
   Checks there is no sideways scroll at phone width, in light and dark; with SHOTS=<folder>, also saves screenshots there. */
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');

const TIME_ZONE = 'America/New_York';
const NOW = new Date('2026-11-29T15:30:00.000Z'); /* Sunday 29 November 2026 in New York */

function serve() {
  const server = spawn('python3', ['-u', '-m', 'http.server', '0', '--bind', '127.0.0.1',
    '--directory', path.join(__dirname, '..', '..', 'app')]);
  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.stdout.on('data', (chunk) => {
      const port = /port (\d+)/.exec(String(chunk));
      if (port) resolve({ base: `http://localhost:${port[1]}/`, stop: () => server.kill() });
    });
  });
}

/* sets: [reps, load] for each done set */
function session(id, localDate, status, trainingMs, sets, planId = 'PL-0001', planTitle = 'Pro Tennis Gym Workout') {
  const startedAt = localDate + 'T18:05:00.000Z';
  return {
    formatVersion: 1, id, planId, planTitle,
    startedAt, endedAt: startedAt, timeZone: TIME_ZONE, localDate, endedBy: status === 'abandoned' ? 'timeout' : 'finish', status,
    trainingMs, warmupMs: 0, cooldownMs: 0,
    exercises: [{ exerciseId: 'EX-0001', name: 'Barbell Back Squat', target: { sets: 3, reps: 6 },
      sets: sets.map(([reps, load]) => ({ done: true, reps, load, durationMs: 30000 })) }],
    updatedAt: startedAt, deletedAt: null,
  };
}
const lb = (n) => ({ type: 'weight', lb: n });
/* This week (23–29 November): sun and wed. This month adds nov-2. October holds oct. */
const SESSIONS = [
  session('sun', '2026-11-29', 'completed', 3600000, [[6, lb(135)], [6, lb(135)], [6, lb(135)]]), /* 2430 lb */
  session('wed', '2026-11-25', 'abandoned', 1500000, [[10, { type: 'band', level: 'Medium' }]]),
  session('nov-2', '2026-11-02', 'partial', 2400000, [[5, lb(100)]]), /* 500 lb */
  session('oct', '2026-10-31', 'completed', 4000000, [[6, lb(100)]]), /* 600 lb */
];
/* For the plan filter: a plan no longer in the plan index, named by its saved title */
const RETIRED = [
  session('arms-nov', '2026-11-20', 'completed', 1800000, [[10, lb(20)], [10, lb(20)]], 'PL-0099', 'Old Arms'), /* 400 lb */
  session('arms-sep', '2026-09-20', 'completed', 1800000, [[10, lb(20)]], 'PL-0099', 'Old Arms'),
];

/* For the exercise filters: a barbell squat (one set with no recorded time) beside a dumbbell bench press */
const MIXED = (() => {
  const s = session('mixed', '2026-11-27', 'completed', 3000000, []);
  s.exercises = [
    { exerciseId: 'EX-0001', name: 'Barbell Back Squat', target: { sets: 3, reps: 5 }, sets: [
      { done: true, reps: 5, load: lb(200), durationMs: 40000 }, { done: true, reps: 5, load: lb(200), durationMs: null }] },
    { exerciseId: 'EX-0007', name: 'Dumbbell Bench Press', target: { sets: 3, reps: 8 }, sets: [
      { done: true, reps: 8, load: lb(50), durationMs: 35000 }, { done: true, reps: 8, load: lb(50), durationMs: 35000 }] },
  ];
  return s;
})();

async function main() {
  const { base, stop } = await serve();
  const browser = await chromium.launch();
  const results = [];
  async function check(name, run) {
    try { await run(); results.push(`✓ ${name}`); }
    catch (e) { results.push(`✖ ${name}\n  ${e.message.split('\n').join('\n  ')}`); }
  }
  const putRecords = (page, list) => page.evaluate((list) => new Promise((resolve) => {
    const open = indexedDB.open('workout-history', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('sessions', { keyPath: 'id' });
    open.onsuccess = () => {
      const tx = open.result.transaction('sessions', 'readwrite');
      list.forEach((r) => tx.objectStore('sessions').put(r));
      tx.oncomplete = () => { open.result.close(); resolve(); };
    };
  }), list);

  async function device({ preview = 'history', colorScheme = 'light', extra = [], noLibrary = false } = {}) {
    const context = await browser.newContext({ locale: 'en-US', timezoneId: TIME_ZONE, viewport: { width: 375, height: 800 }, colorScheme });
    if (noLibrary) await context.route('**/library/catalog.json', (route) => route.fulfill({ status: 503, body: 'down' }));
    const page = await context.newPage();
    page.on('pageerror', (e) => { throw e; });
    await page.clock.setFixedTime(NOW);
    await page.goto(base + 'library/plans.json'); /* same origin, no app script running */
    await page.evaluate((preview) => { if (preview) localStorage.setItem('workout:preview', preview); }, preview);
    await putRecords(page, SESSIONS.concat(extra));
    await page.goto(base + 'history.html');
    return { context, page };
  }
  const totals = (page) => page.locator('.report-totals').innerText();
  const listed = (page) => page.locator('#history .session-list h3').allInnerTexts();
  const reports = async (page) => {
    await page.getByRole('link', { name: 'Reports' }).click();
    await page.locator('.report-totals').waitFor();
  };

  await check('History has a Sessions / Reports switch, with Sessions the list as before', async () => {
    const { context, page } = await device();
    await page.getByRole('button', { name: 'Download backup' }).waitFor();
    assert.equal(await page.getByRole('link', { name: 'Sessions' }).getAttribute('aria-current'), 'page');
    assert.equal((await listed(page)).length, 4);
    await reports(page);
    assert.equal(await page.getByRole('link', { name: 'Reports' }).getAttribute('aria-current'), 'page');
    assert.equal(await page.getByRole('button', { name: 'Download backup' }).count(), 0, 'Backup stays on Sessions');
    await page.getByRole('link', { name: 'Sessions' }).click();
    await page.getByRole('button', { name: 'Download backup' }).waitFor();
    await context.close();
  });

  await check('Reports opens on this month, with its totals and the volume note, and its sessions listed', async () => {
    const { context, page } = await device();
    await reports(page);
    assert.equal(await page.getByLabel('Show').inputValue(), 'month');
    assert.match(await page.locator('#totalsHeading').innerText(), /^Nov 1 – Nov 30, 2026$/);
    const text = await totals(page);
    assert.match(text, /SESSIONS\s+3\s+1 completed · 2 partial/i);
    assert.match(text, /SETS DONE\s+5/i);
    assert.match(text, /REPS\s+33/i);
    assert.match(text, /VOLUME\s+2,930 lb/i);
    assert.match(text, /Band sets and sets with no weight aren’t included: 1 band set left out\./);
    assert.match(text, /TRAINING TIME\s+2 h 05 min/i);
    assert.deepEqual((await listed(page)).map((t) => t.split(' · ')[0]), ['Sun, Nov 29, 2026', 'Wed, Nov 25, 2026', 'Mon, Nov 2, 2026']);
    await context.close();
  });

  await check('this week starts on Monday; all time holds everything; an empty range says so', async () => {
    const { context, page } = await device();
    await reports(page);
    await page.getByLabel('Show').selectOption('week');
    assert.match(await page.locator('#totalsHeading').innerText(), /^Nov 23 – Nov 29, 2026$/);
    assert.match(await totals(page), /SESSIONS\s+2/i);
    await page.getByLabel('Show').selectOption('all');
    assert.equal(await page.locator('#totalsHeading').innerText(), 'All time');
    assert.match(await totals(page), /SESSIONS\s+4/i);
    await page.getByLabel('Show').selectOption('custom');
    assert.equal(await page.getByLabel('From').inputValue(), '2026-11-01', 'custom dates start as this month after all time');
    await page.getByLabel('From').fill('2026-10-01');
    await page.getByLabel('To (included)').fill('2026-10-31');
    assert.match(await totals(page), /SESSIONS\s+1/i);
    assert.match(await totals(page), /VOLUME\s+600 lb/i);
    await page.getByLabel('From').fill('2026-09-01');
    await page.getByLabel('To (included)').fill('2026-09-30');
    await page.getByRole('heading', { name: 'No sessions in this range' }).waitFor();
    await page.getByLabel('From').fill('2026-10-05');
    await page.getByLabel('To (included)').fill('2026-10-01');
    assert.match(await page.locator('#history .notice.problem').innerText(), /start date is after the end date/);
    await context.close();
  });

  await check('a listed session opens its details, Back returns to Reports with the same range, and a deletion shows in the totals', async () => {
    const { context, page } = await device();
    await reports(page);
    await page.getByLabel('Show').selectOption('week');
    await page.locator('.session-list a').first().click();
    await page.getByRole('heading', { name: 'Session', exact: true }).waitFor();
    assert.ok(await page.locator('#viewSwitch').isHidden(), 'no switch on a session’s details');
    await page.getByRole('link', { name: '← History' }).click();
    await page.locator('.report-totals').waitFor();
    assert.ok(page.url().endsWith('#reports'));
    assert.equal(await page.getByLabel('Show').inputValue(), 'week');
    await page.locator('.session-list a').first().click();
    await page.getByRole('button', { name: 'Delete session' }).click();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await page.getByText('Session deleted.').waitFor();
    assert.ok(page.url().endsWith('#reports'));
    assert.match(await totals(page), /SESSIONS\s+1\s+0 completed · 1 partial/i);
    await context.close();
  });

  await check('the plan filter offers History’s plans; one or several narrow the totals and list; filters show, each removable, with Clear all', async () => {
    const { context, page } = await device({ extra: RETIRED });
    await reports(page);
    const filter = page.locator('.report-filter').first();
    assert.equal(await filter.locator('summary').innerText(), 'Plan · all');
    await filter.locator('summary').click();
    assert.deepEqual(await filter.locator('label').allInnerTexts(), ['Old Arms', 'Pro Tennis Gym Workout']);
    assert.equal(await page.locator('.active-filters').count(), 0);
    assert.match(await totals(page), /SESSIONS\s+4/i);

    await page.getByRole('checkbox', { name: 'Old Arms' }).check();
    assert.match(await totals(page), /SESSIONS\s+1\s+1 completed · 0 partial/i);
    assert.match(await totals(page), /VOLUME\s+400 lb/i);
    assert.deepEqual((await listed(page)).map((t) => t.split(' · ')[0]), ['Fri, Nov 20, 2026']);
    assert.equal(await filter.locator('summary').innerText(), 'Plan · 1 chosen');
    assert.equal(await page.getByRole('heading', { name: 'Matching sessions' }).count(), 1);

    await page.getByRole('checkbox', { name: 'Pro Tennis Gym Workout' }).check();
    assert.match(await totals(page), /SESSIONS\s+4/i);
    assert.equal(await page.locator('.filter-chip').count(), 2);

    await page.getByRole('button', { name: 'Remove filter Plan: Old Arms' }).click();
    assert.match(await totals(page), /SESSIONS\s+3/i);
    assert.equal(await page.getByRole('checkbox', { name: 'Old Arms' }).isChecked(), false);
    assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Remove filter Plan: Pro Tennis Gym Workout');

    /* A plan with no sessions in the range */
    await page.getByRole('checkbox', { name: 'Pro Tennis Gym Workout' }).uncheck();
    await page.getByRole('checkbox', { name: 'Old Arms' }).check();
    await page.getByLabel('Show').selectOption('week');
    await page.getByRole('heading', { name: 'No sessions match' }).waitFor();
    assert.match(await totals(page), /SESSIONS\s+0/i);

    await page.getByRole('button', { name: 'Clear all' }).click();
    assert.equal(await page.locator('.active-filters').count(), 0);
    assert.match(await totals(page), /SESSIONS\s+2/i);
    assert.equal(await page.evaluate(() => document.activeElement.tagName), 'SUMMARY');

    /* The filter stays while the page is open: through a session's details and back */
    await page.getByRole('checkbox', { name: 'Old Arms' }).check();
    await page.getByLabel('Show').selectOption('all');
    await page.locator('.session-list a').first().click();
    await page.getByRole('heading', { name: 'Session', exact: true }).waitFor();
    await page.getByRole('link', { name: '← History' }).click();
    await page.locator('.report-totals').waitFor();
    assert.match(await totals(page), /SESSIONS\s+2/i);
    assert.equal(await page.locator('.filter-chip').count(), 1);
    await context.close();
  });

  const box = (page, name) => page.getByRole('checkbox', { name, exact: true });
  const openFilter = (page, name) => page.locator('.report-filter summary', { hasText: name }).click();

  await check('exercise filters offer what History holds, must all match the same exercise, and count only its sets and time', async () => {
    const { context, page } = await device({ extra: [MIXED] });
    await reports(page);
    const summaries = await page.locator('.report-filter:not([hidden]) summary').allInnerTexts();
    assert.deepEqual(summaries, ['Plan · all', 'Exercise · all', 'Movement · all', 'Body part · all', 'Equipment · all']);
    await openFilter(page, 'Exercise');
    assert.deepEqual(await page.locator('.report-filter').nth(1).locator('label').allInnerTexts(), ['Barbell Back Squat', 'Dumbbell Bench Press']);
    await openFilter(page, 'Movement');
    assert.deepEqual(await page.locator('.report-filter').nth(2).locator('label').allInnerTexts(), ['Squat', 'Push']);
    await openFilter(page, 'Equipment');
    assert.deepEqual(await page.locator('.report-filter').nth(4).locator('label').allInnerTexts(), ['Barbell', 'Dumbbell', 'Bench']);

    /* Squat and dumbbell: the barbell squat beside a dumbbell press doesn't qualify */
    await box(page, 'Squat').check();
    await box(page, 'Dumbbell').check();
    await page.getByRole('heading', { name: 'No sessions match' }).waitFor();
    assert.equal(await page.locator('.filter-chip').count(), 2);

    await page.getByRole('button', { name: 'Remove filter Equipment: Dumbbell' }).click();
    const text = await totals(page);
    assert.match(text, /SESSIONS\s+4/i);
    assert.match(text, /SETS DONE\s+7/i); /* sun 3, wed 1, nov-2 1, mixed 2 */
    assert.match(text, /TIME IN MATCHING SETS\s+3 min\s+Time in sets is incomplete: 1 set with no recorded time\./i); /* 6 × 30 s + 40 s */
    assert.doesNotMatch(text, /TRAINING TIME/i);

    await box(page, 'Squat').uncheck();
    await openFilter(page, 'Body part');
    await box(page, 'Chest').check();
    const chest = await totals(page);
    assert.match(chest, /SESSIONS\s+1/i);
    assert.match(chest, /VOLUME\s+800 lb/i);
    assert.match(chest, /TIME IN MATCHING SETS\s+1 min\s*$/im);
    assert.deepEqual((await listed(page)).map((t) => t.split(' · ')[0]), ['Fri, Nov 27, 2026']);

    await page.getByRole('button', { name: 'Clear all' }).click();
    assert.match(await totals(page), /TRAINING TIME\s+2 h 55 min/i);
    assert.equal(await page.locator('.report-filter input:checked').count(), 0);
    await context.close();
  });

  await check('without the library, the exercise filters say why they aren’t there, and the range and plan filter still work', async () => {
    const { context, page } = await device({ extra: RETIRED, noLibrary: true });
    await reports(page);
    await page.getByText('The exercise library couldn’t be loaded, so the exercise, movement, body part and equipment filters aren’t available.').waitFor();
    assert.deepEqual(await page.locator('.report-filter:not([hidden]) summary').allInnerTexts(), ['Plan · all']);
    await openFilter(page, 'Plan');
    await box(page, 'Old Arms').check();
    assert.match(await totals(page), /SESSIONS\s+1/i);
    await page.getByLabel('Show').selectOption('all');
    assert.match(await totals(page), /SESSIONS\s+2/i);
    await context.close();
  });

  /* The trend's rows as [period, value] */
  const trendRows = (page) => page.locator('.trend-table tbody tr').evaluateAll((rows) =>
    rows.map((r) => [r.querySelector('th').innerText, r.querySelector('.trend-value').innerText]));

  await check('the trend shows every week of the range, empty ones as zero, for the chosen measure, by week or month', async () => {
    const { context, page } = await device({ extra: [MIXED] });
    await reports(page);
    assert.equal(await page.getByLabel('Measure').inputValue(), 'sessions');
    assert.equal(await page.getByLabel('Period').inputValue(), 'week');
    assert.deepEqual(await trendRows(page), [
      ['Nov 1', '0'], ['Nov 2 – Nov 8', '1'], ['Nov 9 – Nov 15', '0'], ['Nov 16 – Nov 22', '0'], ['Nov 23 – Nov 29', '3'], ['Nov 30', '0'],
    ]);
    assert.equal(await page.locator('.trend-table caption').innerText(), 'Sessions by week');
    assert.equal(await page.locator('.trend-track[aria-hidden="true"]').count(), 6, 'the bars are hidden from screen readers, which read the values');

    await page.getByLabel('Measure').selectOption('volumeLb');
    assert.equal(await page.evaluate(() => document.activeElement.closest('label').firstChild.textContent), 'Measure', 'focus stays on the measure');
    /* nov-2 500 lb; sun 2430 + mixed's squats 2000 and press 800 */
    assert.deepEqual((await trendRows(page)).map((r) => r[1]), ['0', '500', '0', '0', '5,230', '0']);

    /* All time runs from the first session (31 October) to today, the months cut to it */
    await page.getByLabel('Show').selectOption('all');
    await page.getByLabel('Period').selectOption('month');
    assert.equal(await page.evaluate(() => document.activeElement.closest('label').firstChild.textContent), 'Period', 'focus stays on Period');
    assert.deepEqual(await trendRows(page), [['Oct 31', '600'], ['Nov 1 – Nov 29', '5,730']]);
    await page.getByLabel('Measure').selectOption('time');
    assert.deepEqual(await trendRows(page), [['Oct 31', '1 h 06 min'], ['Nov 1 – Nov 29', '2 h 55 min']]);

    /* With an exercise filter, time is Time in matching sets, and the trend follows the filter: only mixed's press */
    await openFilter(page, 'Body part');
    await box(page, 'Chest').check();
    assert.deepEqual(await trendRows(page), [['Nov 27 – Nov 29', '1 min']]);
    assert.equal(await page.locator('.trend-table thead th').nth(1).innerText(), 'TIME IN MATCHING SETS');

    /* The measure and periods stay through a session's details and back */
    await page.locator('.session-list a').first().click();
    await page.getByRole('link', { name: '← History' }).click();
    await page.locator('.trend-table').waitFor();
    assert.equal(await page.getByLabel('Period').inputValue(), 'month');
    assert.equal(await page.getByLabel('Measure').inputValue(), 'time');
    await context.close();
  });

  await check('with the preview off, there is no switch and no Reports', async () => {
    const { context, page } = await device({ preview: null });
    await page.getByRole('heading', { name: 'History is turned off' }).waitFor();
    assert.ok(await page.locator('#viewSwitch').isHidden());
    await page.goto(base + 'history.html#reports');
    await page.getByRole('heading', { name: 'History is turned off' }).waitFor();
    assert.equal(await page.locator('.report-totals').count(), 0);
    await context.close();
  });

  for (const colorScheme of ['light', 'dark']) {
    await check(`no sideways scroll at phone widths (${colorScheme})`, async () => {
      const { context, page } = await device({ colorScheme, extra: RETIRED.concat(MIXED) });
      await reports(page);
      for (const summary of await page.locator('.report-filter:not([hidden]) summary').all()) await summary.click();
      for (const name of ['Old Arms', 'Pro Tennis Gym Workout', 'Dumbbell Bench Press', 'Push', 'Shoulders', 'Chest', 'Bench']) {
        if (await box(page, name).count()) await box(page, name).check();
      }
      for (const width of [320, 340, 365, 375, 414]) {
        await page.setViewportSize({ width, height: 800 });
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `sideways scroll at ${width}px`);
      }
      /* The trend's longest labels: weeks across a year end, with times in hours */
      await page.getByLabel('Show').selectOption('custom');
      await page.getByLabel('From').fill('2026-09-01');
      await page.getByLabel('To (included)').fill('2027-01-10');
      await page.getByLabel('Measure').selectOption('time');
      await page.getByLabel('Period').selectOption('week');
      await page.getByText('Dec 28, 2026 – Jan 3, 2027').waitFor();
      for (const width of [320, 375]) {
        await page.setViewportSize({ width, height: 800 });
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `trend: sideways scroll at ${width}px`);
        const smallest = await page.locator('.trend-bar:not(.empty)').evaluateAll((bars) => Math.min(...bars.map((b) => b.parentElement.clientWidth)));
        assert.ok(smallest >= 40, `trend: bars squeezed to ${smallest}px at ${width}px`);
      }
      await page.setViewportSize({ width: 375, height: 800 });
      if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `reports-${colorScheme}.png`), fullPage: true });
      await context.close();
    });
  }

  await browser.close();
  stop();
  console.log(results.join('\n'));
  if (results.some((r) => r.startsWith('✖'))) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
