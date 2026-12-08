import type { Tokens } from './usage.js';

/** Turns raw hook payloads from Claude Code, Cursor and Kiro into one event shape for the dashboard. */

export type Source = 'claude' | 'cursor' | 'kiro' | 'devcrew';

export type Kind =
  | 'session.start'
  | 'session.end'
  | 'prompt'
  | 'tool'
  | 'tool.error'
  | 'file.edit'
  | 'subagent.start'
  | 'subagent.stop'
  | 'response'
  | 'task.start'
  | 'task'
  | 'stop'
  | 'board'
  | 'usage'
  | 'waiting'
  | 'other';

export interface CrewEvent {
  id: string;
  at: number;
  source: Source;
  kind: Kind;
  /** Absolute project path, when known. */
  project: string | null;
  session: string | null;
  /** Role (agent) that produced the event, when known. */
  role: string | null;
  tool?: string;
  title: string;
  detail?: string;
  file?: string;
  ok?: boolean;
  /** The model that produced the event, when the editor says. */
  model?: string;
  /** Tokens this event used (Cursor reports them with each response). */
  tokens?: Partial<Tokens>;
  /** kind "usage": the session's tokens per model so far (Claude Code, read from the transcript). */
  models?: Record<string, Tokens>;
  /** kind "usage": the model of the session's last assistant message (Claude Code). */
  current?: string;
  /** Board card ids (C-001…) mentioned by the event. */
  refs?: string[];
  /** kind "subagent.stop": the role's last `VERDICT: pass|fail`, read from its full reply (the detail may be clipped). */
  verdict?: 'pass' | 'fail';
}

export interface HookEnvelope {
  tool?: string;
  at?: number;
  cwd?: string;
  projectDir?: string;
  role?: string;
  data?: any;
}

let seq = 0;
export function eventId(): string {
  seq = (seq + 1) % 1e6;
  return `${Date.now().toString(36)}-${seq.toString(36)}`;
}

export function clip(value: unknown, max = 400): string {
  const s = typeof value === 'string' ? value : value == null ? '' : JSON.stringify(value);
  const flat = s.replace(/\s+/g, ' ').trim();
  return flat.length > max ? flat.slice(0, max - 1) + '…' : flat;
}

const TAIL = 400;
/**
 * Like clip, but keeps line breaks: for prompts, replies and findings people read in full.
 * A long text keeps its end too (roles finish with their verdict): the head, "…", the last lines.
 */
export function clipText(value: unknown, max = 4000): string {
  const s = typeof value === 'string' ? value : value == null ? '' : JSON.stringify(value);
  const tidy = s.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  if (tidy.length <= max) return tidy;
  if (max < 1000) return tidy.slice(0, max - 1) + '…';
  return `${tidy.slice(0, max - TAIL - 3).trimEnd()}\n…\n${tidy.slice(-TAIL).trimStart()}`;
}

/** The last `VERDICT: pass` or `VERDICT: fail` in a text (QA and Security end with one). */
export function verdict(text: unknown): 'pass' | 'fail' | null {
  const s = typeof text === 'string' ? text : text == null ? '' : JSON.stringify(text);
  let last: 'pass' | 'fail' | null = null;
  for (const m of s.matchAll(/VERDICT:\s*\**\s*(pass|fail)/gi)) last = m[1].toLowerCase() as 'pass' | 'fail';
  return last;
}

/** Sets the event's detail (clipped) and its verdict (from the whole text). */
function reply(e: CrewEvent, text: unknown) {
  if (text == null || text === '') return;
  e.detail = clipText(text, 2000);
  const v = verdict(text);
  if (v) e.verdict = v;
}

const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'edit', 'write', 'fsWrite', 'fsAppend', 'fs_write', 'fs_append', 'strReplace', 'str_replace', 'create_file', 'delete_file', 'deleteFile']);

/**
 * Kiro runs a subagent as a tool (`invoke_sub_agent`, or `subagent_<name>` for its own ones) and
 * reports it once, after it finished. The agent's name is in the tool input.
 */
