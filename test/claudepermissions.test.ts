import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { init, sync } from '../src/init.js';
import { removeProject } from '../src/uninstall.js';
import { isolateHome, tempDir, writeJson } from './helpers.js';

const mcp = { command: 'devcrew', args: ['mcp'] };
const settingsOf = (p: string) => join(p, '.claude', 'settings.json');
const json = (f: string) => JSON.parse(readFileSync(f, 'utf8'));

describe('Claude Code: board tools pre-approved for background subagents', () => {
  beforeEach(() => {
    isolateHome();
  });

  it('creates permissions.allow with mcp__devcrew and says so', () => {
    const p = tempDir();
    const changes = init(p, { mcp });
    expect(json(settingsOf(p)).permissions).toEqual({ allow: ['mcp__devcrew'] });
    expect(changes.info.join('\n')).toMatch(/pre-approved/);
  });

  it('merges without touching what the user already has', () => {
    const p = tempDir();
    mkdirSync(join(p, '.claude'));
    writeJson(settingsOf(p), { permissions: { allow: ['Bash(npm test)'], deny: ['Read(.env)'], defaultMode: 'acceptEdits' }, model: 'opus' });
    init(p, { mcp });
    const s = json(settingsOf(p));
    expect(s.permissions).toEqual({ allow: ['Bash(npm test)', 'mcp__devcrew'], deny: ['Read(.env)'], defaultMode: 'acceptEdits' });
    expect(s.model).toBe('opus');
  });

  it('is idempotent: no duplicate, no rewrite, no notice', () => {
    const p = tempDir();
    init(p, { mcp });
    const before = readFileSync(settingsOf(p), 'utf8');
    const changes = sync(p, { mcp });
    expect(readFileSync(settingsOf(p), 'utf8')).toBe(before);
    expect(json(settingsOf(p)).permissions.allow).toEqual(['mcp__devcrew']);
    expect(changes.list.find((c) => c.file.endsWith('settings.json'))?.result).toBe('unchanged');
    expect(changes.info).toEqual([]);
  });

  it.each(['deny', 'ask'])('respects mcp__devcrew in %s: not added to allow, one-line warning', (key) => {
    const p = tempDir();
    mkdirSync(join(p, '.claude'));
    writeJson(settingsOf(p), { permissions: { [key]: ['mcp__devcrew'] } });
    const changes = init(p, { mcp });
    expect(json(settingsOf(p)).permissions).toEqual({ [key]: ['mcp__devcrew'] });
    expect(changes.info.join('\n')).toMatch(/not pre-approved/);
  });

  it('uninstall removes only that entry, and permissions when it ends up empty', () => {
    const a = tempDir();
    init(a, { mcp });
    removeProject(a);
    expect(() => readFileSync(settingsOf(a))).toThrow(); // file was only ours

    const b = tempDir();
    mkdirSync(join(b, '.claude'));
    writeJson(settingsOf(b), { permissions: { allow: ['Bash(npm test)'], deny: ['Read(.env)'] }, model: 'opus' });
    init(b, { mcp });
    removeProject(b);
    expect(json(settingsOf(b))).toEqual({ permissions: { allow: ['Bash(npm test)'], deny: ['Read(.env)'] }, model: 'opus' });

    const c = tempDir();
    mkdirSync(join(c, '.claude'));
    writeJson(settingsOf(c), { model: 'opus' });
    init(c, { mcp });
    removeProject(c);
    expect(json(settingsOf(c))).toEqual({ model: 'opus' });
  });
});
