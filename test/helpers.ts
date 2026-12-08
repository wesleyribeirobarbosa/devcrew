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
  return home;
}

export function writeJson(file: string, data: unknown) {
  writeFileSync(file, JSON.stringify(data, null, 2));
}
