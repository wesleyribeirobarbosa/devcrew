import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { ARCHIVE_AFTER_DAYS, NOTE_MAX, addCardTokens, archiveFile, boardFile, commentCard, createCard, getCard, mutateBoard, noteCardStage, readArchive, readBoard, updateCard } from '../src/board.js';
import { init } from '../src/init.js';
import { createMcpServer, mcpToolStats } from '../src/mcp.js';
import { isolateHome, tempDir } from './helpers.js';

const mcp = { command: 'devcrew', args: ['mcp'] };
let p: string;
beforeEach(() => {
  isolateHome();
  p = tempDir();
  init(p, { mcp });
});
const tools = (project: string) => (createMcpServer(project) as any)._registeredTools as Record<string, any>;
const call = async (name: string, args: any = {}) => (await tools(p)[name].handler(args, {})).content[0].text as string;
const old = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

describe('board_get', () => {
  it('returns a brief card with the last 5 comments by default and everything with full', async () => {
    const c = createCard(p, { title: 'T', description: 'D', acceptance: ['a'], status: 'doing' });
    for (let i = 1; i <= 8; i++) commentCard(p, c.id, 'dev', `c${i}`);
    const brief = JSON.parse(await call('board_get', { id: c.id }));
    expect(Object.keys(brief).sort()).toEqual(['acceptance', 'assignee', 'comments', 'description', 'id', 'omittedComments', 'status', 'title']);
    expect(brief.comments.map((m: any) => m.text)).toEqual(['c4', 'c5', 'c6', 'c7', 'c8']);
    expect(brief.omittedComments).toMatch(/^3 older comments omitted/);
    const full = JSON.parse(await call('board_get', { id: c.id, full: true }));
    expect(full.comments).toHaveLength(8);
    expect(full).toHaveProperty('history');
    expect(full).toHaveProperty('stages');
    expect(full).toHaveProperty('tokens');
    expect(full).toHaveProperty('session');
  });
  it('has no omitted note when everything fits', async () => {
    const c = createCard(p, { title: 'T' });
    commentCard(p, c.id, 'dev', 'x');
    expect(JSON.parse(await call('board_get', { id: c.id }))).not.toHaveProperty('omittedComments');
  });
});

describe('board_list', () => {
  it('hides done and cancelled by default and says how many', async () => {
    createCard(p, { title: 'open', status: 'doing' });
    createCard(p, { title: 'finished', status: 'done' });
    createCard(p, { title: 'dropped', status: 'cancelled' });
    const out = JSON.parse(await call('board_list'));
    expect(out.cards.map((c: any) => c.title)).toEqual(['open']);
    expect(out.note).toContain('2 done/cancelled hidden');
    const all = JSON.parse(await call('board_list', { all: true }));
    expect(all.cards).toHaveLength(3);
    expect(all.note).toBeUndefined();
    expect(JSON.parse(await call('board_list', { status: 'done' })).cards.map((c: any) => c.title)).toEqual(['finished']);
  });
  it('filters by a list of statuses and by assignee', async () => {
    createCard(p, { title: 'a', status: 'doing' });
    createCard(p, { title: 'b', status: 'qa' });
    createCard(p, { title: 'c', status: 'todo' });
    const two = JSON.parse(await call('board_list', { status: ['doing', 'qa'] }));
    expect(two.cards.map((c: any) => c.title).sort()).toEqual(['a', 'b']);
    expect(JSON.parse(await call('board_list', { assignee: 'qa' })).cards.map((c: any) => c.title)).toEqual(['b']);
  });
  it('applies the limit, newest update first, and reports the rest', async () => {
    for (let i = 0; i < 4; i++) createCard(p, { title: `c${i}`, status: 'todo' });
    const out = JSON.parse(await call('board_list', { limit: 2 }));
    expect(out.cards).toHaveLength(2);
    expect(out.note).toContain('2 more not shown');
  });
  it('says so when nothing matches', async () => {
    expect(await call('board_list')).toBe('The board has no cards.');
  });
});

describe('board_create', () => {
  it('returns only a summary of the new card', async () => {
    const out = JSON.parse(await call('board_create', { title: 'T', description: 'long '.repeat(200), acceptance: ['a'] }));
    expect(Object.keys(out).sort()).toEqual(['assignee', 'comments', 'id', 'status', 'title', 'updatedAt']);
  });
});

describe('team_roles', () => {
  it('is compact by default and full on request', async () => {
    const compact = JSON.parse(await call('team_roles'));
    expect(Object.keys(compact[0]).sort()).toEqual(['editsCode', 'id', 'modelLevel']);
    expect(compact.find((r: any) => r.id === 'dev').editsCode).toBe(true);
    expect(compact.find((r: any) => r.id === 'qa').editsCode).toBe(false);
    const full = JSON.parse(await call('team_roles', { full: true }));
    expect(full[0]).toHaveProperty('description');
    expect(full[0]).toHaveProperty('title');
  });
});

