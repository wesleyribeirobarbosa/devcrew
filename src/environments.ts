import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { homeDir } from './paths.js';
import { type PathCtx, hostCtx } from './pathmap.js';
import { currentWindowsHome } from './spool.js';

export type EnvironmentKind = 'wsl' | 'windows' | 'linux' | 'darwin';

export interface DevcrewEnvironment {
  /** `primary` runs this server; `peer` is the other OS home when reachable. */
  id: 'primary' | 'peer';
  kind: EnvironmentKind;
  label: string;
  home: string;
  /** Dashboard writes (panels, inbox, archive) only touch the primary home. */
  writable: boolean;
  available: boolean;
}

function kindOf(ctx: PathCtx): EnvironmentKind {
  if (ctx.wsl) return 'wsl';
  if (ctx.platform === 'win32') return 'windows';
  if (ctx.platform === 'darwin') return 'darwin';
  return 'linux';
}

function labelFor(kind: EnvironmentKind, ctx: PathCtx): string {
  if (kind === 'wsl') return ctx.distro ? `WSL (${ctx.distro})` : 'WSL';
  if (kind === 'windows') return 'Windows';
  if (kind === 'darwin') return 'macOS';
  return 'Linux';
}

/** Windows server: best-effort path to `~/.devcrew` inside the default WSL distro. */
export function discoverWslPeerHome(ctx: PathCtx = hostCtx()): string | null {
  if (ctx.platform !== 'win32') return null;
  const fromEnv = process.env.DEVCREW_WSL_HOME?.trim();
  if (fromEnv && existsSync(fromEnv)) return fromEnv.replace(/\/+$/, '');
  try {
    const r = spawnSync('wsl.exe', ['-e', 'bash', '-lc', 'printf %s "$HOME/.devcrew"'], {
      encoding: 'utf8',
      timeout: 8000,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const line = r.stdout
      ?.split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.startsWith('/'))
      .pop();
    if (line && existsSync(line)) return line.replace(/\/+$/, '');
  } catch {}
  const distro = process.env.WSL_DISTRO_NAME || process.env.DEVCREW_WSL_DISTRO;
  if (distro) {
    const guess = `\\\\wsl.localhost\\${distro}\\home\\${process.env.USERNAME ?? process.env.USER ?? ''}\\.devcrew`.replace(/\\+$/, '');
    if (existsSync(guess)) return guess;
  }
  return null;
}

export function peerHome(ctx: PathCtx = hostCtx()): string | null {
  if (ctx.wsl) {
    const win = currentWindowsHome(ctx);
    return win ? join(win, '.devcrew') : null;
  }
  return discoverWslPeerHome(ctx);
}

export function peerAvailable(home: string | null): boolean {
  if (!home) return false;
  try {
    return existsSync(home) && existsSync(join(home, 'projects.json'));
  } catch {
    return false;
  }
}

export function primaryEnvironment(ctx: PathCtx = hostCtx()): DevcrewEnvironment {
  const kind = kindOf(ctx);
  const home = homeDir();
  return { id: 'primary', kind, label: labelFor(kind, ctx), home, writable: true, available: true };
}

export function listEnvironments(ctx: PathCtx = hostCtx()): DevcrewEnvironment[] {
  const primary = primaryEnvironment(ctx);
  const peerPath = peerHome(ctx);
  const peerKind: EnvironmentKind = primary.kind === 'wsl' ? 'windows' : primary.kind === 'windows' ? 'wsl' : primary.kind;
  const peer: DevcrewEnvironment = {
    id: 'peer',
    kind: peerKind,
    label: labelFor(peerKind, ctx),
    home: peerPath ?? '',
    writable: false,
    available: peerAvailable(peerPath),
  };
  return peer.available ? [primary, peer] : [primary];
}

/** Resets cached Windows home between tests. */
export { resetWindowsHomeCache } from './spool.js';