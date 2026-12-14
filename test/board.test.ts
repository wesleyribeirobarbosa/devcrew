import { describe, expect, it } from 'vitest';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { BoardError, addCardTokens, boardFile, commentCard, createCard, deleteCard, getCard, noteCardStage, readBoard, stageHas, updateCard } from '../src/board.js';
import { tempDir } from './helpers.js';

describe('board', () => {
  it('creates cards with sequential ids and defaults', () => {
    const p = tempDir();
    const a = createCard(p, { title: '  First  ', acceptance: ['works', ' '] });
    const b = createCard(p, { title: 'Second', status: 'todo', assignee: 'dev' });
    expect(a).toMatchObject({ id: 'C-001', title: 'First', status: 'backlog', acceptance: ['works'], assignee: 'po' });
    expect(b).toMatchObject({ id: 'C-002', status: 'todo', assignee: 'dev' });
    expect(readBoard(p).cards).toHaveLength(2);
  });

  it('updates, comments and deletes, matching ids case-insensitively', () => {
    const p = tempDir();
    createCard(p, { title: 'Card' });
    updateCard(p, 'c-001', { status: 'doing', assignee: 'dev' });
    commentCard(p, 'C-001', 'tech-lead', 'Plan: do it.');
    const card = getCard(p, 'C-001');
    expect(card.status).toBe('doing');
    expect(card.comments).toMatchObject([{ author: 'tech-lead', text: 'Plan: do it.' }]);
    deleteCard(p, 'C-001');
    expect(readBoard(p).cards).toEqual([]);
    expect(createCard(p, { title: 'Next' }).id).toBe('C-002');
  });

  it('rejects bad input with a readable error', () => {
    const p = tempDir();
    expect(() => createCard(p, { title: ' ' })).toThrow(BoardError);
    expect(() => createCard(p, { title: 'x', status: 'later' as any })).toThrow(/Unknown column/);
    expect(() => updateCard(p, 'C-009', { status: 'done' })).toThrow(/No card C-009/);
    expect(() => commentCard(p, 'C-001', 'qa', '')).toThrow(BoardError);
  });

  it('reads a missing board as empty', () => {
    expect(readBoard(tempDir()).cards).toEqual([]);
  });
  it('loads cards from before stages, and fills the stage of the current column', () => {
    const p = tempDir();
    createCard(p, { title: 'Old' });
    const old = readBoard(p);
    delete (old.cards[0] as any).stages;
    writeFileSync(boardFile(p), JSON.stringify(old));
    expect(getCard(p, 'C-001').stages).toEqual({});
    updateCard(p, 'C-001', { status: 'doing' });
    addCardTokens(p, 'C-001', { opus: { input: 10, turns: 1 } });
    noteCardStage(p, 'C-001', { role: 'dev', model: 'sonnet' });
    noteCardStage(p, 'C-001', { role: 'dev' });
    const card = getCard(p, 'C-001');
    expect(card.stages.doing).toEqual({ models: { opus: { input: 10, output: 0, cacheRead: 0, cacheWrite: 0, turns: 1 }, sonnet: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, turns: 0 } }, roles: ['dev'] });
    expect(card.tokens.opus.input).toBe(10);
  });
  it('keeps per-visit work: second visit separate, caps, last 40 moves, old boards', () => {
    const p = tempDir();
    createCard(p, { title: 'Visits', status: 'doing' });
    noteCardStage(p, 'C-001', { role: 'dev', model: 'm1', editor: 'claude' });
    addCardTokens(p, 'C-001', { m1: { input: 5 } }, 'claude');
    updateCard(p, 'C-001', { status: 'qa' });
    updateCard(p, 'C-001', { status: 'doing' });
    let card = getCard(p, 'C-001');
    expect(stageHas(card, { role: 'dev', model: 'm1', editor: 'claude' })).toBe(false);
    noteCardStage(p, 'C-001', { role: 'dev', model: 'm1', editor: 'claude' });
    card = getCard(p, 'C-001');
    expect(stageHas(card, { role: 'dev', model: 'm1', editor: 'claude' })).toBe(true);
    expect(card.history[0].work).toEqual({ roles: ['dev'], editors: ['claude'], models: { m1: { input: 5, output: 0, cacheRead: 0, cacheWrite: 0, turns: 0 } } });
    // A model that spent no tokens is not kept in the history (it stays in the column's stage).
    expect(card.history[2].work).toEqual({ roles: ['dev'], editors: ['claude'], models: {} });
    // Caps: 12 models, 10 roles, 5 editors per visit; a full list counts as known (no more writes).
    for (let i = 0; i < 20; i++) noteCardStage(p, 'C-001', { role: `r${i}`, model: `x${i}`, editor: `e${i}` });
    card = getCard(p, 'C-001');
    const w = card.history.at(-1)!.work!;
    expect(Object.keys(w.models)).toHaveLength(0); // none spent tokens
    expect(w.roles).toHaveLength(10);
    expect(w.editors).toHaveLength(5);
    expect(stageHas(card, { role: 'r19', model: 'x19', editor: 'e19' })).toBe(true);
    expect(Object.keys(card.stages.doing!.models)).toHaveLength(21);
    // After 60 moves only the last 40 entries keep their work.
    for (let i = 0; i < 60; i++) {
      updateCard(p, 'C-001', { status: i % 2 ? 'doing' : 'review' });
      noteCardStage(p, 'C-001', { role: 'dev' });
    }
    card = getCard(p, 'C-001');
    const kept = card.history.map((h) => !!h.work);
    expect(kept.slice(0, -40).some(Boolean)).toBe(false);
    expect(kept.slice(-40).every(Boolean)).toBe(true);
    // Closed cards record nothing.
    updateCard(p, 'C-001', { status: 'cancelled' });
    noteCardStage(p, 'C-001', { role: 'qa', editor: 'cursor' });
    addCardTokens(p, 'C-001', { m1: { input: 1 } }, 'cursor');
    expect(getCard(p, 'C-001').history.at(-1)!.work).toBeUndefined();
  });
  it('loads a 0.10 board without work, and keeps work through a plain rewrite', () => {
    const p = tempDir();
    mkdirSync(dirname(boardFile(p)), { recursive: true });
    writeFileSync(
      boardFile(p),
      JSON.stringify({ version: 1, next: 2, cards: [{ id: 'C-001', title: 'Old', description: '', acceptance: [], status: 'doing', assignee: 'dev', comments: [], history: [{ at: '2026-01-01T00:00:00.000Z', from: null, to: 'doing', by: 'dev', work: 'garbage' }], rejections: 0, session: null, tokens: {}, stages: { doing: { models: {}, roles: ['dev'] } }, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' }] }),
    );
    expect(getCard(p, 'C-001').stages.doing!.roles).toEqual(['dev']);
    noteCardStage(p, 'C-001', { role: 'dev', editor: 'kiro' });
    expect(getCard(p, 'C-001').history[0].work).toEqual({ roles: ['dev'], editors: ['kiro'], models: {} });
    // A writer that only spreads cards and passes history through (0.10) keeps work.
    const b = JSON.parse(readFileSync(boardFile(p), 'utf8'));
    b.cards = b.cards.map((c: any) => ({ ...c, title: 'Renamed', history: c.history }));
    writeFileSync(boardFile(p), JSON.stringify(b));
    commentCard(p, 'C-001', 'qa', 'hi');
    const card = getCard(p, 'C-001');
    expect(card.title).toBe('Renamed');
    expect(card.history[0].work?.editors).toEqual(['kiro']);
  });
});

