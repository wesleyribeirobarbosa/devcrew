import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Where devcrew itself is installed (the package root). */
export const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const TEMPLATES = join(PACKAGE_ROOT, 'templates');
export const WEB_ROOT = join(PACKAGE_ROOT, 'web');
export const CLI_PATH = join(PACKAGE_ROOT, 'dist', 'cli.js');
export const VERSION = JSON.parse(readFileSync(join(PACKAGE_ROOT, 'package.json'), 'utf8')).version as string;

/** Per-user state: event log, spool, known projects. */
export function homeDir(): string {
  return process.env.DEVCREW_HOME || join(homedir(), '.devcrew');
}

export function defaultPort(): number {
  const p = Number(process.env.DEVCREW_PORT);
  return Number.isInteger(p) && p > 0 ? p : 4747;
}

/** Per-project files live in <project>/.devcrew. */
export function projectDir(project: string): string {
  return join(project, '.devcrew');
}
