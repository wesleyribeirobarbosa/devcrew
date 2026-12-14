import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { BoardError, COLUMNS, type Card, type Column, OPEN, commentCard, createCard, getCard, readBoard, updateCard } from './board.js';
import { samePath, toHostPath } from './pathmap.js';
import { findProject, listProjects } from './registry.js';
import { loadRoles } from './roles.js';

const column = z.enum(COLUMNS);
/**
 * Antigravity has no per-project MCP file, so its devcrew server is global and starts outside any
 * project. Every tool takes this optional argument; it is used only when the server's own project
 * (DEVCREW_PROJECT or the working directory) is not a devcrew project.
 */
const projectArg = z
  .string()
  .optional()
  .describe('Workspace path; only needed when the server was not started inside the project');
/** The project a tool call works on: the server's own when it is a devcrew project, else the one the call names. */
export function pickProject(base: string, arg?: string): string {
  if (!arg || !arg.trim() || findProject(base)) return base;
  const host = toHostPath(arg.trim());
  // Only a project devcrew already knows: never a folder the caller merely names (the board would create .devcrew in it).
  const known = listProjects().find((p) => samePath(p.path, host))?.path ?? findProject(host);
  if (!known) throw new BoardError(`${arg.trim()} is not a devcrew project`);
  return known;
}

function text(value: unknown) {
  return { content: [{ type: 'text' as const, text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }] };
}

/** Bytes each tool returned since this MCP server started (in memory; set DEVCREW_MCP_STATS=1 to also log each call to stderr). */
const toolStats = new Map<string, { calls: number; bytes: number }>();
export function mcpToolStats(): Record<string, { calls: number; bytes: number; tokens: number }> {
  return Object.fromEntries([...toolStats].map(([k, v]) => [k, { ...v, tokens: Math.ceil(v.bytes / 4) }]));
}

function safely<A>(tool: string, fn: (args: A) => unknown) {
  return async (args: A) => {
    try {
      const out = text(fn(args));
      const bytes = Buffer.byteLength(out.content[0].text);
      const st = toolStats.get(tool) ?? { calls: 0, bytes: 0 };
      toolStats.set(tool, { calls: st.calls + 1, bytes: st.bytes + bytes });
      if (process.env.DEVCREW_MCP_STATS) process.stderr.write(`[devcrew mcp] ${tool}: ${bytes} bytes (~${Math.ceil(bytes / 4)} tokens)\n`);
      return out;
    } catch (e) {
      if (e instanceof BoardError) return { ...text(e.message), isError: true };
      throw e;
    }
  };
}

/** Latest comments `board_get` returns unless `full` is set. */
export const GET_COMMENTS = 5;
/** Default `board_list` page size. */
export const LIST_LIMIT = 50;

/** A card without history, stages, tokens and session, and with only its latest comments. */
export function briefCard(c: Card) {
  const omitted = Math.max(0, c.comments.length - GET_COMMENTS);
  return {
    id: c.id, title: c.title, description: c.description, acceptance: c.acceptance, status: c.status, assignee: c.assignee,
    comments: c.comments.slice(-GET_COMMENTS),
    ...(omitted ? { omittedComments: `${omitted} older comment${omitted === 1 ? '' : 's'} omitted; pass full: true to read them` } : {}),
  };
}

function summary(c: Card) {
  return { id: c.id, title: c.title, status: c.status, assignee: c.assignee, comments: c.comments.length, updatedAt: c.updatedAt };
}

