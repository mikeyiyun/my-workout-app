/* Checks the app's code without a browser: every script parses (the .js files and the scripts inside
   the HTML pages, which nothing else checks), and only storage.js touches browser storage.
   Usage: node scripts/check-pages.js   Exits 1 on any problem, naming the file. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');

const APP = path.join(__dirname, '..', 'app');
const STORAGE_ONLY_IN = path.join(APP, 'storage.js');
const BROWSER_STORAGE = /\b(localStorage|sessionStorage|indexedDB)\b/;

/* app/library links to ../library, which holds content, not code */
function files(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) return [];
    if (entry.isDirectory()) return files(full);
    return /\.(js|html)$/.test(entry.name) ? [full] : [];
  });
}

/* The scripts written into an HTML page; ones loaded with src= are checked as .js files */
function inlineScripts(html) {
  return [...html.matchAll(/<script(\s[^>]*)?>([\s\S]*?)<\/script>/g)]
    .filter((m) => !/\ssrc=/.test(m[1] || ''))
    .map((m) => ({ code: m[2], line: html.slice(0, m.index).split('\n').length }));
}

const problems = [];
for (const file of files(APP)) {
  const name = path.relative(path.join(__dirname, '..'), file);
  const text = fs.readFileSync(file, 'utf8');
  const scripts = file.endsWith('.js') ? [{ code: text, line: 1 }] : inlineScripts(text);
  for (const script of scripts) {
    try { new vm.Script(script.code, { filename: name, lineOffset: script.line - 1 }); }
    catch (e) { problems.push(`${name}:${script.line}: ${e.message}`); }
    if (file !== STORAGE_ONLY_IN && BROWSER_STORAGE.test(script.code)) {
      problems.push(`${name}:${script.line}: uses browser storage directly; go through storage.js (WorkoutStorage)`);
    }
  }
}

/* Every page loads the app's own scripts and stylesheet with one shared ?v= version. Browsers (and GitHub Pages,
   for 10 minutes) keep files they have seen, so without it a new page can run with an old script after publishing.
   Change the version on every page whenever an app .js or .css file changes. */
const versions = new Map();
for (const file of files(APP).filter((f) => f.endsWith('.html'))) {
  const name = path.relative(path.join(__dirname, '..'), file);
  const html = fs.readFileSync(file, 'utf8');
  for (const m of html.matchAll(/<(?:script[^>]*\ssrc|link[^>]*\shref)="([^"]+\.(?:js|css)(?:\?[^"]*)?)"/g)) {
    if (/^https?:/.test(m[1])) continue;
    const v = /\?v=([^&"]+)$/.exec(m[1]);
    if (!v) problems.push(`${name}: ${m[1]} needs the app version, such as ${m[1]}?v=1`);
    else versions.set(v[1], (versions.get(v[1]) || []).concat(`${name}: ${m[1]}`));
  }
}
if (versions.size > 1) {
  problems.push('Pages use different app versions; use one everywhere:\n  ' + [...versions.values()].map((l) => l[0]).join('\n  '));
}

/* WorkoutPreview.page() uses all four app scripts (it moves saved data with PlanRules before anything reads it),
   and a missing one fails only in a console message, so every page that calls it loads them first */
const PAGE_NEEDS = ['storage.js', 'session.js', 'preview.js', 'plan.js'];
for (const file of files(APP).filter((f) => f.endsWith('.html'))) {
  const name = path.relative(path.join(__dirname, '..'), file);
  const html = fs.readFileSync(file, 'utf8');
  const call = html.indexOf('WorkoutPreview.page(');
  if (call < 0) continue;
  for (const script of PAGE_NEEDS) {
    const at = html.search(new RegExp(`<script[^>]*\\ssrc="${script.replace('.', '\\.')}[?"]`));
    if (at < 0 || at > call) problems.push(`${name}: load ${script} before WorkoutPreview.page() is called`);
  }
}

/* --staged (the pre-commit hook): a commit that changes an app .js or .css file must raise the app version too.
   CI checks a commit already made, so it skips this. */
if (process.argv.includes('--staged')) {
  const git = (args) => execFileSync('git', args, { cwd: path.join(__dirname, '..'), encoding: 'utf8' });
  const version = (spec) => { try { return (/\?v=([^&"]+)"/.exec(git(['show', spec])) || [])[1]; } catch (e) { return null; } };
  const changed = git(['diff', '--cached', '--name-only']).split('\n')
    .filter((f) => /^app\/.*\.(js|css)$/.test(f) && !f.startsWith('app/library/'));
  const before = version('HEAD:app/index.html'), after = version(':app/index.html');
  if (changed.length && before && before === after) {
    problems.push(`${changed.join(', ')} changed, but the app version is still ?v=${before}; raise it on every page`);
  }
}

if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log('OK: every script parses, only storage.js touches browser storage, every page loads the app scripts it needs and the same app version');