describe('board size', () => {
  it('does not keep zero-token models in the history and truncates long notes', () => {
    const c = createCard(p, { title: 'T', status: 'doing' });
    noteCardStage(p, c.id, { role: 'dev', model: 'm1', editor: 'claude' });
    addCardTokens(p, c.id, { m2: { input: 5, turns: 1 } });
    updateCard(p, c.id, { status: 'qa' }, 'dev', 'x'.repeat(1000));
    const card = readBoard(p).cards[0];
    expect(card.history[0].work?.models ?? {}).toEqual({ m2: expect.objectContaining({ input: 5 }) });
    expect(card.stages.doing?.models).toHaveProperty('m1');
    expect(card.history[1].note!.length).toBe(NOTE_MAX);
  });
  it('archives old done/cancelled cards on write and still finds them', () => {
    const a = createCard(p, { title: 'old done', status: 'done' });
    const b = createCard(p, { title: 'old cancelled', status: 'cancelled' });
    const keep = createCard(p, { title: 'old but open', status: 'doing' });
    const recent = createCard(p, { title: 'recent done', status: 'done' });
    const file = boardFile(p);
    const raw = JSON.parse(readFileSync(file, 'utf8'));
    for (const c of raw.cards) if ([a.id, b.id, keep.id].includes(c.id)) c.updatedAt = old(ARCHIVE_AFTER_DAYS + 1);
    writeFileSync(file, JSON.stringify(raw));
    expect(existsSync(archiveFile(p))).toBe(false);
    commentCard(p, recent.id, 'dev', 'touch');
    expect(readBoard(p).cards.map((c) => c.id).sort()).toEqual([keep.id, recent.id].sort());
    expect(readArchive(p).map((c) => c.id).sort()).toEqual([a.id, b.id].sort());
    expect(getCard(p, a.id).title).toBe('old done');
    expect(JSON.parse(readFileSync(boardFile(p), 'utf8')).next).toBe(5);
    // ids never repeat and a second pass keeps the archive
    expect(createCard(p, { title: 'new' }).id).toBe('C-005');
    expect(readArchive(p)).toHaveLength(2);
  });
  it('board_get finds an archived card', async () => {
    const a = createCard(p, { title: 'gone', status: 'done' });
    mutateBoard(p, (b) => {
      b.cards.find((c) => c.id === a.id)!.updatedAt = old(40);
    });
    expect(readBoard(p).cards).toHaveLength(0);
    expect(JSON.parse(await call('board_get', { id: a.id })).title).toBe('gone');
  });
});

describe('mcp byte stats', () => {
  it('adds up the bytes each tool returned', async () => {
    const before = mcpToolStats().team_roles?.calls ?? 0;
    const out = await call('team_roles');
    const s = mcpToolStats().team_roles;
    expect(s.calls).toBe(before + 1);
    expect(s.bytes).toBeGreaterThanOrEqual(Buffer.byteLength(out));
    expect(s.tokens).toBe(Math.ceil(s.bytes / 4));
  });
});

describe('size measurement', () => {
  it('sync reports bytes and estimated tokens, and warns about the same text twice', async () => {
    const { sync } = await import('../src/init.js');
    const { estimateTokens, formatSizes, measureTeam } = await import('../src/measure.js');
    const { loadRoles } = await import('../src/roles.js');
    const changes = sync(p, { mcp });
    const s = changes.sizes!;
    expect(s.team.bytes).toBe(Buffer.byteLength(readFileSync(`${p}/.devcrew/TEAM.md`, 'utf8')));
    expect(s.team.tokens).toBe(estimateTokens(s.team.bytes));
    expect(s.rules.map((r) => r.name)).toEqual(expect.arrayContaining(['.cursor/rules/devcrew.mdc', '.kiro/steering/devcrew.md', 'AGENTS.md (devcrew block)']));
    expect(s.roles.map((r) => r.name)).toContain('dev');
    expect(s.warnings).toHaveLength(2);
    const lines = formatSizes(s).join('\n');
    expect(lines).toContain('TEAM.md');
    expect(lines).toContain('~');
    const only = measureTeam(loadRoles(p), 'team text', ['cursor', 'kiro']);
    expect(only.warnings).toEqual([]);
    expect(measureTeam(loadRoles(p), 'team text', ['claude']).rules).toHaveLength(1);
  });
});

describe('templates: hand-back and fixed context', () => {
  const read = (f: string) => readFileSync(new URL(`../templates/${f}`, import.meta.url), 'utf8');
  it('keeps TEAM.md small', () => {
    expect(Buffer.byteLength(read('TEAM.md'))).toBeLessThanOrEqual(4600);
  });
  it('review roles ask for a machine-readable VERDICT and the review roles keep a ledger', () => {
    for (const r of ['security', 'qa', 'tech-lead']) expect(read(`roles/${r}.md`)).toContain('VERDICT: pass');
    for (const r of ['security', 'qa']) expect(read(`roles/${r}.md`)).toContain('Findings ledger');
    expect(read('roles/tech-lead.md')).toContain('OWNER DECISIONS');
  });
});