/** The board as MCP tools, so any editor's agents share the same backlog. */
export function createMcpServer(project: string, role?: string): McpServer {
  const server = new McpServer(
    { name: 'devcrew', version: '1.0.0' },
    {
      instructions:
        'Shared backlog of the project\'s agent team. Read a card before working on it; record plans, decisions, results and findings as comments.',
    },
  );
  const author = role || 'agent';

  server.registerTool(
    'board_list',
    {
      description: `List cards, newest first (max ${LIST_LIMIT} by default). Hides done/cancelled unless status or all asks for them.`,
      inputSchema: {
        status: z.union([column, z.array(column)]).optional().describe('Column or list of columns'),
        assignee: z.string().optional().describe('Role id'),
        limit: z.number().int().min(1).optional().describe('Max cards'),
        all: z.boolean().optional().describe('Include done/cancelled'),
        project: projectArg,
      },
      annotations: { readOnlyHint: true },
    },
    safely('board_list', ({ status, assignee, limit, all, project: at }: { status?: Column | Column[]; assignee?: string; limit?: number; all?: boolean; project?: string }) => {
      const wanted = status === undefined ? null : Array.isArray(status) ? status : [status];
      const every = readBoard(pickProject(project, at)).cards;
      const matching = every.filter((c) => (wanted ? wanted.includes(c.status) : all || OPEN.includes(c.status)) && (!assignee || c.assignee === assignee));
      const hidden = wanted || all ? 0 : every.filter((c) => !OPEN.includes(c.status) && (!assignee || c.assignee === assignee)).length;
      if (!matching.length) return 'The board has no cards' + (wanted ? ` in ${wanted.join(', ')}` : '') + (assignee ? ` for ${assignee}` : '') + '.' + (hidden ? ` (${hidden} done/cancelled hidden; pass all: true.)` : '');
      const max = limit ?? LIST_LIMIT;
      const shown = [...matching].sort((x, y) => y.updatedAt.localeCompare(x.updatedAt)).slice(0, max);
      const notes = [
        matching.length > shown.length ? `${matching.length - shown.length} more not shown (limit ${max})` : '',
        hidden ? `${hidden} done/cancelled hidden (pass all: true or status to see them)` : '',
      ].filter(Boolean);
      return { cards: shown.map(summary), ...(notes.length ? { note: notes.join('; ') } : {}) };
    }),
  );

  server.registerTool(
    'board_get',
    {
      description: `Read a card: description, acceptance, status, assignee, last ${GET_COMMENTS} comments. full: true adds every comment, history, stages and tokens. Finds archived cards.`,
      inputSchema: { id: z.string().describe('Card id, e.g. C-001'), full: z.boolean().optional().describe('Entire card as stored'), project: projectArg },
      annotations: { readOnlyHint: true },
    },
    safely('board_get', ({ id, full, project: at }: { id: string; full?: boolean; project?: string }) => {
      const card = getCard(pickProject(project, at), id);
      return full ? card : briefCard(card);
    }),
  );

  server.registerTool(
    'board_create',
    {
      description: 'Create a card (backlog unless a status is given). Returns its summary.',
      inputSchema: {
        title: z.string().min(1),
        description: z.string().optional(),
        acceptance: z.array(z.string()).optional().describe('One checkable statement each'),
        status: column.optional(),
        assignee: z.string().optional().describe('Role id; default is the column owner'),
        project: projectArg,
      },
    },
    safely('board_create', ({ project: at, ...args }: { title: string; description?: string; acceptance?: string[]; status?: (typeof COLUMNS)[number]; assignee?: string; project?: string }) =>
      summary(createCard(pickProject(project, at), args, author)),
    ),
  );

  server.registerTool(
    'board_update',
    {
      description: 'Move a card (cancelled drops it), reassign it, or edit its text. The board also moves cards on its own.',
      inputSchema: {
        id: z.string(),
        status: column.optional(),
        assignee: z.string().nullable().optional(),
        title: z.string().optional(),
        description: z.string().optional(),
        acceptance: z.array(z.string()).optional(),
        project: projectArg,
      },
    },
    safely('board_update', ({ id, project: at, ...patch }: { id: string; status?: (typeof COLUMNS)[number]; assignee?: string | null; title?: string; description?: string; acceptance?: string[]; project?: string }) =>
      summary(updateCard(pickProject(project, at), id, patch, author)),
    ),
  );

  server.registerTool(
    'board_comment',
    {
      description: 'Comment on a card: plan, decision, result or QA findings.',
      inputSchema: { id: z.string(), text: z.string().min(1), project: projectArg },
    },
    safely('board_comment', ({ id, text: body, project: at }: { id: string; text: string; project?: string }) => {
      const card = commentCard(pickProject(project, at), id, author, body);
      return `Comment added to ${card.id} (${card.comments.length} comments).`;
    }),
  );

  server.registerTool(
    'team_roles',
    {
      description: 'Team roles: id, model level, editsCode. full: true adds titles and descriptions.',
      inputSchema: { full: z.boolean().optional().describe('Titles and descriptions'), project: projectArg },
      annotations: { readOnlyHint: true },
    },
    safely('team_roles', ({ full, project: at }: { full?: boolean; project?: string }) =>
      loadRoles(pickProject(project, at)).map((r) =>
        full
          ? { id: r.id, title: r.title, description: r.description, modelLevel: r.modelLevel ?? null, editsCode: !r.readonly }
          : { id: r.id, modelLevel: r.modelLevel ?? null, editsCode: !r.readonly },
      ),
    ),
  );

  return server;
}

export async function runMcp(project: string, role?: string) {
  const server = createMcpServer(project, role);
  await server.connect(new StdioServerTransport());
}
