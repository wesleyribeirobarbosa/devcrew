import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { watchOff, watchOn, watching } from '../src/watch.js';
import { isolateHome } from './helpers.js';

const json = (p: string) => JSON.parse(readFileSync(p, 'utf8'));

describe('devcrew watch', () => {
  beforeEach(() => {
    isolateHome();
  });

  it('adds user-level hooks for Claude Code and Cursor, keeping the user’s own', () => {
    const claude = process.env.DEVCREW_CLAUDE_HOME!;
    mkdirSync(claude, { recursive: true });
    writeFileSync(join(claude, 'settings.json'), JSON.stringify({ model: 'opus', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'say done' }] }] } }));
    watchOn();
    watchOn();
    expect(watching()).toBe(true);
    const settings = json(join(claude, 'settings.json'));
    expect(settings.model).toBe('opus');
    const stop = settings.hooks.Stop.flatMap((g: any) => g.hooks.map((h: any) => h.command));
    expect(stop[0]).toBe('say done');
    expect(stop.filter((c: string) => c.includes('hook.mjs') && c.endsWith('claude --global'))).toHaveLength(1);
    expect(existsSync(join(process.env.DEVCREW_CURSOR_HOME!, 'hooks.json'))).toBe(true);

    watchOff();
    expect(watching()).toBe(false);
    expect(json(join(claude, 'settings.json')).hooks.Stop.flatMap((g: any) => g.hooks.map((h: any) => h.command))).toEqual(['say done']);
  });
});
