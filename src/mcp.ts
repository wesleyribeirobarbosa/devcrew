import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { BoardError, COLUMNS, type Card, commentCard, createCard, getCard, readBoard, updateCard } from './board.js';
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
  .describe('Absolute path of your workspace (any OS form). Pass your workspace path when the server was not started inside the project; ignored when it was.');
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

function safely<A>(fn: (args: A) => unknown) {
  return async (args: A) => {
    try {
      return text(fn(args));
    } catch (e) {
      if (e instanceof BoardError) return { ...text(e.message), isError: true };
      throw e;
    }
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
        'The devcrew board is the shared backlog of this project\'s agent team (po, tech-lead, dev, qa). Read cards before working on them, and record decisions, plans, results and findings as comments. Every tool takes an optional `project` (your workspace path): pass it when this server was not started inside the project.',
    },
  );
  const author = role || 'agent';

  server.registerTool(
    'board_list',
    {
      title: 'List cards',
      description: 'List the cards on the team board, optionally only one column. Columns: ' + COLUMNS.join(', ') + '.',
      inputSchema: { status: column.optional().describe('Only cards in this column'), project: projectArg },
      annotations: { readOnlyHint: true },
    },
    safely(({ status, project: at }: { status?: (typeof COLUMNS)[number]; project?: string }) => {
      const cards = readBoard(pickProject(project, at)).cards.filter((c) => !status || c.status === status);
      return cards.length ? cards.map(summary) : 'The board has no cards' + (status ? ` in ${status}.` : '.');
    }),
  );

  server.registerTool(
    'board_get',
    {
      title: 'Read a card',
      description: 'Read one card with its description, acceptance criteria and all comments.',
      inputSchema: { id: z.string().describe('Card id, for example C-001'), project: projectArg },
      annotations: { readOnlyHint: true },
    },
    safely(({ id, project: at }: { id: string; project?: string }) => getCard(pickProject(project, at), id)),
  );

  server.registerTool(
    'board_create',
    {
      title: 'Create a card',
      description: 'Create a card. New cards go to backlog unless a status is given.',
      inputSchema: {
        title: z.string().min(1),
        description: z.string().optional(),
        acceptance: z.array(z.string()).optional().describe('Acceptance criteria, one checkable statement each'),
        status: column.optional(),
        assignee: z.string().optional().describe('Role id: po, tech-lead, dev, security or qa. When left out, the column owner: backlog po, todo tech-lead, doing dev, review tech-lead, qa qa'),
        project: projectArg,
      },
    },
    safely(({ project: at, ...args }: { title: string; description?: string; acceptance?: string[]; status?: (typeof COLUMNS)[number]; assignee?: string; project?: string }) =>
      createCard(pickProject(project, at), args, author),
    ),
  );

  server.registerTool(
    'board_update',
    {
      title: 'Update a card',
      description: 'Change a card: move it to another column (cancelled drops it), reassign it, or edit its title, description or acceptance criteria. The board also moves cards on its own as roles start and finish.',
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
    safely(({ id, project: at, ...patch }: { id: string; status?: (typeof COLUMNS)[number]; assignee?: string | null; title?: string; description?: string; acceptance?: string[]; project?: string }) =>
      summary(updateCard(pickProject(project, at), id, patch, author)),
    ),
  );

  server.registerTool(
    'board_comment',
    {
      title: 'Comment on a card',
      description: 'Add a comment to a card: a plan, a decision, what was changed and how it was verified, or QA findings.',
      inputSchema: { id: z.string(), text: z.string().min(1), project: projectArg },
    },
    safely(({ id, text: body, project: at }: { id: string; text: string; project?: string }) => {
      const card = commentCard(pickProject(project, at), id, author, body);
      return `Comment added to ${card.id} (${card.comments.length} comments).`;
    }),
  );

  server.registerTool(
    'team_roles',
    {
      title: 'Team roles',
      description: 'The roles on this project\'s team and what each one owns.',
      inputSchema: { project: projectArg },
      annotations: { readOnlyHint: true },
    },
    safely(({ project: at }: { project?: string }) => loadRoles(pickProject(project, at)).map((r) => ({ id: r.id, title: r.title, description: r.description, modelLevel: r.modelLevel ?? null }))),
  );

  return server;
}

export async function runMcp(project: string, role?: string) {
  const server = createMcpServer(project, role);
  await server.connect(new StdioServerTransport());
}
