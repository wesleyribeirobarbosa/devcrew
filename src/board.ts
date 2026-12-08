import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { projectDir } from './paths.js';
import { canonicalRole } from './roles.js';

export const COLUMNS = ['backlog', 'todo', 'doing', 'review', 'qa', 'done', 'cancelled'] as const;
export type Column = (typeof COLUMNS)[number];
/** Columns where a card is still open work. */
export const OPEN: readonly Column[] = ['backlog', 'todo', 'doing', 'review', 'qa'];

export interface Comment {
  id: string;
  author: string;
  text: string;
  at: string;
}

export interface Move {
  at: string;
  from: Column | null;
  to: Column;
  /** Role or "human" or "devcrew" (automatic). */
  by: string;
  note?: string;
}

/** Tokens one model spent, as counted from the editor (same shape as the server's usage). */
export interface CardTokens {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  turns: number;
}

/** What happened to a card while it sat in one column: the models used (with their tokens) and the roles that worked. */
export interface CardStage {
  models: Record<string, CardTokens>;
  roles: string[];
}

const noTokens = (): CardTokens => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, turns: 0 });
const stageOf = (card: Card): CardStage | null => {
  if (!OPEN.includes(card.status)) return null;
  const st = (card.stages[card.status] ??= { models: {}, roles: [] });
  st.models ??= {};
  st.roles ??= [];
  return st;
};

/** Who owns an open column when nobody says: every open card always has a role. */
export const COLUMN_OWNER: Partial<Record<Column, string>> = { backlog: 'po', todo: 'tech-lead', doing: 'dev', review: 'tech-lead', qa: 'qa' };

/** The last role that moved a card, from its history (for closed cards without an assignee). */
function lastRole(card: Pick<Card, 'history'>): string | null {
  for (let i = card.history.length - 1; i >= 0; i--) {
    const by = card.history[i].by;
    if (by && by !== 'devcrew' && by !== 'human' && by !== 'agent') return by;
  }
  return null;
}

/** An open card is always with a role: the one given, or the column's owner. A closed card keeps who had it. */
function ensureAssignee(card: Card) {
  if (card.assignee) return;
  card.assignee = COLUMN_OWNER[card.status] ?? lastRole(card);
}

/** Cards from before a role was renamed (intern) read as the role it is now (coordinator). */
function renamedRoles(card: Card) {
  card.assignee = canonicalRole(card.assignee);
  for (const h of card.history) h.by = canonicalRole(h.by);
  for (const c of card.comments) c.author = canonicalRole(c.author);
  for (const st of Object.values(card.stages)) if (st && Array.isArray(st.roles)) st.roles = [...new Set(st.roles.map((r) => canonicalRole(r)))];
}
export interface Card {
  id: string;
  title: string;
  description: string;
  acceptance: string[];
  status: Column;
  assignee: string | null;
  comments: Comment[];
  /** Every column change, oldest first. */
  history: Move[];
  /** How many times QA sent the card back. */
  rejections: number;
  /** Editor session (source:id) working on the card, set by the automatic board. */
  session: string | null;
  /** Tokens spent per model while the card was open (every role: PO, Tech Lead, Dev, QA). */
  tokens: Record<string, CardTokens>;
  /** Per open column: the models used there (with tokens, zero when the editor gave none) and the roles that worked. */
  stages: Partial<Record<Column, CardStage>>;
  createdAt: string;
  updatedAt: string;
}

export interface Board {
  version: 1;
  next: number;
  cards: Card[];
}

export class BoardError extends Error {}

export function isColumn(v: unknown): v is Column {
  return typeof v === 'string' && (COLUMNS as readonly string[]).includes(v);
}

export function boardFile(project: string): string {
  return join(projectDir(project), 'board.json');
}

export function emptyBoard(): Board {
  return { version: 1, next: 1, cards: [] };
}

export function readBoard(project: string): Board {
  const file = boardFile(project);
  if (!existsSync(file)) return emptyBoard();
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as Board;
    if (!Array.isArray(parsed.cards)) return emptyBoard();
    const cards = parsed.cards.map((c) => ({ ...c, history: c.history ?? [], rejections: c.rejections ?? 0, session: c.session ?? null, tokens: c.tokens ?? {}, stages: c.stages ?? {}, comments: c.comments ?? [], acceptance: c.acceptance ?? [] }));
    for (const c of cards) {
      renamedRoles(c);
      ensureAssignee(c);
    }
    return { version: 1, next: parsed.next || cards.length + 1, cards };
  } catch {
    throw new BoardError(`Could not read ${file}: it is not valid JSON.`);
  }
}

function writeBoard(project: string, board: Board) {
  const file = boardFile(project);
  mkdirSync(projectDir(project), { recursive: true });
  const tmp = `${file}.${randomBytes(4).toString('hex')}.tmp`;
  writeFileSync(tmp, JSON.stringify(board, null, 2) + '\n');
  renameSync(tmp, file);
}

