/* Smoke test: the 6-hour workout timeout in the real pages, in headless Chromium.
   Serves plans/ on a free port, drives the workout, History and home pages, and checks what is stored.
   Usage (from scripts/smoke): npm run setup once, then npm test. Exits 1 on the first failure. */
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');

const KEY = 'workout:tennis-fullbody:v1';
const WORKOUT = 'tennis-fullbody-workout/workout.html';

/* python3 -m http.server on port 0 picks a free port and prints it */
function serve() {
  const server = spawn('python3', ['-u', '-m', 'http.server', '0', '--bind', '127.0.0.1',
    '--directory', path.join(__dirname, '..', '..', 'plans')]);
  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.stdout.on('data', (chunk) => {
      const port = /port (\d+)/.exec(String(chunk));
      if (port) resolve({ base: `http://localhost:${port[1]}/`, stop: () => server.kill() });
    });
  });
}

async function main() {
  const { base, stop } = await serve();
  const browser = await chromium.launch();
  const results = [];

  /* A fresh browser profile, with the history preview on or off */
  async function device(preview, { clock = false } = {}) {
    const context = await browser.newContext();
    const page = await context.newPage();
    const alerts = [];
    page.on('dialog', (d) => { alerts.push(d.message()); d.accept(); });
    page.on('pageerror', (e) => { throw e; });
    if (clock) await page.clock.install();
    await page.goto(base + '?preview=' + preview);
    return { context, page, alerts };
  }
  /* The page has built itself: Start Workout is enabled once the plan loads, on whichever tab is shown */
  const ready = (page) => page.waitForFunction(() => !document.getElementById('startWorkoutBtn').disabled);
  const active = (page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
  const doneRows = (a) => a.steps[0].rows.filter((r) => r.done).length;
  const records = (page) => page.evaluate(() => new Promise((resolve) => {
    const open = indexedDB.open('workout-history');
    open.onsuccess = () => {
      const db = open.result;
      if (!db.objectStoreNames.contains('sessions')) { resolve([]); return; }
      const all = db.transaction('sessions').objectStore('sessions').getAll();
      all.onsuccess = () => resolve(all.result);
    };
  }));
  /* Start Workout, then start and finish the first set (Barbell Back Squat, with the plan's weight) */
  async function startAndDoOneSet(page, { clock } = {}) {
    await page.goto(base + WORKOUT);
    await ready(page);
    await page.click('#startWorkoutBtn');
    const btn = page.locator('#workoutList .set-row .set-done-btn').first();
    await btn.click();
    if (clock) await page.clock.fastForward(30000); else await page.waitForTimeout(1100);
    await btn.click();
  }
  async function check(name, run) {
    try { await run(); results.push(`✓ ${name}`); }
    catch (e) { results.push(`✖ ${name}\n  ${e.message.split('\n').join('\n  ')}`); }
  }

  await check('opening History after 6 hours saves the workout once, and the next one starts fresh', async () => {
    const { context, page } = await device('history');
    await startAndDoOneSet(page);
    await page.goto(base + 'history.html?age=7');
    await page.waitForFunction(() => !document.querySelector('[data-timeout-note]').hidden);
    assert.equal(new URL(page.url()).search, '', '?age is taken out of the address');
    assert.match(await page.locator('[data-timeout-note]').textContent(), /ended by itself, and was saved to History/);
    assert.equal(await page.locator('#resume').isVisible(), false, 'no way back to the ended workout');
    assert.equal((await active(page)).clock.state, 'idle');
    let saved = await records(page);
    assert.equal(saved.length, 1);
    assert.equal(saved[0].endedBy, 'timeout');
    await page.reload();
    await page.waitForTimeout(500);
    saved = await records(page);
    assert.equal(saved.length, 1, 'still one session after reloading');
    await page.goto(base + WORKOUT + '#workout');
    await ready(page);
    assert.equal(new URL(page.url()).hash, '#plan');
    assert.match(await page.locator('#startWorkoutBtn').textContent(), /Start Workout/);
    await context.close();
  });

  await check('a workout left under 6 hours resumes as before', async () => {
    const { context, page } = await device('history');
    await startAndDoOneSet(page);
    await page.goto(base + WORKOUT + '?age=5#workout');
    await ready(page);
    const a = await active(page);
    assert.notEqual(a.clock.state, 'idle');
    assert.equal(doneRows(a), 1);
    assert.equal(new URL(page.url()).hash, '#workout');
    await context.close();
  });

  await check('a tab left open past 6 hours ends the workout on the next tap, without handling the tap', async () => {
    const { context, page, alerts } = await device('history', { clock: true });
    await startAndDoOneSet(page, { clock: true });
    await page.clock.fastForward('06:00:01');
    await page.click('#workoutMainBtn'); /* Pause */
    await page.waitForFunction(() => location.hash === '#plan');
    assert.deepEqual(alerts, ['A workout left for 6 hours without activity ended by itself, and was saved to History.']);
    assert.equal((await active(page)).clock.state, 'idle');
    assert.equal((await records(page)).length, 1);
    await context.close();
  });

  await check('workout controls count as workout actions; playing a video does not', async () => {
    const { context, page } = await device('history', { clock: true });
    await startAndDoOneSet(page, { clock: true });
    const actions = {
      'change rest time': () => page.click('#dialPlus'), /* the rest dial shows while no set timer runs */
      'edit reps': () => page.locator('#workoutList .set-row .reps-input').nth(2).fill('5'),
      'add a set': () => page.locator('#workoutList [aria-label^="Add a set"]').first().click(),
      'start a set': () => page.locator('#workoutList .set-row .set-done-btn').nth(1).click(),
      'pause the workout': () => page.click('#workoutMainBtn'),
    };
    for (const [name, act] of Object.entries(actions)) {
      const before = (await active(page)).lastActionAt;
      await page.clock.fastForward(60000);
      await act();
      assert.ok((await active(page)).lastActionAt > before, `${name} counts as a workout action`);
    }
    const before = (await active(page)).lastActionAt;
    await page.clock.fastForward(60000);
    await page.locator('#workoutList .vtoggle').first().click();
    await page.evaluate(() => document.dispatchEvent(new Event('click'))); /* a page save, as any tap makes */
    assert.equal((await active(page)).lastActionAt, before, 'playing a video is not a workout action');
    await context.close();
  });

  await check('with the preview off, a workout left 7 hours is not ended', async () => {
    const { context, page } = await device('off');
    await startAndDoOneSet(page);
    await page.goto(base + '?age=7');
    await page.waitForTimeout(500);
    assert.equal(await page.locator('[data-timeout-note]').isHidden(), true);
    const a = await active(page);
    assert.notEqual(a.clock.state, 'idle');
    assert.equal(doneRows(a), 1);
    await context.close();
  });

  await browser.close();
  stop();
  console.log(results.join('\n'));
  if (results.some((r) => r.startsWith('✖'))) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
