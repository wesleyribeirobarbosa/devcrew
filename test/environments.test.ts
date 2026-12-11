import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { listEnvironments, peerAvailable, peerHome, resetWindowsHomeCache } from '../src/environments.js';
import { snapshotEnvironment } from '../src/environmentSnapshot.js';
import { type PathCtx } from '../src/pathmap.js';
import { isolateHome, tempDir } from './helpers.js';

function wslCtx(mountRoot: string): PathCtx {
  return { platform: 'linux', wsl: true, distro: 'Ubuntu', mountRoot, exists: (p) => existsSync(p) };
}

describe('environments', () => {
  it('lists only primary when no peer home exists', () => {
    const home = isolateHome();
    const mnt = tempDir('devcrew-empty-mnt-');
    resetWindowsHomeCache();
    const ctx: PathCtx = { ...wslCtx(mnt), runCmd: () => 'C:\\Users\\nobody-here' };
    const envs = listEnvironments(ctx);
    expect(envs).toHaveLength(1);
    expect(envs[0].id).toBe('primary');
    expect(envs[0].writable).toBe(true);
    expect(envs[0].home).toBe(home);
  });

  it('includes peer when a mirrored .devcrew home is reachable', () => {
    const mnt = tempDir('devcrew-mnt-');
    const winHome = join(mnt, 'c', 'Users', 'me');
    mkdirSync(join(winHome, '.devcrew'), { recursive: true });
    writeFileSync(join(winHome, '.devcrew', 'projects.json'), '[]');
    process.env.DEVCREW_WSL_MOUNT = mnt;
    resetWindowsHomeCache();
    try {
      const base = wslCtx(mnt);
      const ctx: PathCtx = { ...base, runCmd: () => 'C:\\Users\\me' };
      const peer = peerHome(ctx);
      expect(peer).toBe(join(winHome, '.devcrew'));
      expect(peerAvailable(peer)).toBe(true);
      const envs = listEnvironments(ctx);
      expect(envs.map((e) => e.id)).toEqual(['primary', 'peer']);
      expect(envs.find((e) => e.id === 'peer')?.writable).toBe(false);
    } finally {
      delete process.env.DEVCREW_WSL_MOUNT;
    }
  });

  it('snapshots peer home read-only payload', () => {
    const peerRoot = tempDir('devcrew-peer-snap-');
    mkdirSync(join(peerRoot, 'panels'), { recursive: true });
    writeFileSync(join(peerRoot, 'projects.json'), '[]');
    writeFileSync(join(peerRoot, 'panels.json'), '{"panels":[]}');
    const env = { id: 'peer' as const, kind: 'windows' as const, label: 'Windows', home: peerRoot, writable: false, available: true };
    const snap = snapshotEnvironment(env, []);
    expect(snap.id).toBe('peer');
    expect(snap.writable).toBe(false);
    expect(snap.projects).toEqual([]);
    expect(snap.panels).toEqual([]);
  });
});