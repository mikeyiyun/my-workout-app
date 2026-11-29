/* Checks the app's code without a browser: every script parses (the .js files and the scripts inside
   the HTML pages, which nothing else checks), and only storage.js touches browser storage.
   Usage: node scripts/check-pages.js   Exits 1 on any problem, naming the file. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const APP = path.join(__dirname, '..', 'plans');
const STORAGE_ONLY_IN = path.join(APP, 'storage.js');
const BROWSER_STORAGE = /\b(localStorage|sessionStorage|indexedDB)\b/;

/* plans/library links to ../library, which holds content, not code */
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

if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log('OK: every script parses, and only storage.js touches browser storage');
