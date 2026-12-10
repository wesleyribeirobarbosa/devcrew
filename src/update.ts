import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { compareVersions } from './daemon.js';
import type { Changes } from './files.js';
import { sync } from './init.js';
import { CLI_PATH, PACKAGE_ROOT, VERSION } from './paths.js';
import { listProjects } from './registry.js';
import { isGlobalInstall, npmGlobalRoot } from './uninstall.js';

const REPO = 'wesleyribeirobarbosa/devcrew';
const PKG_NAME = JSON.parse(readFileSync(join(PACKAGE_ROOT, 'package.json'), 'utf8')).name as string;

const npmLatestUrl = () => `https://registry.npmjs.org/${PKG_NAME}/latest`;
/** Default version check: npm registry. Override with `DEVCREW_UPDATE_URL` (npm `latest` JSON or GitHub releases API). */
const latestUrl = () => process.env.DEVCREW_UPDATE_URL || npmLatestUrl();

/** GitHub release tarball (legacy install path; still used in release assets). */
export const tarballUrl = (version: string) => `https://github.com/${REPO}/releases/download/v${version}/devcrew.tgz`;

/** Spec passed to `npm install -g` when updating a global install from the registry. */
export const npmInstallSpec = (version: string) => `${PKG_NAME}@${version}`;

function parseLatestBody(url: string, body: unknown): string {
  if (body && typeof body === 'object') {
    const o = body as Record<string, unknown>;
    if (typeof o.tag_name === 'string' && o.tag_name) return o.tag_name.replace(/^v/, '');
    if (typeof o.version === 'string' && o.version) return o.version;
  }
  throw new Error(url.includes('github.com') ? 'the release has no tag_name' : 'the registry entry has no version');
}

/** The latest published version (without a leading `v`). Throws on network or response errors. */
export async function fetchLatest(url = latestUrl()): Promise<string> {
  const github = url.includes('github.com');
  const res = await fetch(url, {
    headers: github
      ? { 'User-Agent': `devcrew/${VERSION}`, Accept: 'application/vnd.github+json' }
      : { Accept: 'application/json' },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(github ? `GitHub answered ${res.status}` : `npm registry answered ${res.status}`);
  return parseLatestBody(url, await res.json());
}

export interface UpdateCheck {
  current: string;
  latest: string;
  newer: boolean;
}
export async function checkUpdate(url?: string): Promise<UpdateCheck> {
  const latest = await fetchLatest(url);
  return { current: VERSION, latest, newer: compareVersions(latest, VERSION) > 0 };
}

/** Syncs every registered project with a team (watched-only ones are skipped). Returns how many failed. */
export function syncAll(onProject: (path: string, result: Changes | Error) => void): number {
  let failed = 0;
  for (const p of listProjects()) {
    if (p.watched || !existsSync(join(p.path, '.devcrew', 'roles'))) continue;
    try {
      onProject(p.path, sync(p.path));
    } catch (e) {
      failed++;
      onProject(p.path, e instanceof Error ? e : new Error(String(e)));
    }
  }
  return failed;
}

/** When updating from a global install, prefer npm registry; use GitHub tarball when tarball mode is on. */
function globalUpdateInstallArgs(latest: string): string[] {
  const custom = process.env.DEVCREW_UPDATE_URL;
  const useTarball = process.env.DEVCREW_UPDATE_TARBALL === '1' || (!!custom && custom.includes('github.com'));
  if (useTarball) return ['install', '-g', tarballUrl(latest)];
  return ['install', '-g', npmInstallSpec(latest)];
}

/** `devcrew update [--check]`. Returns the exit code. */
export async function update(checkOnly: boolean): Promise<number> {
  let c: UpdateCheck;
  try {
    c = await checkUpdate();
  } catch (e) {
    console.error(`Could not check for updates: ${e instanceof Error ? e.message : String(e)}`);
    return 1;
  }
  console.log(`devcrew ${c.current} installed, latest is ${c.latest}.`);
  if (checkOnly) {
    console.log(c.newer ? 'Run `devcrew update` to install it.' : 'Already up to date.');
    return 0;
  }
  const global = isGlobalInstall(npmGlobalRoot());
  if (c.newer) {
    if (global) {
      const args = globalUpdateInstallArgs(c.latest);
      console.log(`\nnpm ${args.join(' ')}`);
      const r = spawnSync('npm', args, { stdio: 'inherit', shell: process.platform === 'win32' });
      if (r.status !== 0) {
        console.error(`\nnpm failed. Run it yourself: npm ${args.join(' ')}`);
        return 1;
      }
    } else {
      console.log('\ndevcrew runs from a clone, not a global npm install. Update it with: git pull && npm run build');
    }
  } else console.log('Already up to date.');
  // The (new) CLI does the sync, so the new templates and hooks are written, and it restarts the dashboard.
  console.log('\nUpdating every project…\n');
  const r = global
    ? spawnSync('devcrew', ['sync', '--all'], { stdio: 'inherit', shell: process.platform === 'win32' })
    : spawnSync(process.execPath, [CLI_PATH, 'sync', '--all'], { stdio: 'inherit' });
  console.log('\nRestart Claude Code, Grok Build, Kiro, Codex and Antigravity so they load the new hooks and agents.');
  return r.status === 0 ? 0 : 1;
}