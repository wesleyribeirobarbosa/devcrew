import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { atomicWrite } from './files.js';
import { homeDir, projectDir } from './paths.js';

export interface ProjectEntry {
  id: string;
  path: string;
  name: string;
  addedAt: string;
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
    return Array.isArray(list) ? list.filter((p) => existsSync(projectDir(p.path))) : [];
  } catch {
    return [];
  }
}

export function registerProject(path: string, name?: string): ProjectEntry {
  const abs = resolve(path);
  const list = listProjects().filter((p) => p.path !== abs);
  const entry: ProjectEntry = { id: projectId(abs), path: abs, name: name || basename(abs), addedAt: new Date().toISOString() };
  list.push(entry);
  mkdirSync(homeDir(), { recursive: true });
  atomicWrite(registryFile(), JSON.stringify(list, null, 2) + '\n');
  return entry;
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
