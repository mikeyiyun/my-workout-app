/* Smoke test: downloading a History backup from the real History page, in headless Chromium.
   The file holds every History record, deletion markers included, and nothing else; the share sheet is offered
   where a normal download isn't possible; and nothing says a backup was saved when it wasn't.
   Usage (from scripts/smoke): npm run setup once, then npm test. Exits 1 on the first failure. */
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const path = require('node:path');

const TIME_ZONE = 'America/New_York';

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

function session(id, startedAt) {
  return {
    formatVersion: 1, id, planId: 'PL-0001', planTitle: 'Pro Tennis Gym Workout',
    startedAt, endedAt: startedAt, timeZone: TIME_ZONE, localDate: startedAt.slice(0, 10),
    endedBy: 'finish', status: 'completed', trainingMs: 3900000, warmupMs: 0, cooldownMs: 0,
    exercises: [{ exerciseId: 'EX-0001', name: 'Barbell Back Squat', target: { sets: 1, reps: 6 },
      sets: [{ done: true, reps: 6, load: { type: 'weight', lb: 135 }, durationMs: 42000 }] }],
    updatedAt: startedAt, deletedAt: null,
  };
}
const KEPT = session('kept', '2026-11-20T18:05:00.000Z');
const MARKER = { id: 'gone', updatedAt: '2026-11-22T09:00:00.000Z', deletedAt: '2026-11-22T09:00:00.000Z' };
const WAITING = session('waiting', '2026-11-23T18:05:00.000Z');

