#!/usr/bin/env node
/**
 * UI locale gate before npm release.
 * - hub.* / dash.* / settings.* keys must match between en.json and pt.json
 * - forbid known hardcoded English menu strings in dashboard JS
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const localesDir = join(root, 'web', 'locales');

function loadJson(name) {
  return JSON.parse(readFileSync(join(localesDir, name), 'utf8'));
}

const en = loadJson('en.json');
const pt = loadJson('pt.json');
const enKeys = new Set(Object.keys(en));
const ptKeys = new Set(Object.keys(pt));

const prefixes = ['hub.', 'dash.', 'settings.'];
const problems = [];

for (const p of prefixes) {
  const ek = [...enKeys].filter((k) => k.startsWith(p));
  const pk = [...ptKeys].filter((k) => k.startsWith(p));
  for (const k of ek) {
    if (!ptKeys.has(k)) problems.push(`missing pt: ${k}`);
  }
  for (const k of pk) {
    if (!enKeys.has(k)) problems.push(`missing en: ${k}`);
  }
}

const jsFiles = [
  'web/js/view.js',
  'web/js/main.js',
  'web/js/hub.js',
  'web/js/settings.js',
].map((f) => join(root, f));

/** User-visible literals that must go through locales (regression guards). */
const forbidden = [
  { re: /<b>Archive<\/b>/, msg: 'hardcoded Archive menu' },
  { re: /<b>Restore<\/b><span>Show it in the main view/, msg: 'hardcoded Restore menu' },
  { re: /Remove from the dashboard<\/b>/, msg: 'hardcoded Remove menu' },
  { re: /Waiting for you<\/span>/, msg: 'hardcoded Waiting for you (use locale)' },
  { re: /<span class="tab__txt">Projects<\/span>/, msg: 'hardcoded Projects tab' },
  { re: /<span class="setbtn__l">Settings<\/span>/, msg: 'hardcoded Settings button' },
];

for (const file of jsFiles) {
  const src = readFileSync(file, 'utf8');
  for (const { re, msg } of forbidden) {
    if (re.test(src)) problems.push(`${msg} in ${file.replace(root + '/', '')}`);
  }
}

if (problems.length) {
  console.error('UI locale check failed:\n');
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}

console.log('UI locale check OK:', {
  enKeys: enKeys.size,
  ptKeys: ptKeys.size,
  guardedFiles: jsFiles.length,
});