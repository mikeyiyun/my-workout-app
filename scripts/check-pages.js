/* Checks the app's code without a browser: every script parses (the .js files and the scripts inside
   the HTML pages, which nothing else checks), and only storage.js touches browser storage.
   Usage: node scripts/check-pages.js   Exits 1 on any problem, naming the file. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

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

if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log('OK: every script parses, only storage.js touches browser storage, and every page loads the same app version');