/* Today's date where the browser is, as the file name should have it */
function today() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}
const byId = (list) => [...list].sort((a, b) => (a.id < b.id ? -1 : 1));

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

  /* A device with the preview on, History holding records, an active session, and a session waiting to be saved.
     init: a script run before the page's own, to change what the browser offers. */
  async function device(records, init) {
    const context = await browser.newContext({ acceptDownloads: true, timezoneId: TIME_ZONE });
    if (init) await context.addInitScript(init);
    const page = await context.newPage();
    page.on('pageerror', (e) => { throw e; });
    await page.goto(base + 'library/plans.json'); /* same origin, no app script running */
    await page.evaluate((waiting) => {
      localStorage.setItem('workout:preview', 'history');
      localStorage.setItem('workout:PL-0001:v1', JSON.stringify({ savedAt: Date.now(), lastActionAt: Date.now(),
        clock: { state: 'paused', elapsed: 1000, ended: false }, steps: [] }));
      /* A session whose save failed; the page saves it to History on open, so a backup made then includes it.
         Here its ID is also kept as a marker in History, so the open doesn't add it: it stays deleted. */
      localStorage.setItem('workout:unsaved-sessions', JSON.stringify({ [waiting.id]: waiting }));
    }, WAITING);
    await putRecords(page, records);
    await page.goto(base + 'history.html');
    await page.getByRole('button', { name: 'Download backup' }).waitFor();
    return { context, page };
  }
  const backupText = (page) => page.locator('.backup').innerText();

  await check('Download saves one file with every History record, deletion markers included, and nothing else', async () => {
    const waitingMarker = { id: WAITING.id, updatedAt: '2026-11-24T09:00:00.000Z', deletedAt: '2026-11-24T09:00:00.000Z' };
    const { context, page } = await device([KEPT, MARKER, waitingMarker]);
    assert.match(await backupText(page), /kept only on this device/);
    assert.match(await backupText(page), /No backup has been downloaded or shared on this device yet/);
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download backup' }).click()]);
    assert.equal(download.suggestedFilename(), `workout-history-${today()}.json`);
    const backup = JSON.parse(fs.readFileSync(await download.path(), 'utf8'));
    assert.deepEqual(Object.keys(backup), ['type', 'backupVersion', 'exportedAt', 'sessions']);
    assert.equal(backup.type, 'workout-history-backup');
    assert.equal(backup.backupVersion, 1);
    assert.ok(Math.abs(Date.parse(backup.exportedAt) - Date.now()) < 60000, 'exportedAt is now');
    assert.deepEqual(byId(backup.sessions), byId([KEPT, MARKER, waitingMarker]));
    assert.match(await backupText(page), /was given workout-history-.*\.json to download/);
    assert.match(await backupText(page), /Last backup downloaded/);
    await page.reload();
    await page.getByRole('button', { name: 'Download backup' }).waitFor();
    assert.match(await backupText(page), /Last backup downloaded/, 'the date is remembered');
    const keys = await page.evaluate(() => Object.keys(localStorage));
    assert.ok(keys.includes('workout:last-backup-download'));
    await context.close();
  });

  await check('with an empty History, Download still works and the file has no sessions', async () => {
    const empty = await browser.newContext({ acceptDownloads: true, timezoneId: TIME_ZONE });
    const page2 = await empty.newPage();
    await page2.goto(base + 'history.html?preview=history');
    await page2.getByRole('button', { name: 'Download backup' }).waitFor();
    const [download2] = await Promise.all([page2.waitForEvent('download'), page2.getByRole('button', { name: 'Download backup' }).click()]);
    assert.deepEqual(JSON.parse(fs.readFileSync(await download2.path(), 'utf8')).sessions, []);
    await empty.close();
  });

  /* As in the iPhone home screen app: no normal download, but a share sheet */
  const homeScreenApp = () => {
    Object.defineProperty(navigator, 'standalone', { value: true });
    window.sharedFiles = [];
    navigator.canShare = (data) => !!(data && data.files);
    navigator.share = (data) => data.files[0].text().then((text) => { window.sharedFiles.push({ name: data.files[0].name, text }); });
  };

  await check('where a normal download isn’t possible, the share sheet is offered with the same file', async () => {
    const { context, page } = await device([KEPT, MARKER], homeScreenApp);
    let downloaded = false;
    page.on('download', () => { downloaded = true; });
    await page.getByRole('button', { name: 'Download backup' }).click();
    await page.getByRole('button', { name: 'Share backup file' }).waitFor();
    assert.match(await backupText(page), /can’t download/);
    assert.match(await backupText(page), /No backup has been downloaded/, 'not saved yet');
    await page.getByRole('button', { name: 'Share backup file' }).click();
    await page.waitForFunction(() => window.sharedFiles.length === 1);
    const [shared] = await page.evaluate(() => window.sharedFiles);
    assert.equal(shared.name, `workout-history-${today()}.json`);
    const ids = JSON.parse(shared.text).sessions.map((s) => s.id).sort();
    assert.deepEqual(ids, ['gone', 'kept', 'waiting'], 'the waiting session was saved to History on open');
    assert.match(await backupText(page), /was shared/);
    assert.match(await backupText(page), /Last backup downloaded/);
    assert.equal(downloaded, false);
    await context.close();
  });

  await check('a cancelled share says no backup was saved', async () => {
    const cancels = () => {
      Object.defineProperty(navigator, 'standalone', { value: true });
      navigator.canShare = () => true;
      navigator.share = () => Promise.reject(new DOMException('cancelled', 'AbortError'));
    };
    const { context, page } = await device([KEPT], cancels);
    await page.getByRole('button', { name: 'Download backup' }).click();
    await page.getByRole('button', { name: 'Share backup file' }).click();
    await page.getByText('Sharing was cancelled, so no backup was saved.').waitFor();
    assert.match(await backupText(page), /No backup has been downloaded/);
    await context.close();
  });

  await check('with neither download nor share, the page says no backup was saved', async () => {
    const neither = () => { Object.defineProperty(navigator, 'standalone', { value: true }); navigator.canShare = undefined; };
    const { context, page } = await device([KEPT], neither);
    await page.getByRole('button', { name: 'Download backup' }).click();
    await page.getByText(/can’t download or share files, so no backup was saved/).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Share backup file' }).isVisible(), false);
    assert.match(await backupText(page), /No backup has been downloaded/);
    await context.close();
  });

  /* Restore, ticket 10: the file is checked and compared, and nothing is written before Restore */
  const backupFile = (sessions, top = {}) => ({ name: 'workout-history-2026-11-29.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ type: 'workout-history-backup', backupVersion: 1, exportedAt: '2026-11-29T15:30:00.000Z', sessions, ...top })) });
  const chooseFile = async (page, file) => {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Choose backup file…' }).click()]);
    await chooser.setFiles(file);
  };
  const historyIds = (page) => page.evaluate(() => new Promise((resolve) => {
    const open = indexedDB.open('workout-history', 1);
    open.onsuccess = () => {
      const req = open.result.transaction('sessions').objectStore('sessions').getAll();
      req.onsuccess = () => { open.result.close(); resolve(req.result.map((r) => r.id + ':' + r.updatedAt + ':' + r.planId).sort()); };
    };
  }));

  await check('a file that can’t be used is rejected with its reason, shown as text, and History is unchanged', async () => {
    const { context, page } = await device([KEPT, MARKER]);
    const before = await historyIds(page);
    await chooseFile(page, backupFile([], { backupVersion: 2 }));
    await page.getByText(/can’t be restored\. This backup was made by a newer version/).waitFor();
    await chooseFile(page, { name: '<b>odd</b>.json', mimeType: 'application/json', buffer: Buffer.from('not json') });
    await page.getByText('<b>odd</b>.json can’t be restored', { exact: false }).waitFor();
    assert.equal(await page.locator('.restore b').count(), 0, 'the file name is text, not page code');
    await chooseFile(page, backupFile([KEPT, { ...KEPT }]));
    await page.getByText(/Entry 2 of 2 has the same ID as entry 1/).waitFor();
    assert.equal(await page.locator('.restore-preview').isVisible(), false);
    assert.deepEqual(await historyIds(page), before);
    await context.close();
  });

  await check('a valid file shows what restoring would change, and Cancel leaves History as it was', async () => {
    const { context, page } = await device([KEPT, MARKER, session('stays', '2026-11-21T18:05:00.000Z')]);
    const before = await historyIds(page);
    const newer = { ...KEPT, trainingMs: 1, updatedAt: '2026-11-25T09:00:00.000Z' };
    const former = { ...session('former', '2026-11-19T18:05:00.000Z'), planId: 'tennis-fullbody' };
    const deletes = { id: 'stays', updatedAt: '2026-11-26T09:00:00.000Z', deletedAt: '2026-11-26T09:00:00.000Z' };
    await chooseFile(page, backupFile([newer, former, deletes, MARKER, session('new', '2026-11-24T18:05:00.000Z')]));
    const preview = page.locator('.restore-preview');
    await preview.waitFor();
    const text = await preview.innerText();
    for (const line of ['2 sessions added', '1 session updated', '1 session deleted', '1 session left unchanged']) assert.match(text, new RegExp(line));
    await page.getByRole('button', { name: 'Cancel' }).click();
    await page.getByText('Restore cancelled. History is as it was.').waitFor();
    assert.equal(await preview.isVisible(), false);
    assert.deepEqual(await historyIds(page), before);
    await context.close();
  });

  /* Restore, ticket 11: confirming merges the file into History here, all of it or none */
  const historyAll = (page) => page.evaluate(() => new Promise((resolve) => {
    const open = indexedDB.open('workout-history', 1);
    open.onsuccess = () => {
      const req = open.result.transaction('sessions').objectStore('sessions').getAll();
      req.onsuccess = () => { open.result.close(); resolve(req.result); };
    };
  })).then(byId);
  const restoreFile = async (page, file) => {
    await chooseFile(page, file);
    await page.locator('.restore-preview').waitFor();
    await page.getByRole('button', { name: 'Restore', exact: true }).click();
  };

  await check('Restore merges the file into History: added, updated, deleted, moved to the current plan ID, and the list shows it', async () => {
    const { context, page } = await device([KEPT, MARKER, session('stays', '2026-11-21T18:05:00.000Z'), session('older', '2026-11-18T18:05:00.000Z')]);
    const newer = { ...KEPT, trainingMs: 1, updatedAt: '2026-11-25T09:00:00.000Z' };
    const former = { ...session('former', '2026-11-19T18:05:00.000Z'), planId: 'tennis-fullbody', planTitle: 'Old title' };
    const deletes = { id: 'stays', updatedAt: '2026-11-26T09:00:00.000Z', deletedAt: '2026-11-26T09:00:00.000Z' };
    const comesBack = session('gone', '2026-11-12T18:05:00.000Z'); /* deleted here after this backup was made */
    await restoreFile(page, backupFile([newer, former, deletes, comesBack, session('older', '2026-11-18T18:05:00.000Z')]));
    await page.getByText(/Restored workout-history-2026-11-29\.json: 1 session added, 1 session updated, 1 session deleted and 2 sessions left unchanged/).waitFor();
    assert.deepEqual(await historyAll(page), byId([newer, { ...former, planId: 'PL-0001' }, deletes, MARKER, session('older', '2026-11-18T18:05:00.000Z'), WAITING]));
    const listed = await page.locator('.session-list .session-plan').allInnerTexts();
    assert.equal(listed.length, 4, 'kept, older, former, waiting: the deleted ones are not listed');
    assert.ok(listed.includes('Old title'), 'the recorded title is kept');
    /* The same file again changes nothing */
    const after = await historyAll(page);
    await restoreFile(page, backupFile([newer, former, deletes, comesBack]));
    await page.getByText(/no session shown in History changed/).waitFor();
    assert.deepEqual(await historyAll(page), after);
    await context.close();
  });

  await check('download, clear site storage, restore: the same sessions and deletion markers are back; an invalid file changes nothing', async () => {
    const { context, page } = await device([KEPT, MARKER]);
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download backup' }).click()]);
    const text = fs.readFileSync(await download.path(), 'utf8');
    const before = await historyAll(page);
    await page.evaluate(() => new Promise((resolve) => {
      localStorage.clear();
      localStorage.setItem('workout:preview', 'history');
      const req = indexedDB.deleteDatabase('workout-history');
      req.onsuccess = req.onerror = req.onblocked = () => resolve();
    }));
    await page.reload();
    await page.getByText('No history yet').waitFor();
    await chooseFile(page, { name: 'broken.json', mimeType: 'application/json', buffer: Buffer.from(text.replace('"backupVersion": 1', '"backupVersion": 7')) });
    await page.getByText(/broken\.json can’t be restored/).waitFor();
    assert.deepEqual(await historyAll(page), []);
    await restoreFile(page, { name: download.suggestedFilename(), mimeType: 'application/json', buffer: Buffer.from(text) });
    await page.getByText(/Restored workout-history-.*: 2 sessions added, 0 sessions updated, 0 sessions deleted and 1 session left unchanged/).waitFor();
    assert.deepEqual(await historyAll(page), before);
    await context.close();
  });

  /* Ticket 13: sessions deleted here that a backup holds come back only when the person ticks to bring them back */
  await check('a deleted session stays deleted unless Bring back deleted sessions is ticked, and then comes back and is listed', async () => {
    const deletedLater = session('deleted-later', '2026-11-15T18:05:00.000Z');
    const { context, page } = await device([KEPT, { id: deletedLater.id, updatedAt: '2026-11-25T09:00:00.000Z', deletedAt: '2026-11-25T09:00:00.000Z' }]);
    const file = backupFile([KEPT, deletedLater]);
    await chooseFile(page, file);
    const preview = page.locator('.restore-preview');
    await preview.waitFor();
    const box = page.getByRole('checkbox', { name: 'Bring back deleted sessions' });
    assert.equal(await box.isChecked(), false, 'off by default');
    assert.match(await preview.innerText(), /holds 1 session deleted on this device since/);
    assert.match(await preview.innerText(), /2 sessions left unchanged/);
    await box.check();
    assert.match(await preview.innerText(), /1 deleted session brought back/);
    assert.match(await preview.innerText(), /1 session left unchanged/);
    await box.uncheck();
    assert.doesNotMatch(await preview.innerText(), /brought back/);
    await page.getByRole('button', { name: 'Restore', exact: true }).click();
    await page.getByText(/no session shown in History changed/).waitFor();
    assert.equal(await page.locator('.session-list .session-item').count(), 2, 'kept and waiting; the deleted one stays deleted');
    await chooseFile(page, file);
    await preview.waitFor();
    await page.getByRole('checkbox', { name: 'Bring back deleted sessions' }).check();
    await page.getByRole('button', { name: 'Restore', exact: true }).click();
    await page.getByText(/1 deleted session brought back and 1 session left unchanged/).waitFor();
    assert.equal(await page.locator('.session-list .session-item').count(), 3, 'the deleted one is listed again');
    const back = (await historyAll(page)).find((r) => r.id === deletedLater.id);
    assert.deepEqual({ ...back, updatedAt: null }, { ...deletedLater, updatedAt: null });
    assert.ok(back.updatedAt > '2026-11-25T09:00:00.000Z', 'changed after its marker');
    await chooseFile(page, file);
    await preview.waitFor();
    assert.equal(await page.getByRole('checkbox', { name: 'Bring back deleted sessions' }).count(), 0, 'nothing left to bring back');
    await context.close();
  });

  await check('with the preview off, History offers no backup', async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(base + 'history.html');
    await page.getByText('History is turned off').waitFor();
    assert.equal(await page.locator('.backup').count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Choose backup file…' }).count(), 0);
    await context.close();
  });

  await browser.close();
  stop();
  console.log(results.join('\n'));
  if (results.some((r) => r.startsWith('✖'))) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
