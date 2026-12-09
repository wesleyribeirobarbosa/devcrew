import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { compareVersions } from './daemon.js';
import type { Changes } from './files.js';
import { sync } from './init.js';
import { CLI_PATH, VERSION } from './paths.js';
import { listProjects } from './registry.js';
import { isGlobalInstall, npmGlobalRoot } from './uninstall.js';

const REPO = 'wesleyribeirobarbosa/devcrew';
const latestUrl = () => process.env.DEVCREW_UPDATE_URL || `https://api.github.com/repos/${REPO}/releases/latest`;
export const tarballUrl = (version: string) => `https://github.com/${REPO}/releases/download/v${version}/devcrew.tgz`;

/** The latest release's version (without the `v`). Throws on network or response errors. */
export async function fetchLatest(url = latestUrl()): Promise<string> {
  const res = await fetch(url, {
    headers: { 'User-Agent': `devcrew/${VERSION}`, Accept: 'application/vnd.github+json' },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
  const tag = ((await res.json()) as { tag_name?: unknown }).tag_name;
  if (typeof tag !== 'string' || !tag) throw new Error('the release has no tag_name');
  return tag.replace(/^v/, '');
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

const shell = process.platform === 'win32';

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
      const args = ['install', '-g', tarballUrl(c.latest)];
      console.log(`\nnpm ${args.join(' ')}`);
      const r = spawnSync('npm', args, { stdio: 'inherit', shell });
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
    ? spawnSync('devcrew', ['sync', '--all'], { stdio: 'inherit', shell })
    : spawnSync(process.execPath, [CLI_PATH, 'sync', '--all'], { stdio: 'inherit' });
  console.log('\nRestart Claude Code, Grok Build, Kiro, Codex and Antigravity so they load the new hooks and agents.');
  return r.status === 0 ? 0 : 1;
}
