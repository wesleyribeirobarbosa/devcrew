import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { atomicWrite } from './files.js';
import { homeDir, projectDir } from './paths.js';
import { canonicalPath, hostCtx, isHostForm, isProbeable, samePath } from './pathmap.js';

export interface ProjectEntry {
  id: string;
  path: string;
  name: string;
  addedAt: string;
  /** Seen by `devcrew watch` but without a devcrew team: feed and sessions only. */
  watched?: boolean;
  /** Hidden from the dashboard's main view; any new activity in the project brings it back. */
  archived?: boolean;
}

export function projectId(path: string): string {
  return createHash('sha1').update(canonicalPath(path)).digest('hex').slice(0, 10);
}

/** True when `dir` is the OS temp root (Linux `/tmp`, macOS `/var/folders/.../T`, or `os.tmpdir()`). */
function isOsTempDirectory(dir: string): boolean {
  const d = canonicalPath(dir);
  const root = canonicalPath(tmpdir());
  if (d === root || d.startsWith(`${root}/`)) return true;
  if (d === '/tmp' || d.startsWith('/tmp/')) return true;
  // macOS: /var/folders/<hash>/<hash>/T/...
  if (/^\/var\/folders\/[^/]+\/[^/]+\/T(\/|$)/.test(d)) return true;
  return false;
}

/** `mkdtemp('devcrew-')` sandboxes from vitest; not real user projects outside tests. */
export function isEphemeralTestProject(path: string): boolean {
  const p = canonicalPath(path);
  const base = basename(p);
  if (!/^devcrew-[A-Za-z0-9]+$/.test(base)) return false;
  return isOsTempDirectory(dirname(p));
}

export function registryFileAt(home: string) {
  return join(home, 'projects.json');
}

function registryFile() {
  return registryFileAt(homeDir());
}

function loadRegistryRaw(): ProjectEntry[] {
  try {
    const list = JSON.parse(readFileSync(registryFile(), 'utf8')) as ProjectEntry[];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

/** Drops vitest sandboxes from disk when the dashboard is not running under vitest. */
function pruneEphemeralRegistryEntries(list: ProjectEntry[]): ProjectEntry[] {
  if (process.env.VITEST === 'true') return list;
  const kept = list.filter((p) => !isEphemeralTestProject(p.path));
  if (kept.length !== list.length) {
    mkdirSync(homeDir(), { recursive: true });
    atomicWrite(registryFile(), JSON.stringify(kept, null, 2) + '\n');
  }
  return kept;
}

function loadRegistryRawAt(home: string): ProjectEntry[] {
  try {
    const list = JSON.parse(readFileSync(registryFileAt(home), 'utf8')) as ProjectEntry[];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

/** Projects registered in another devcrew home (read-only hub view). */
export function listProjectsAt(home: string): ProjectEntry[] {
  const list = process.env.VITEST === 'true' ? loadRegistryRawAt(home) : loadRegistryRawAt(home).filter((p) => !isEphemeralTestProject(p.path));
  return list
    .filter((p) => existsSync(projectDir(p.path)) || (p.watched && existsSync(p.path)))
    .map((p) => ({ ...p, watched: !existsSync(join(projectDir(p.path), 'roles')) }));
}

export function listProjects(): ProjectEntry[] {
  const pruned = pruneEphemeralRegistryEntries(loadRegistryRaw());
  return pruned
    .filter((p) => existsSync(projectDir(p.path)) || (p.watched && existsSync(p.path)))
    .map((p) => ({ ...p, watched: !existsSync(join(projectDir(p.path), 'roles')) }));
}

export function registerProject(path: string, name?: string): ProjectEntry {
  if (process.env.VITEST !== 'true' && isEphemeralTestProject(path)) {
    throw new Error(`Refusing to register vitest sandbox project: ${canonicalPath(path)}`);
  }
  const known = listProjects();
  // One project, one stored path: a project seen as `C:\p` and as `/mnt/c/p` keeps the first spelling.
  const abs = known.find((p) => samePath(p.path, path))?.path ?? canonicalPath(path);
  const list = known.filter((p) => !samePath(p.path, abs));
  const watched = !existsSync(join(projectDir(abs), 'roles'));
  const entry: ProjectEntry = { id: projectId(abs), path: abs, name: name || basename(abs), addedAt: new Date().toISOString(), ...(watched ? { watched } : {}) };
  list.push(entry);
  mkdirSync(homeDir(), { recursive: true });
  atomicWrite(registryFile(), JSON.stringify(list, null, 2) + '\n');
  return entry;
}

/** Archives a project (hides it from the main view, keeps its data) or brings it back. */
export function setArchived(path: string, archived: boolean): ProjectEntry | null {
  let hit: ProjectEntry | null = null;
  const list = listProjects().map((p) => {
    if (!samePath(p.path, path)) return p;
    const { archived: _a, ...rest } = p;
    hit = archived ? { ...rest, archived: true } : rest;
    return hit;
  });
  if (hit) atomicWrite(registryFile(), JSON.stringify(list, null, 2) + '\n');
  return hit;
}

export function unregisterProject(path: string) {
  atomicWrite(registryFile(), JSON.stringify(listProjects().filter((p) => !samePath(p.path, path)), null, 2) + '\n');
}

/** The path the registry already stores for this project (same place, any spelling), else the path itself. */
export function registeredPath(path: string): string {
  return listProjects().find((p) => samePath(p.path, path))?.path ?? path;
}
/** The devcrew project that contains `dir`: the nearest parent with a .devcrew folder. */
export function findProject(dir: string): string | null {
  let cur = canonicalPath(dir);
  // A path from another OS that has no counterpart here (a Windows path on Linux without /mnt/c).
  if (!isHostForm(cur, hostCtx()) || !isProbeable(cur)) return null;
  for (;;) {
    if (existsSync(join(projectDir(cur), 'roles')) || existsSync(join(projectDir(cur), 'board.json'))) return registeredPath(cur);
    const up = dirname(cur);
    if (up === cur) return null;
    cur = up;
  }
}

/** devcrew projects inside `dir`, up to `depth` levels down (an editor opened on a folder of repos). */
export function projectsBelow(dir: string, depth = 2): string[] {
  const found: string[] = [];
  const walk = (d: string, left: number) => {
    if (left === 0) return;
    let entries;
    try {
      entries = readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (!e.isDirectory() || e.name === 'node_modules' || e.name.startsWith('.')) continue;
      const sub = join(d, e.name);
      if (existsSync(join(projectDir(sub), 'roles'))) found.push(sub);
      else walk(sub, left - 1);
    }
  };
  if (isHostForm(canonicalPath(dir), hostCtx()) && isProbeable(canonicalPath(dir))) walk(canonicalPath(dir), depth);
  return found;
}
