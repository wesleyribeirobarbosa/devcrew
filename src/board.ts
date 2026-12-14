import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { projectDir } from './paths.js';
import { canonicalRole } from './roles.js';
import { DEFAULT_COLUMN_OWNERS, columnOwnersForProject } from './teamBoard.js';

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
  /** What happened while the card sat in the column this move entered (until the next move). Absent before 0.11. */
  work?: VisitWork;
}

/** One visit of a card to a column: the roles that worked, the editors they ran in and the models used (with tokens). */
export interface VisitWork {
  roles: string[];
  editors: string[];
  models: Record<string, CardTokens>;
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

/** History entries that keep their `work`, and the most each visit lists. */
export const WORK_KEEP = 40;
export const WORK_CAPS = { models: 12, roles: 10, editors: 5 } as const;
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
/** The card's current visit (its last move, when it entered the column the card is in), for open cards only. */
function visitOf(card: Card): VisitWork | null {
  if (!OPEN.includes(card.status)) return null;
  const last = card.history.at(-1);
  if (!last || last.to !== card.status) return null;
  const w = (last.work = isObj(last.work) ? last.work : { roles: [], editors: [], models: {} }) as VisitWork;
  if (!Array.isArray(w.roles)) w.roles = [];
  if (!Array.isArray(w.editors)) w.editors = [];
  if (!isObj(w.models)) w.models = {};
  return w;
}
/** Only the last WORK_KEEP moves keep what happened in them. */
function trimWork(card: Card) {
  for (let i = 0; i < card.history.length - WORK_KEEP; i++) delete card.history[i].work;
}
const pushCapped = (list: string[], v: string, cap: number) => {
  if (!list.includes(v) && list.length < cap) list.push(v);
};

/** Who owns an open column for software delivery (tests and legacy imports). */
export const COLUMN_OWNER: Partial<Record<Column, string>> = { ...DEFAULT_COLUMN_OWNERS };

/** The last role that moved a card, from its history (for closed cards without an assignee). */
function lastRole(card: Pick<Card, 'history'>): string | null {
  for (let i = card.history.length - 1; i >= 0; i--) {
    const by = card.history[i].by;
    if (by && by !== 'devcrew' && by !== 'human' && by !== 'agent') return by;
  }
  return null;
}

/** An open card is always with a role: the one given, or the column's owner. A closed card keeps who had it. */
function ensureAssignee(card: Card, project: string) {
  if (card.assignee) return;
  const owners = columnOwnersForProject(project);
  card.assignee = owners[card.status] ?? lastRole(card);
}

/** Cards from before a role was renamed (intern) read as the role it is now (coordinator). */
function renamedRoles(card: Card) {
  card.assignee = canonicalRole(card.assignee);
  for (const h of card.history) {
    h.by = canonicalRole(h.by);
    if (isObj(h.work) && Array.isArray(h.work.roles)) h.work.roles = [...new Set(h.work.roles.map((r: string) => canonicalRole(r)))];
  }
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


const str = (v: unknown, d = ''): string => (typeof v === 'string' ? v : d);
const isRec = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const numMap = (v: unknown): any => {
  if (!isRec(v)) return {};
  const out: any = {};
  for (const [k, x] of Object.entries(v)) {
    if (!isRec(x)) continue;
    const t: any = {};
    for (const [f, n] of Object.entries(x)) if (typeof n === 'number' && Number.isFinite(n)) t[f] = n;
      else if (Array.isArray(n)) t[f] = n.filter((s) => typeof s === 'string');
      else if (isRec(n)) t[f] = numMap(n);
    out[k] = t;
  }
  return out;
};
/** A card read from disk, with every field forced to its expected type (a cloned repo's board is untrusted). */
function cleanCard(c: any): Card {
  const history = (Array.isArray(c.history) ? c.history : []).filter(isRec).map((h: any) => {
    const e: any = { at: str(h.at), from: typeof h.from === 'string' ? h.from : null, to: str(h.to), by: str(h.by) };
    if (typeof h.note === 'string') e.note = h.note;
    if (isRec(h.work)) e.work = { roles: (Array.isArray(h.work.roles) ? h.work.roles : []).filter((s: unknown) => typeof s === 'string'), editors: (Array.isArray(h.work.editors) ? h.work.editors : []).filter((s: unknown) => typeof s === 'string'), models: numMap(h.work.models) };
    return e;
  });
  const comments = (Array.isArray(c.comments) ? c.comments : []).filter(isRec).map((m: any) => ({ id: str(m.id), author: str(m.author), text: str(m.text), at: str(m.at) }));
  const rej = Number(c.rejections);
  return {
    ...c,
    id: str(c.id), title: str(c.title), description: str(c.description), status: str(c.status, 'backlog'),
    assignee: typeof c.assignee === 'string' ? c.assignee : null,
    createdAt: str(c.createdAt), updatedAt: str(c.updatedAt),
    history, comments,
    acceptance: (Array.isArray(c.acceptance) ? c.acceptance : []).filter((s: unknown) => typeof s === 'string'),
    rejections: Number.isFinite(rej) && rej > 0 ? Math.floor(rej) : 0,
    session: typeof c.session === 'string' ? c.session : null,
    tokens: numMap(c.tokens), stages: numMap(c.stages),
  } as Card;
}

export function readBoard(project: string): Board {
  const file = boardFile(project);
  if (!existsSync(file)) return emptyBoard();
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as Board;
    if (!Array.isArray(parsed.cards)) return emptyBoard();
    const cards = parsed.cards.filter((c: any) => c && typeof c === 'object').map((c: any) => cleanCard(c));
    for (const c of cards) {
      renamedRoles(c);
      ensureAssignee(c, project);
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
    compactBoard(board);
    archiveStale(project, board);
    writeBoard(project, board);
    return out;
  });
}

/** Longest `note` a history entry keeps. */
export const NOTE_MAX = 300;
/** Closed cards untouched for this long move to archive.json. */
export const ARCHIVE_AFTER_DAYS = 30;

const zeroTokens = (t: unknown) => !isRec(t) || Object.values(t).every((n) => typeof n !== 'number' || n === 0);

/** Drops what only adds bytes: history notes past NOTE_MAX and visit models that spent no tokens. */
export function compactBoard(board: Board) {
  for (const c of board.cards) {
    for (const h of c.history) {
      if (typeof h.note === 'string' && h.note.length > NOTE_MAX) h.note = h.note.slice(0, NOTE_MAX - 1) + '…';
      if (!isRec(h.work) || !isRec(h.work.models)) continue;
      for (const [m, t] of Object.entries(h.work.models)) if (zeroTokens(t)) delete h.work.models[m];
    }
  }
}

export function archiveFile(project: string): string {
  return join(projectDir(project), 'archive.json');
}

/** Cards that left the board (done or cancelled long ago), oldest first. Missing or broken file: none. */
export function readArchive(project: string): Card[] {
  try {
    const parsed = JSON.parse(readFileSync(archiveFile(project), 'utf8'));
    return Array.isArray(parsed.cards) ? parsed.cards.filter(isRec).map((c: any) => cleanCard(c)) : [];
  } catch {
    return [];
  }
}

/** Moves done/cancelled cards untouched for ARCHIVE_AFTER_DAYS to archive.json (the file is written before the board drops them, so nothing is lost). */
export function archiveStale(project: string, board: Board, at = Date.now()) {
  const limit = at - ARCHIVE_AFTER_DAYS * 86_400_000;
  const old = board.cards.filter((c) => !OPEN.includes(c.status) && Date.parse(c.updatedAt) < limit);
  if (!old.length) return;
  const kept = readArchive(project).filter((a) => !old.some((c) => c.id === a.id));
  const file = archiveFile(project);
  const tmp = `${file}.${randomBytes(4).toString('hex')}.tmp`;
  writeFileSync(tmp, JSON.stringify({ version: 1, cards: [...kept, ...old] }, null, 2) + '\n');
  renameSync(tmp, file);
  board.cards = board.cards.filter((c) => !old.includes(c));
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
    ensureAssignee(card, project);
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
      trimWork(card);
    }
    if (patch.reject) card.rejections += 1;
    if (patch.assignee !== undefined) card.assignee = patch.assignee || null;
    // Moved to another open column without saying who has it now: that column's owner.
    else if (moved) {
      const owner = columnOwnersForProject(project)[card.status];
      if (owner) card.assignee = owner;
    }
    ensureAssignee(card, project);
    if (patch.session !== undefined) {
      if (patch.session !== card.session) {
        if (note && !moved) card.history.push({ at: now(), from: card.status, to: card.status, by, note });
        card.session = patch.session;
      }
    }
    card.updatedAt = now();
    return card;
  });
}