/** Serialises writers across processes (server, MCP servers of several editors) with a lock directory. */
function withLock<T>(project: string, fn: () => T): T {
  const lock = join(projectDir(project), 'board.lock');
  mkdirSync(projectDir(project), { recursive: true });
  const deadline = Date.now() + 3000;
  for (;;) {
    try {
      mkdirSync(lock);
      break;
    } catch {
      try {
        if (Date.now() - statSync(lock).mtimeMs > 10_000) rmSync(lock, { recursive: true, force: true });
      } catch {}
      if (Date.now() > deadline) throw new BoardError('The board is locked by another process.');
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
    }
  }
  try {
    return fn();
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}

export function mutateBoard<T>(project: string, fn: (board: Board) => T): T {
  return withLock(project, () => {
    const board = readBoard(project);
    const out = fn(board);
    writeBoard(project, board);
    return out;
  });
}

const now = () => new Date().toISOString();

export interface NewCard {
  title: string;
  description?: string;
  acceptance?: string[];
  status?: Column;
  assignee?: string | null;
  session?: string | null;
}

export function createCard(project: string, input: NewCard, by = 'agent', note?: string): Card {
  const title = input.title?.trim();
  if (!title) throw new BoardError('A card needs a title.');
  if (input.status !== undefined && !isColumn(input.status)) throw new BoardError(`Unknown column: ${input.status}`);
  return mutateBoard(project, (b) => {
    const card: Card = {
      id: `C-${String(b.next).padStart(3, '0')}`,
      title,
      description: input.description?.trim() ?? '',
      acceptance: (input.acceptance ?? []).map((s) => s.trim()).filter(Boolean),
      status: input.status ?? 'backlog',
      assignee: input.assignee ?? null,
      comments: [],
      history: [],
      rejections: 0,
      session: input.session ?? null,
      tokens: {},
      stages: {},
      createdAt: now(),
      updatedAt: now(),
    };
    card.history.push({ at: now(), from: null, to: card.status, by, ...(note ? { note } : {}) });
    ensureAssignee(card);
    b.next += 1;
    b.cards.push(card);
    return card;
  });
}

export type CardPatch = Partial<Pick<Card, 'title' | 'description' | 'acceptance' | 'status' | 'assignee' | 'session'>> & {
  /** Count this move as a QA rejection. */
  reject?: boolean;
};

export function updateCard(project: string, id: string, patch: CardPatch, by = 'agent', note?: string): Card {
  if (patch.status !== undefined && !isColumn(patch.status)) throw new BoardError(`Unknown column: ${patch.status}`);
  return mutateBoard(project, (b) => {
    const card = find(b, id);
    if (patch.title !== undefined) {
      if (!patch.title.trim()) throw new BoardError('A card needs a title.');
      card.title = patch.title.trim();
    }
    if (patch.description !== undefined) card.description = patch.description;
    if (patch.acceptance !== undefined) card.acceptance = patch.acceptance.map((s) => s.trim()).filter(Boolean);
    const moved = patch.status !== undefined && patch.status !== card.status;
    if (moved) {
      card.history.push({ at: now(), from: card.status, to: patch.status!, by, ...(note ? { note } : {}) });
      card.status = patch.status!;
    }
    if (patch.reject) card.rejections += 1;
    if (patch.assignee !== undefined) card.assignee = patch.assignee || null;
    // Moved to another open column without saying who has it now: that column's owner.
    else if (moved && COLUMN_OWNER[card.status]) card.assignee = COLUMN_OWNER[card.status]!;
    ensureAssignee(card);
    if (patch.session !== undefined) card.session = patch.session;
    card.updatedAt = now();
    return card;
  });
}

/**
 * Adds tokens to a card, and to the column it is in now. It does not count as an update: the
 * card keeps its place and its date.
 */
export function addCardTokens(project: string, id: string, delta: Record<string, Partial<CardTokens>>): Card {
  return mutateBoard(project, (b) => {
    const card = find(b, id);
    const stage = stageOf(card);
    for (const [model, t] of Object.entries(delta)) {
      const accs = [(card.tokens[model] ??= noTokens()), ...(stage ? [(stage.models[model] ??= noTokens())] : [])];
      for (const acc of accs) for (const k of ['input', 'output', 'cacheRead', 'cacheWrite', 'turns'] as const) acc[k] += t[k] ?? 0;
    }
    return card;
  });
}

/** True when the card's current column already lists this role and model. */
export function stageHas(card: Card, note: { role?: string | null; model?: string | null }): boolean {
  if (!OPEN.includes(card.status)) return true;
  const st = card.stages?.[card.status];
  return (!note.role || !!st?.roles?.includes(note.role)) && (!note.model || !!st?.models?.[note.model]);
}

/** Notes a role that worked, or a model used (without tokens), in the card's current column. Not an update either. */
export function noteCardStage(project: string, id: string, note: { role?: string | null; model?: string | null }): Card {
  return mutateBoard(project, (b) => {
    const card = find(b, id);
    const stage = stageOf(card);
    if (!stage) return card;
    if (note.role && !stage.roles.includes(note.role)) stage.roles.push(note.role);
    if (note.model) stage.models[note.model] ??= noTokens();
    return card;
  });
}

export function commentCard(project: string, id: string, author: string, text: string): Card {
  if (!text.trim()) throw new BoardError('A comment needs text.');
  return mutateBoard(project, (b) => {
    const card = find(b, id);
    card.comments.push({ id: randomBytes(4).toString('hex'), author: author || 'human', text: text.trim(), at: now() });
    card.updatedAt = now();
    return card;
  });
}

export function deleteCard(project: string, id: string): void {
  mutateBoard(project, (b) => {
    find(b, id);
    b.cards = b.cards.filter((c) => c.id !== id);
  });
}

export function getCard(project: string, id: string): Card {
  return find(readBoard(project), id);
}

/** The open card an editor session is working on, if any. */
export function cardForSession(project: string, session: string): Card | null {
  const open = readBoard(project).cards.filter((c) => c.session === session && OPEN.includes(c.status));
  return open.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0] ?? null;
}

export function findCard(project: string, id: string): Card | null {
  return readBoard(project).cards.find((c) => c.id.toLowerCase() === id.toLowerCase()) ?? null;
}

function find(b: Board, id: string): Card {
  const card = b.cards.find((c) => c.id.toLowerCase() === String(id).trim().toLowerCase());
  if (!card) throw new BoardError(`No card ${id} on the board.`);
  return card;
}