export function kiroSubagent(name: string, input: any): string | null {
  if (typeof name !== 'string') return null;
  if (name.startsWith('subagent_')) return name.slice('subagent_'.length) || null;
  if (name !== 'invoke_sub_agent' && name !== 'invokeSubAgent') return null;
  const i = input && typeof input === 'object' ? input : {};
  const named = i.name ?? i.agentName ?? i.agent_name ?? i.agent ?? i.subagent_type ?? i.subagentName;
  if (typeof named === 'string' && named.trim()) return named.trim();
  const first = Object.values(i).find((v) => typeof v === 'string' && /^[\w.-]{1,60}$/.test(v));
  return typeof first === 'string' ? first : 'subagent';
}

/** A short human line for a tool call: the command, the file, the pattern, the URL… */
export function describeTool(name: string, input: any): { title: string; file?: string } {
  const i = input && typeof input === 'object' ? input : {};
  const file = i.file_path ?? i.path ?? i.notebook_path ?? i.target_file ?? i.filePath;
  if (/^(Bash|Shell|run_terminal_cmd|executeBash|shell|execute_bash)$/i.test(name) && i.command) return { title: clip(i.command, 160) };
  if (file) return { title: `${name} ${clip(file, 160)}`, file: typeof file === 'string' ? file : undefined };
  if (i.pattern) return { title: `${name} ${clip(i.pattern, 120)}` };
  if (i.url) return { title: `${name} ${clip(i.url, 160)}` };
  if (i.query) return { title: `${name} ${clip(i.query, 120)}` };
  if (i.subagent_type) return { title: `${name} → ${i.subagent_type}${i.description ? `: ${clip(i.description, 100)}` : ''}` };
  if (i.description) return { title: `${name} ${clip(i.description, 120)}` };
  const first = Object.values(i).find((v) => typeof v === 'string');
  return { title: first ? `${name} ${clip(first, 120)}` : name };
}

function base(env: HookEnvelope, source: Source, data: any): CrewEvent {
  return {
    id: eventId(),
    at: typeof env.at === 'number' ? env.at : Date.now(),
    source,
    kind: 'other',
    project: null,
    session: null,
    role: env.role || null,
    title: '',
  };
}

function claude(env: HookEnvelope, d: any): CrewEvent {
  const e = base(env, 'claude', d);
  e.project = env.projectDir || d.cwd || env.cwd || null;
  e.session = d.session_id ?? null;
  if (d.agent_type && d.agent_id) e.role = d.agent_type;
  const model = typeof d.model === 'string' ? d.model : d.model?.id;
  if (model) e.model = model;
  switch (d.hook_event_name) {
    case 'SessionStart':
      e.kind = 'session.start';
      e.title = `Session started${d.source ? ` (${d.source})` : ''}`;
      break;
    case 'SessionEnd':
      e.kind = 'session.end';
      e.title = `Session ended${d.reason ? ` (${d.reason})` : ''}`;
      break;
    case 'UserPromptSubmit':
      e.kind = 'prompt';
      e.title = clip(d.prompt, 200);
      e.detail = clipText(d.prompt, 4000);
      break;
    case 'PostToolUse':
    case 'PostToolUseFailure': {
      const t = describeTool(d.tool_name, d.tool_input);
      e.kind = d.hook_event_name === 'PostToolUseFailure' ? 'tool.error' : EDIT_TOOLS.has(d.tool_name) ? 'file.edit' : 'tool';
      e.tool = d.tool_name;
      e.title = t.title;
      e.file = t.file;
      e.ok = e.kind !== 'tool.error';
      if (d.error) e.detail = clip(d.error, 1200);
      break;
    }
    case 'PermissionRequest': {
      e.kind = 'waiting';
      e.tool = d.tool_name;
      e.title = `Waiting for approval: ${describeTool(d.tool_name, d.tool_input).title}`;
      break;
    }
    case 'Notification': {
      // Only the ones that need you now: a permission prompt or a question (not "idle").
      const type = String(d.notification_type ?? '');
      if (type === 'permission_prompt' || type === 'elicitation_dialog' || (!type && /permission|approv/i.test(String(d.message ?? '')))) {
        e.kind = 'waiting';
        e.title = clip(d.message || 'Waiting for your approval', 200);
      } else {
        e.title = 'Notification';
      }
      break;
    }
    case 'SubagentStart':
      e.kind = 'subagent.start';
      e.role = d.agent_type || e.role;
      e.title = `${d.agent_type || 'subagent'} started`;
      break;
    case 'SubagentStop':
      e.kind = 'subagent.stop';
      e.role = d.agent_type || e.role;
      e.title = `${d.agent_type || 'subagent'} finished`;
      reply(e, d.last_assistant_message);
      break;
    case 'Stop':
      e.kind = 'stop';
      e.title = 'Turn finished';
      if (d.last_assistant_message) e.detail = clipText(d.last_assistant_message, 2000);
      break;
    default:
      e.title = String(d.hook_event_name ?? 'event');
  }
  return e;
}

