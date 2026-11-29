/* Smoke test: data saved under the Pro Tennis Gym Workout's former ID (tennis-fullbody) moves to PL-0001
   in the real pages, in headless Chromium: an active session still resumes, and History keeps every session.
   Usage (from scripts/smoke): npm run setup once, then npm test. Exits 1 on the first failure. */
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');

const OLD_KEY = 'workout:tennis-fullbody:v1', KEY = 'workout:PL-0001:v1';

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

/* A History session as an earlier version of the app saved it, under the former ID */
function oldSession(id, startedAt) {
  return {
    formatVersion: 1, id, planId: 'tennis-fullbody', planTitle: 'Pro Tennis Gym Workout',
    startedAt, endedAt: startedAt, timeZone: 'America/New_York', localDate: startedAt.slice(0, 10),
    endedBy: 'finish', status: 'completed', trainingMs: 3900000, warmupMs: 0, cooldownMs: 0,
    exercises: [{ exerciseId: 'EX-0001', name: 'Barbell Back Squat', target: { sets: 1, reps: 6 },
      sets: [{ done: true, reps: 6, load: { type: 'weight', lb: 135 }, durationMs: 42000 }] }],
    updatedAt: startedAt, deletedAt: null,
  };
}

async function main() {
  const { base, stop } = await serve();
  const browser = await chromium.launch();
  const results = [];
  async function check(name, run) {
    try { await run(); results.push(`✓ ${name}`); }
    catch (e) { results.push(`✖ ${name}\n  ${e.message.split('\n').join('\n  ')}`); }
  }
  const ready = (page) => page.waitForFunction(() => !document.getElementById('startWorkoutBtn').disabled);
  const records = (page) => page.evaluate(() => new Promise((resolve) => {
    const open = indexedDB.open('workout-history', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('sessions', { keyPath: 'id' });
    open.onsuccess = () => {
      const all = open.result.transaction('sessions').objectStore('sessions').getAll();
      all.onsuccess = () => { open.result.close(); resolve(all.result); };
    };
  }));
  const putRecords = (page, list) => page.evaluate((list) => new Promise((resolve) => {
    const open = indexedDB.open('workout-history', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('sessions', { keyPath: 'id' });
    open.onsuccess = () => {
      const tx = open.result.transaction('sessions', 'readwrite');
      list.forEach((r) => tx.objectStore('sessions').put(r));
      tx.oncomplete = () => { open.result.close(); resolve(); };
    };
  }), list);

  /* A device as the last version left it: an active session and two History sessions under tennis-fullbody */
  async function oldDevice() {
    const context = await browser.newContext();
    const page = await context.newPage();
    page.on('dialog', (d) => d.accept());
    page.on('pageerror', (e) => { throw e; });
    await page.goto(base + 'workout.html?plan=PL-0001&preview=history');
    await ready(page);
    await page.click('#startWorkoutBtn');
    const btn = page.locator('#workoutList .set-row .set-done-btn').first();
    await btn.click();
    await page.waitForTimeout(1100);
    await btn.click();
    await page.goto('about:blank');
    await page.goto(base + 'library/plans.json'); /* same origin, no app script running */
    await page.evaluate(([from, to]) => {
      const saved = JSON.parse(localStorage.getItem(to));
      saved.planId = 'tennis-fullbody';
      localStorage.setItem(from, JSON.stringify(saved));
      localStorage.removeItem(to);
    }, [OLD_KEY, KEY]);
    await putRecords(page, [oldSession('old-a', '2026-11-20T18:05:00.000Z'), oldSession('old-b', '2026-11-22T18:05:00.000Z')]);
    return { context, page };
  }
  const stored = (page) => page.evaluate(([a, b]) => [localStorage.getItem(a), JSON.parse(localStorage.getItem(b))], [OLD_KEY, KEY]);

  await check('the old address opens the plan, and the active session resumes under PL-0001', async () => {
    const { context, page } = await oldDevice();
    await page.goto(base + 'tennis-fullbody-workout/workout.html#workout');
    await ready(page);
    const url = new URL(page.url());
    assert.equal(url.pathname + url.search + url.hash, '/workout.html?plan=PL-0001#workout');
    const [old, now] = await stored(page);
    assert.equal(old, null, 'nothing left under the former ID');
    assert.equal(now.planId, 'PL-0001');
    assert.notEqual(now.clock.state, 'idle');
    assert.equal(now.steps[0].rows.filter((r) => r.done).length, 1, 'the done set is still there');
    assert.equal(await page.locator('#workoutList .set-row.set-done').count(), 1, 'and shown');
    await context.close();
  });

  await check('History keeps every session under PL-0001, and Return to workout leads back to it', async () => {
    const { context, page } = await oldDevice();
    await page.goto(base + 'history.html');
    await page.locator('#resume a').waitFor();
    assert.equal(await page.locator('#resume a').getAttribute('href'), 'workout.html?plan=PL-0001#workout');
    const saved = await records(page);
    assert.deepEqual(saved.map((r) => [r.id, r.planId, r.planTitle]).sort(),
      [['old-a', 'PL-0001', 'Pro Tennis Gym Workout'], ['old-b', 'PL-0001', 'Pro Tennis Gym Workout']]);
    assert.equal(await page.locator('.session-plan').count(), 2);
    assert.equal((await stored(page))[0], null);
    await context.close();
  });

  await check('the home page moves the data too, and opening it again changes nothing', async () => {
    const { context, page } = await oldDevice();
    await page.goto(base);
    await page.waitForFunction((k) => localStorage.getItem(k) !== null, KEY);
    const first = [await stored(page), await records(page)];
    await page.reload();
    await page.waitForTimeout(500);
    assert.deepEqual([await stored(page), await records(page)], first);
    await context.close();
  });

  await browser.close();
  stop();
  console.log(results.join('\n'));
  if (results.some((r) => r.startsWith('✖'))) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
