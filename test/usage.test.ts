import { mkdirSync, writeFileSync, appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { Store } from '../src/server/store.js';
import { claudeDesktopLimits, claudeSessionUsage, claudeStatusLine, kiroLimits, Limits } from '../src/server/usage.js';
import { statuslineOff, statuslineOn } from '../src/watch.js';
import { isolateHome, tempDir } from './helpers.js';

const line = (id: string, model: string, input: number, output: number) =>
  JSON.stringify({ type: 'assistant', message: { id, model, usage: { input_tokens: input, output_tokens: output, cache_read_input_tokens: 10, cache_creation_input_tokens: 5 } } }) + '\n';

describe('usage', () => {
  beforeEach(() => {
    isolateHome();
  });

  it('counts Claude Code tokens per model from the transcript and its subagents, once per message', () => {
    const dir = join(process.env.DEVCREW_CLAUDE_HOME!, 'projects', 'p');
    mkdirSync(dir, { recursive: true });
    const t = join(dir, 'abc.jsonl');
    writeFileSync(t, line('m1', 'claude-opus-5-5', 1, 2) + line('m1', 'claude-opus-5-5', 1, 2) + line('m2', 'claude-opus-5-5', 3, 4));
    mkdirSync(join(dir, 'abc', 'subagents'), { recursive: true });
    writeFileSync(join(dir, 'abc', 'subagents', 'agent-1.jsonl'), line('s1', 'claude-haiku-5-5', 100, 50));
    let u = claudeSessionUsage(t);
    expect(u['claude-opus-5-5']).toEqual({ input: 4, output: 6, cacheRead: 20, cacheWrite: 10, turns: 2 });
    expect(u['claude-haiku-5-5'].turns).toBe(1);
    // New lines are read from where it stopped.
    appendFileSync(t, line('m3', 'claude-opus-5-5', 1, 1));
    u = claudeSessionUsage(t);
    expect(u['claude-opus-5-5'].turns).toBe(3);
  });

  it('reads Claude Code plan limits from the status line', () => {
    const changed = claudeStatusLine({ model: { display_name: 'Opus 5.5' }, rate_limits: { five_hour: { used_percentage: 42, resets_at: 1800000000 }, seven_day: { used_percentage: 7 } } });
    expect(changed).toBe(true);
    const c = new Limits().get().claude;
    expect(c.model).toBe('Opus 5.5');
    expect(c.meters.map((m) => [m.label, m.percent])).toEqual([
      ['5-hour window', 42],
      ['Week', 7],
    ]);
  });

  it('reads Kiro credits from its settings database without touching the original', async () => {
    const dir = join(process.env.DEVCREW_EDITORS_DIR!, 'Kiro', 'User', 'globalStorage');
    mkdirSync(dir, { recursive: true });
    const { DatabaseSync } = await import('node:sqlite' as string);
    const db = new DatabaseSync(join(dir, 'state.vscdb'));
    db.exec('CREATE TABLE ItemTable (key TEXT UNIQUE ON CONFLICT REPLACE, value BLOB)');
    const value = {
      lastSelectedModelId: 'claude-sonnet-5.5',
      'kiro.resourceNotifications.usageState': {
        usageBreakdowns: [{ currentUsage: 7912.6, usageLimit: 10000, percentageUsed: 79.126, displayNamePlural: 'Credits', resetDate: '2027-01-01T00:00:00.000Z' }],
        timestamp: 1,
      },
    };
    db.prepare('INSERT INTO ItemTable VALUES (?, ?)').run('kiro.kiroAgent', JSON.stringify(value));
    db.close();
    const before = readFileSync(join(dir, 'state.vscdb'));
    const k = await kiroLimits();
    expect(k.model).toBe('claude-sonnet-5.5');
    expect(k.meters[0]).toMatchObject({ label: 'Credits', percent: 79.126, used: 7912.6, limit: 10000 });
    expect(readFileSync(join(dir, 'state.vscdb')).equals(before)).toBe(true);
  });

  it('reads the 5-hour and weekly usage the Claude desktop app saved', () => {
    expect(claudeDesktopLimits()).toBeNull();
    const dir = join(process.env.DEVCREW_EDITORS_DIR!, 'Claude');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'plan-usage-history.json'), JSON.stringify({ version: 2, samples: [{ t: 1, u: { fh: 100, sd: 20 } }, { t: 2, u: { fh: 3, sd: 84 } }] }));
    const c = claudeDesktopLimits()!;
    expect(c.updatedAt).toBe(2);
    expect(c.source).toBe('app');
    expect(c.meters.map((m) => [m.label, m.percent])).toEqual([
      ['5-hour window', 3],
      ['Week', 84],
    ]);
  });

  it('says why when Kiro is not there', async () => {
    const k = await kiroLimits();
    expect(k.meters).toEqual([]);
    expect(k.note).toMatch(/not installed/);
  });

  it('keeps models and tokens per session', () => {
    const store = new Store(tempDir('store-'));
    const dir = tempDir('proj-');
    store.ingest({ tool: 'cursor', data: { conversation_id: 'c1', hook_event_name: 'beforeSubmitPrompt', prompt: 'hi', model: 'grok-4.6', workspace_roots: [dir] } });
    store.ingest({ tool: 'cursor', data: { conversation_id: 'c1', hook_event_name: 'afterAgentResponse', text: 'ok', model: 'grok-4.6', input_tokens: 100, output_tokens: 20, workspace_roots: [dir] } });
    const c = store.sessions.get('cursor:c1')!;
    expect(c.model).toBe('grok-4.6');
    expect(c.models['grok-4.6']).toMatchObject({ input: 100, output: 20, turns: 1 });

    const cdir = join(process.env.DEVCREW_CLAUDE_HOME!, 'projects', 'p');
    mkdirSync(cdir, { recursive: true });
    const t = join(cdir, 's1.jsonl');
    writeFileSync(t, line('m1', 'claude-opus-5-5', 5, 5));
    store.ingest({ tool: 'claude', data: { session_id: 's1', hook_event_name: 'SessionStart', model: 'claude-opus-5-5', cwd: dir } });
    store.ingest({ tool: 'claude', data: { session_id: 's1', hook_event_name: 'Stop', transcript_path: t, cwd: dir } });
    const s = store.sessions.get('claude:s1')!;
    expect(s.model).toBe('claude-opus-5-5');
    expect(s.models['claude-opus-5-5'].turns).toBe(1);
    expect(store.events.filter((e) => e.kind === 'usage')).toHaveLength(1);
    // Nothing new in the transcript: no new usage event.
    store.ingest({ tool: 'claude', data: { session_id: 's1', hook_event_name: 'Stop', transcript_path: t, cwd: dir } });
    expect(store.events.filter((e) => e.kind === 'usage')).toHaveLength(1);
  });
  it('follows the latest Claude Code model after a /model switch', () => {
    const store = new Store(tempDir('store-'));
    const dir = tempDir('proj-');
    const cdir = join(process.env.DEVCREW_CLAUDE_HOME!, 'projects', 'p');
    mkdirSync(cdir, { recursive: true });
    const t = join(cdir, 's2.jsonl');
    const stop = () => store.ingest({ tool: 'claude', data: { session_id: 's2', hook_event_name: 'Stop', transcript_path: t, cwd: dir } });
    const usage = () => store.events.filter((e) => e.kind === 'usage').length;
    writeFileSync(t, line('m1', 'claude-opus-5-5', 5, 5) + line('m2', 'claude-opus-5-5', 5, 5));
    stop();
    expect(store.sessions.get('claude:s2')!.model).toBe('claude-opus-5-5');
    // Sonnet has fewer turns but is the one in use now.
    appendFileSync(t, line('m3', 'claude-sonnet-5-5', 1, 1));
    stop();
    expect(store.sessions.get('claude:s2')!.model).toBe('claude-sonnet-5-5');
    expect(store.sessions.get('claude:s2')!.models['claude-opus-5-5'].turns).toBe(2);
    expect(usage()).toBe(2);
    // A hook event says another model; the transcript's tokens are the same, but its model wins back.
    store.ingest({ tool: 'claude', data: { session_id: 's2', hook_event_name: 'SessionStart', model: 'claude-opus-5-5', cwd: dir } });
    expect(store.sessions.get('claude:s2')!.model).toBe('claude-opus-5-5');
    stop();
    expect(usage()).toBe(3);
    expect(store.sessions.get('claude:s2')!.model).toBe('claude-sonnet-5-5');
  });

  it('runs the status line through devcrew and gives the previous one back', () => {
    const claude = process.env.DEVCREW_CLAUDE_HOME!;
    mkdirSync(claude, { recursive: true });
    const settings = join(claude, 'settings.json');
    writeFileSync(settings, JSON.stringify({ model: 'opus', statusLine: { type: 'command', command: 'my-line.sh' } }));
    statuslineOn();
    statuslineOn();
    const on = JSON.parse(readFileSync(settings, 'utf8'));
    expect(on.model).toBe('opus');
    expect(on.statusLine.command).toMatch(/hook\.mjs" statusline$/);
    const saved = JSON.parse(readFileSync(join(process.env.DEVCREW_HOME!, 'statusline.json'), 'utf8'));
    expect(saved.previous.command).toBe('my-line.sh');
    statuslineOff();
    expect(JSON.parse(readFileSync(settings, 'utf8')).statusLine).toEqual({ type: 'command', command: 'my-line.sh' });
  });
});