/**
 * Adds tokens to a card, to the column it is in now and to its current visit there (with the
 * editor that spent them). It does not count as an update: the card keeps its place and its date.
 */
export function addCardTokens(project: string, id: string, delta: Record<string, Partial<CardTokens>>, editor?: string | null): Card {
  return mutateBoard(project, (b) => {
    const card = find(b, id);
    const stage = stageOf(card);
    const visit = visitOf(card);
    for (const [model, t] of Object.entries(delta)) {
      const accs = [(card.tokens[model] ??= noTokens()), ...(stage ? [(stage.models[model] ??= noTokens())] : [])];
      if (visit && (visit.models[model] || Object.keys(visit.models).length < WORK_CAPS.models)) accs.push((visit.models[model] ??= noTokens()));
      for (const acc of accs) for (const k of ['input', 'output', 'cacheRead', 'cacheWrite', 'turns'] as const) acc[k] += t[k] ?? 0;
    }
    if (visit && editor) pushCapped(visit.editors, editor, WORK_CAPS.editors);
    return card;
  });
}

export interface StageNote {
  role?: string | null;
  model?: string | null;
  /** The editor (claude, cursor…) the work ran in. */
  editor?: string | null;
}

/**
 * True when the card's current column, and its current visit there, already list this role,
 * model and editor (or the visit's list is full): nothing new to write.
 */
