import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Where devcrew itself is installed (the package root). */
export const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const TEMPLATES = join(PACKAGE_ROOT, 'templates');
export const WEB_ROOT = join(PACKAGE_ROOT, 'web');
export const CLI_PATH = join(PACKAGE_ROOT, 'dist', 'cli.js');
const PKG = JSON.parse(readFileSync(join(PACKAGE_ROOT, 'package.json'), 'utf8')) as { name: string; version: string };
export const PACKAGE_NAME = PKG.name;
export const VERSION = PKG.version;

/** Installed path of this package under an npm global `node_modules` directory. */
export function globalPackageDir(npmGlobalRoot: string, name = PACKAGE_NAME): string {
  if (name.startsWith('@')) {
    const slash = name.indexOf('/');
    return join(npmGlobalRoot, name.slice(0, slash), name.slice(slash + 1));
  }
  return join(npmGlobalRoot, name);
}

/** Per-user state: event log, spool, known projects. */
export function homeDir(): string {
  const home = process.env.DEVCREW_HOME || join(homedir(), '.devcrew');
  if (
    process.env.DEVCREW_HOME &&
    process.env.VITEST !== 'true' &&
    !process.env.VITEST &&
    /^\/tmp(\/|$)/.test(home) &&
    !process.env.DEVCREW_HOME_TMP_WARNED
  ) {
    process.env.DEVCREW_HOME_TMP_WARNED = '1';
    console.warn(
      `devcrew: DEVCREW_HOME is ${home} (a temp folder). Unset DEVCREW_HOME to use ~/.devcrew, or the hub will list vitest sandboxes as projects.`,
    );
  }
  return home;
}

export function defaultPort(): number {
  const p = Number(process.env.DEVCREW_PORT);
  return Number.isInteger(p) && p > 0 ? p : 4747;
}

/** Per-project files live in <project>/.devcrew. */
export function projectDir(project: string): string {
  return join(project, '.devcrew');
}
