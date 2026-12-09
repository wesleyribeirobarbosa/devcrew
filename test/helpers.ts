import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export function tempDir(prefix = 'devcrew-'): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

/** A fresh DEVCREW_HOME so tests never touch ~/.devcrew. */
export function isolateHome(): string {
  const home = tempDir('devcrew-home-');
  process.env.DEVCREW_HOME = home;
  // User-level editor configs go to temp folders too, never to the real ~/.cursor or ~/.claude.
  process.env.DEVCREW_CURSOR_HOME = join(home, 'cursor');
  process.env.DEVCREW_CLAUDE_HOME = join(home, 'claude');
  process.env.DEVCREW_CODEX_HOME = join(home, 'codex');
  process.env.DEVCREW_EDITORS_DIR = join(home, 'editors');
  process.env.DEVCREW_GEMINI_HOME = tempDir('devcrew-gemini-');
  return home;
}

export function writeJson(file: string, data: unknown) {
  writeFileSync(file, JSON.stringify(data, null, 2));
}