function cursor(env: HookEnvelope, d: any): CrewEvent {
  const e = base(env, 'cursor', d);
  e.project = (Array.isArray(d.workspace_roots) && d.workspace_roots[0]) || d.cwd || env.cwd || null;
  e.session = d.conversation_id ?? d.session_id ?? null;
  const model = d.model_id || d.model;
  if (typeof model === 'string' && model) e.model = model;
  switch (d.hook_event_name) {
    case 'sessionStart':
      e.kind = 'session.start';
      e.title = 'Session started';
      break;
    case 'sessionEnd':
      e.kind = 'session.end';
      e.title = `Session ended${d.reason ? ` (${d.reason})` : ''}`;
      break;
    case 'beforeSubmitPrompt':
      e.kind = 'prompt';
      e.title = clip(d.prompt, 200);
      e.detail = clipText(d.prompt, 4000);
      break;
    case 'postToolUse':
    case 'postToolUseFailure': {
      const t = describeTool(d.tool_name, d.tool_input);
      e.kind = d.hook_event_name === 'postToolUseFailure' ? 'tool.error' : 'tool';
      e.tool = d.tool_name;
      e.title = t.title;
      e.file = t.file;
      e.ok = e.kind === 'tool';
      if (d.error || d.error_message) e.detail = clip(d.error ?? d.error_message, 1200);
      break;
    }
    case 'afterFileEdit':
      e.kind = 'file.edit';
      e.tool = 'Edit';
      e.file = d.file_path;
      e.title = `Edit ${clip(d.file_path, 160)}`;
      break;
    case 'subagentStart':
      e.kind = 'subagent.start';
      e.role = d.subagent_type || e.role;
      e.title = `${d.subagent_type || 'subagent'} started`;
      if (d.task) e.detail = clipText(d.task, 2000);
      if (typeof d.subagent_model === 'string' && d.subagent_model) e.model = d.subagent_model;
      break;
    case 'subagentStop':
      e.kind = 'subagent.stop';
      e.role = d.subagent_type || e.role;
      e.title = `${d.subagent_type || 'subagent'} ${d.status || 'finished'}`;
      reply(e, d.summary);
      break;
    case 'afterAgentResponse':
      e.kind = 'response';
      e.title = clip(d.text, 200);
      e.detail = clipText(d.text, 4000);
      if ([d.input_tokens, d.output_tokens].some((n) => typeof n === 'number'))
        e.tokens = { input: d.input_tokens ?? 0, output: d.output_tokens ?? 0, cacheRead: d.cache_read_tokens ?? 0, cacheWrite: d.cache_write_tokens ?? 0, turns: 1 };
      break;
    case 'stop':
      e.kind = 'stop';
      e.title = `Turn ${d.status || 'finished'}`;
      break;
    default:
      e.title = String(d.hook_event_name ?? 'event');
  }
  return e;
}

