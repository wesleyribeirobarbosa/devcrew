import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { atomicWrite } from './files.js';
import { homeDir, projectDir } from './paths.js';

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
  return createHash('sha1').update(resolve(path)).digest('hex').slice(0, 10);
}

function registryFile() {
  return join(homeDir(), 'projects.json');
}

export function listProjects(): ProjectEntry[] {
  try {
    const list = JSON.parse(readFileSync(registryFile(), 'utf8')) as ProjectEntry[];
    if (!Array.isArray(list)) return [];
    return list
      .filter((p) => existsSync(projectDir(p.path)) || (p.watched && existsSync(p.path)))
      .map((p) => ({ ...p, watched: !existsSync(join(projectDir(p.path), 'roles')) }));
  } catch {
    return [];
  }
}

export function registerProject(path: string, name?: string): ProjectEntry {
  const abs = resolve(path);
  const list = listProjects().filter((p) => p.path !== abs);
  const watched = !existsSync(join(projectDir(abs), 'roles'));
  const entry: ProjectEntry = { id: projectId(abs), path: abs, name: name || basename(abs), addedAt: new Date().toISOString(), ...(watched ? { watched } : {}) };
  list.push(entry);
  mkdirSync(homeDir(), { recursive: true });
  atomicWrite(registryFile(), JSON.stringify(list, null, 2) + '\n');
  return entry;
}

/** Archives a project (hides it from the main view, keeps its data) or brings it back. */
export function setArchived(path: string, archived: boolean): ProjectEntry | null {
  const abs = resolve(path);
  let hit: ProjectEntry | null = null;
  const list = listProjects().map((p) => {
    if (p.path !== abs) return p;
    const { archived: _a, ...rest } = p;
    hit = archived ? { ...rest, archived: true } : rest;
    return hit;
  });
  if (hit) atomicWrite(registryFile(), JSON.stringify(list, null, 2) + '\n');
  return hit;
}

export function unregisterProject(path: string) {
  const abs = resolve(path);
  atomicWrite(registryFile(), JSON.stringify(listProjects().filter((p) => p.path !== abs), null, 2) + '\n');
}

/** The devcrew project that contains `dir`: the nearest parent with a .devcrew folder. */
export function findProject(dir: string): string | null {
  let cur = resolve(dir);
  for (;;) {
    if (existsSync(join(projectDir(cur), 'roles')) || existsSync(join(projectDir(cur), 'board.json'))) return cur;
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
  walk(resolve(dir), depth);
  return found;
}