export function stageHas(card: Card, note: StageNote): boolean {
  if (!OPEN.includes(card.status)) return true;
  const st = card.stages?.[card.status];
  const last = card.history?.at(-1);
  const w: Partial<VisitWork> | null = last && last.to === card.status ? (isObj(last.work) ? last.work : {}) : null;
  const inList = (list: unknown, v: string, cap: number) => Array.isArray(list) && (list.includes(v) || list.length >= cap);
  const visitHas = (k: 'roles' | 'editors', v: string | null | undefined) => !v || !w || inList(w[k], v, WORK_CAPS[k]);
  // A model that spent no tokens is not kept in the visit (see compactBoard), so only the column's list says it was noted.
  return (!note.role || !!st?.roles?.includes(note.role)) && (!note.model || !!st?.models?.[note.model]) && visitHas('roles', note.role) && visitHas('editors', note.editor);
}

/** Notes a role that worked, a model used (without tokens) or the editor, in the card's current column and visit. Not an update either. */
export function noteCardStage(project: string, id: string, note: StageNote): Card {
  return mutateBoard(project, (b) => {
    const card = find(b, id);
    const stage = stageOf(card);
    if (!stage) return card;
    if (note.role && !stage.roles.includes(note.role)) stage.roles.push(note.role);
    if (note.model) stage.models[note.model] ??= noTokens();
    const visit = visitOf(card);
    if (visit) {
      if (note.role) pushCapped(visit.roles, note.role, WORK_CAPS.roles);
      if (note.editor) pushCapped(visit.editors, note.editor, WORK_CAPS.editors);
      if (note.model && (visit.models[note.model] || Object.keys(visit.models).length < WORK_CAPS.models)) visit.models[note.model] ??= noTokens();
    }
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

/** A card of the board, or of the archive when it was archived. */
export function getCard(project: string, id: string): Card {
  const board = readBoard(project);
  const key = String(id).trim().toLowerCase();
  if (!board.cards.some((c) => c.id.toLowerCase() === key)) {
    const old = readArchive(project).find((c) => c.id.toLowerCase() === key);
    if (old) return old;
  }
  return find(board, id);
}

/** The open card an editor session is working on, if any. */
export function cardForSession(project: string, session: string): Card | null {
  return openCardOf(readBoard(project), session);
}

/** The open card of a session in a board already read: the one updated last. */
export function openCardOf(board: Board, session: string): Card | null {
  const open = board.cards.filter((c) => c.session === session && OPEN.includes(c.status));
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
