import { describe, expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { BoardError, addCardTokens, boardFile, commentCard, createCard, deleteCard, getCard, noteCardStage, readBoard, updateCard } from '../src/board.js';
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
});