function kiro(env: HookEnvelope, d: any): CrewEvent {
  const e = base(env, 'kiro', d);
  e.project = d.cwd || env.cwd || null;
  e.session = d.session_id ?? null;
  const model = d.model_id || d.modelId || d.model;
  if (typeof model === 'string' && model) e.model = model;
  switch (d.hook_event_name) {
    case 'SessionStart':
      e.kind = 'session.start';
      e.title = 'Session started';
      break;
    case 'SessionEnd':
      e.kind = 'session.end';
      e.title = `Session ended${d.reason ? ` (${d.reason})` : ''}`;
      break;
    case 'UserPromptSubmit':
      e.kind = 'prompt';
      e.title = clip(d.prompt, 200);
      e.detail = clipText(d.prompt, 4000);
      break;
    case 'PreToolUse': {
      // Only subagents matter before they run (the hook forwards nothing else): the start.
      const agent = kiroSubagent(d.tool_name, d.tool_input);
      e.tool = d.tool_name;
      if (!agent) {
        e.title = 'PreToolUse';
        break;
      }
      e.kind = 'subagent.start';
      e.role = agent;
      e.title = `${agent} started`;
      const i = d.tool_input && typeof d.tool_input === 'object' ? d.tool_input : {};
      const task = i.prompt ?? i.task ?? i.query ?? i.instructions;
      if (task) e.detail = clipText(task, 2000);
      break;
    }
    case 'PostToolUse': {
      const agent = kiroSubagent(d.tool_name, d.tool_input);
      if (agent) {
        e.kind = 'subagent.stop';
        e.role = agent;
        e.tool = d.tool_name;
        e.title = `${agent} finished`;
        reply(e, d.tool_response ?? d.tool_output ?? d.result ?? d.output);
        break;
      }
      const t = describeTool(d.tool_name, d.tool_input);
      e.kind = EDIT_TOOLS.has(d.tool_name) ? 'file.edit' : 'tool';
      e.tool = d.tool_name;
      e.title = t.title;
      e.file = t.file;
      e.ok = true;
      break;
    }
    case 'PostFileSave':
    case 'PostFileCreate':
      e.kind = 'file.edit';
      e.file = d.file_path;
      e.title = `${d.hook_event_name === 'PostFileCreate' ? 'Create' : 'Save'} ${clip(d.file_path, 160)}`;
      break;
    case 'PreTaskExec':
      e.kind = 'task.start';
      e.title = `Task started: ${clip(d.task_name, 160)}`;
      if (d.spec_name) e.detail = `Spec: ${d.spec_name}`;
      break;
    case 'PostTaskExec':
      e.kind = 'task';
      e.ok = d.task_success !== false;
      e.title = `Task ${d.task_success === false ? 'failed' : 'done'}: ${clip(d.task_name, 160)}`;
      if (d.spec_name) e.detail = `Spec: ${d.spec_name}`;
      break;
    case 'Stop':
      e.kind = 'stop';
      e.title = 'Turn finished';
      break;
    default:
      e.title = String(d.hook_event_name ?? 'event');
  }
  return e;
}

/** Card ids like C-001 mentioned anywhere in a hook payload. */
export function cardRefs(d: any): string[] {
  const parts = [d.prompt, d.task, d.summary, d.last_assistant_message, d.text, d.tool_input, d.tool_response, d.tool_output];
  const text = parts.map((p) => (typeof p === 'string' ? p : p == null ? '' : JSON.stringify(p))).join(' ');
  return [...new Set([...text.matchAll(/\bC-(\d{3,})\b/gi)].map((m) => `C-${m[1]}`))];
}

/** Shows paths inside the project relative to it, which is how people read them. */
export function relativize(e: CrewEvent): CrewEvent {
  if (!e.project) return e;
  const prefix = e.project.endsWith('/') ? e.project : e.project + '/';
  if (e.file?.startsWith(prefix)) e.file = e.file.slice(prefix.length);
  if (e.title.includes(prefix)) e.title = e.title.split(prefix).join('');
  return e;
}

export function normalize(env: HookEnvelope): CrewEvent {
  const d = env.data && typeof env.data === 'object' ? env.data : {};
  let e: CrewEvent;
  if (env.tool === 'claude') e = claude(env, d);
  else if (env.tool === 'cursor') e = cursor(env, d);
  else if (env.tool === 'kiro') e = kiro(env, d);
  else {
    e = base(env, 'claude', d);
    e.source = 'devcrew';
    e.title = String(d.hook_event_name ?? 'event');
    e.project = env.cwd ?? null;
  }
  const refs = cardRefs(d);
  if (refs.length) e.refs = refs;
  return e;
}
