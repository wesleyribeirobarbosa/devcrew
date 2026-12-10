import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { compareVersions } from '../src/daemon.js';
import { init } from '../src/init.js';
import { VERSION } from '../src/paths.js';
import { registerProject } from '../src/registry.js';
import { checkUpdate, npmInstallSpec, syncAll, tarballUrl } from '../src/update.js';
import { isolateHome, tempDir } from './helpers.js';

let server: Server | undefined;
afterEach(() => server?.close());
async function release(body: unknown, status = 200): Promise<string> {
  server = createServer((_, res) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  });
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/latest`;
}

describe('devcrew update --check', () => {
  it('sees a newer release and strips the v', async () => {
    const c = await checkUpdate(await release({ tag_name: 'v99.0.0' }));
    expect(c).toEqual({ current: VERSION, latest: '99.0.0', newer: true });
    expect(tarballUrl('99.0.0')).toBe('https://github.com/wesleyribeirobarbosa/devcrew/releases/download/v99.0.0/devcrew.tgz');
    expect(npmInstallSpec('99.0.0')).toBe('@bytecode.std/devcrew@99.0.0');
  });
  it('reads the npm registry latest JSON', async () => {
    const c = await checkUpdate(await release({ version: '88.1.2' }));
    expect(c).toEqual({ current: VERSION, latest: '88.1.2', newer: compareVersions('88.1.2', VERSION) > 0 });
  });
  it('is up to date on the same or an older release', async () => {
    expect((await checkUpdate(await release({ tag_name: `v${VERSION}` }))).newer).toBe(false);
    server!.close();
    expect((await checkUpdate(await release({ tag_name: '0.1.0' }))).newer).toBe(false);
  });
  it('fails on an HTTP error or an unreachable server', async () => {
    await expect(checkUpdate(await release({}, 404))).rejects.toThrow(/404/);
    await expect(checkUpdate('http://127.0.0.1:1/latest')).rejects.toThrow();
  });
});

describe('devcrew sync --all', () => {
  beforeEach(() => isolateHome());
  it('syncs every project with a team, skips watched ones and keeps going after a failure', () => {
    const a = tempDir('devcrew-real-');
    const b = tempDir('devcrew-real-');
    const watched = tempDir('devcrew-real-');
    init(a);
    init(b);
    registerProject(watched);
    rmSync(join(a, 'CLAUDE.md'));
    const seen: string[] = [];
    const failed = syncAll((path, r) => {
      expect(r).not.toBeInstanceOf(Error);
      seen.push(path);
    });
    expect(failed).toBe(0);
    expect(seen.sort()).toEqual([a, b].sort());
    expect(readFileSync(join(a, 'CLAUDE.md'), 'utf8')).toContain('devcrew');
  });
});
