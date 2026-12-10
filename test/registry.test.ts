import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isEphemeralTestProject, listProjects, registerProject } from '../src/registry.js';
import { homeDir } from '../src/paths.js';
import { isolateHome, tempDir } from './helpers.js';

describe('registry', () => {
  beforeEach(() => {
    isolateHome();
  });

  it('detects vitest mkdtemp sandboxes under OS temp dirs', () => {
    expect(isEphemeralTestProject('/tmp/devcrew-wgYU5b')).toBe(true);
    expect(isEphemeralTestProject('/var/folders/ab/efghijklmn/T/devcrew-wgYU5b')).toBe(true);
    expect(isEphemeralTestProject('/home/w/devcrew')).toBe(false);
    expect(isEphemeralTestProject(join(tempDir('devcrew-real-'), 'app'))).toBe(false);
  });
});

describe('registry prune outside vitest', () => {
  let savedVitest: string | undefined;
  let realProject: string;

  beforeEach(() => {
    savedVitest = process.env.VITEST;
    delete process.env.VITEST;
    isolateHome();
    realProject = join(tempDir('devcrew-real-'), 'app');
    const file = join(homeDir(), 'projects.json');
    mkdirSync(homeDir(), { recursive: true });
    writeFileSync(
      file,
      JSON.stringify(
        [
          { id: 'a', path: '/tmp/devcrew-aaaaaa', name: 'devcrew-aaaaaa', addedAt: '2026-01-01T00:00:00.000Z' },
          { id: 'b', path: realProject, name: 'real', addedAt: '2026-01-01T00:00:00.000Z' },
        ],
        null,
        2,
      ) + '\n',
    );
    mkdirSync('/tmp/devcrew-aaaaaa/.devcrew/roles', { recursive: true });
    mkdirSync(join(realProject, '.devcrew', 'roles'), { recursive: true });
  });

  afterEach(() => {
    if (savedVitest !== undefined) process.env.VITEST = savedVitest;
    else delete process.env.VITEST;
    try {
      rmSync('/tmp/devcrew-aaaaaa', { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  });

  it('drops sandboxes from disk on listProjects', () => {
    const paths = listProjects().map((p) => p.path);
    expect(paths).toEqual([realProject]);
    const raw = JSON.parse(readFileSync(join(homeDir(), 'projects.json'), 'utf8')) as { path: string }[];
    expect(raw.map((p) => p.path)).toEqual([realProject]);
  });

  it('refuses registerProject on a sandbox when not in vitest', () => {
    const p = tempDir();
    expect(() => registerProject(p)).toThrow(/vitest sandbox/);
    expect(existsSync(join(homeDir(), 'projects.json'))).toBe(true);
  });
});