import { randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { isAbsolute, relative, resolve } from 'node:path';
import { commentCard, getCard, updateCard } from '../board.js';
import { commandAllowed, loadConfig } from '../config.js';
import { CLI_PATH } from '../paths.js';
import { loadRoles } from '../roles.js';
import { clip, describeTool, eventId } from './normalize.js';
const READ_TOOLS = new Set(['Read', 'Grep', 'Glob', 'LS', 'WebFetch', 'WebSearch', 'TodoWrite', 'Task', 'Agent', 'ToolSearch', 'NotebookRead']);
const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const APPROVAL_TIMEOUT = 10 * 60 * 1000;
/** Runs the team's roles with the Claude Agent SDK, from the dashboard. */
export class Orchestrator extends EventEmitter {
    store;
    runs = new Map();
    approvals = new Map();
    controllers = new Map();
    pipelines = new Map();
    constructor(store) {
        super();
        this.store = store;
    }
    listRuns() {
        return [...this.runs.values()].sort((a, b) => b.startedAt - a.startedAt).slice(0, 50);
    }
    listApprovals() {
        return [...this.approvals.values()].map(({ resolve: _r, timer: _t, ...a }) => a);
    }
    busy(project, card) {
        return [...this.runs.values()].some((r) => r.status === 'running' && r.project === project && (card === null || r.card === card));
    }
    event(partial, run) {
        this.store.add({ id: eventId(), at: Date.now(), source: 'devcrew', project: run.project, session: `run-${run.id}`, role: run.role, run: run.id, ...partial });
    }
    policy(run, role, allow) {
        return async (toolName, input, { signal }) => {
            if (toolName.startsWith('mcp__devcrew__') || READ_TOOLS.has(toolName))
                return { behavior: 'allow', updatedInput: input };
            if (EDIT_TOOLS.has(toolName)) {
                if (role.readonly)
                    return { behavior: 'deny', message: `The ${role.title} does not change files. Describe the change on the card instead.` };
                const file = String(input.file_path ?? input.notebook_path ?? '');
                const abs = isAbsolute(file) ? file : resolve(run.project, file);
                const rel = relative(run.project, abs);
                if (file && !rel.startsWith('..') && !isAbsolute(rel))
                    return { behavior: 'allow', updatedInput: input };
            }
            if (toolName === 'Bash' && commandAllowed(String(input.command ?? ''), allow))
                return { behavior: 'allow', updatedInput: input };
            return this.ask(run, toolName, input, signal);
        };
    }
    /** Waits for someone to allow or deny the call in the dashboard. */
    ask(run, tool, input, signal) {
        return new Promise((done) => {
            const id = randomBytes(5).toString('hex');
            const finish = (r) => {
                const a = this.approvals.get(id);
                if (!a)
                    return;
                clearTimeout(a.timer);
                this.approvals.delete(id);
                this.emit('approvals');
                done(r);
            };
            const timer = setTimeout(() => finish({ behavior: 'deny', message: 'Nobody approved this in the devcrew dashboard within 10 minutes.' }), APPROVAL_TIMEOUT);
            const title = describeTool(tool, input).title;
            this.approvals.set(id, { id, run: run.id, project: run.project, role: run.role, tool, title, input, at: Date.now(), resolve: finish, timer });
            signal.addEventListener('abort', () => finish({ behavior: 'deny', message: 'Run stopped.', interrupt: true }), { once: true });
            this.event({ kind: 'approval', tool, title: `Waiting for approval: ${title}` }, run);
            this.emit('approvals');
        });
    }
    decide(id, allow, note) {
        const a = this.approvals.get(id);
        if (!a)
            return false;
        a.resolve(allow ? { behavior: 'allow', updatedInput: a.input } : { behavior: 'deny', message: note?.trim() || 'Denied in the devcrew dashboard.' });
        return true;
    }
    stop(runId) {
        const run = this.runs.get(runId);
        if (!run || run.status !== 'running')
            return false;
        if (run.pipeline) {
            const p = this.pipelines.get(run.pipeline);
            if (p)
                p.stopped = true;
        }
        this.controllers.get(runId)?.abort();
        return true;
    }
    /** Runs one role, either on a card or with a free request. Resolves when the role finishes. */
    async runRole(project, roleId, opts) {
        const role = loadRoles(project).find((r) => r.id === roleId || r.name === roleId);
        if (!role)
            throw new Error(`Unknown role: ${roleId}`);
        const config = loadConfig(project);
        const run = { id: randomBytes(4).toString('hex'), project, card: opts.card ?? null, role: role.id, status: 'running', startedAt: Date.now(), pipeline: opts.pipeline };
        this.runs.set(run.id, run);
        const controller = new AbortController();
        this.controllers.set(run.id, controller);
        this.emit('runs');
        const card = opts.card ? getCard(project, opts.card) : null;
        const prompt = card ? cardPrompt(role, card, opts.note) : String(opts.request ?? '').trim();
        this.event({ kind: 'run.start', title: card ? `${role.title} on ${card.id}: ${card.title}` : `${role.title}: ${clip(prompt, 160)}`, detail: clip(prompt, 4000) }, run);
        try {
            const sdk = await import('@anthropic-ai/claude-agent-sdk').catch(() => {
                throw new Error('Running roles from the dashboard needs @anthropic-ai/claude-agent-sdk. Reinstall devcrew without --omit=optional.');
            });
            const stream = sdk.query({
                prompt,
                options: {
                    cwd: project,
                    systemPrompt: { type: 'preset', preset: 'claude_code', append: `\n\n# Your role on this team\n\n${role.prompt}` },
                    settingSources: ['user', 'project', 'local'],
                    permissionMode: 'default',
                    ...(config.model && config.model !== 'inherit' ? { model: config.model } : {}),
                    mcpServers: {
                        devcrew: { type: 'stdio', command: process.execPath, args: [CLI_PATH, 'mcp'], env: { DEVCREW_PROJECT: project, DEVCREW_ROLE: role.id } },
                    },
                    canUseTool: this.policy(run, role, config.allowCommands),
                    abortController: controller,
                    env: { ...process.env, DEVCREW_ROLE: role.id, DEVCREW_RUN: run.id },
                },
            });
            for await (const msg of stream) {
                if (msg.type === 'assistant') {
                    for (const block of msg.message.content ?? []) {
                        if (block.type === 'text' && block.text?.trim() && !msg.parent_tool_use_id) {
                            this.event({ kind: 'response', title: clip(block.text, 200), detail: clip(block.text, 4000) }, run);
                        }
                        else if (block.type === 'tool_use') {
                            const t = describeTool(block.name, block.input);
                            this.event({ kind: EDIT_TOOLS.has(block.name) ? 'file.edit' : 'tool', tool: block.name, title: t.title, file: t.file, ok: true }, run);
                        }
                    }
                }
                else if (msg.type === 'result') {
                    run.turns = msg.num_turns;
                    run.cost = msg.total_cost_usd;
                    if (msg.subtype === 'success') {
                        run.result = msg.result;
                        run.status = 'done';
                    }
                    else {
                        run.status = 'failed';
                        run.error = (msg.errors ?? []).join('\n') || msg.subtype;
                    }
                }
            }
            if (run.status === 'running')
                run.status = controller.signal.aborted ? 'stopped' : 'done';
            if (run.status === 'failed' && /not logged in|\/login/i.test(run.error ?? '')) {
                run.error = 'Claude Code is not logged in for the dashboard. Run `claude` in a terminal and log in (or set ANTHROPIC_API_KEY), then restart devcrew serve.';
            }
        }
        catch (e) {
            run.status = controller.signal.aborted ? 'stopped' : 'failed';
            run.error = e instanceof Error ? e.message : String(e);
        }
        finally {
            run.endedAt = Date.now();
            this.controllers.delete(run.id);
            if (card && run.result) {
                try {
                    commentCard(project, card.id, role.id, run.result.slice(0, 8000));
                }
                catch { }
            }
            this.event({
                kind: 'run.end',
                ok: run.status === 'done',
                title: `${role.title} ${run.status}${run.cost ? ` · $${run.cost.toFixed(2)}` : ''}`,
                detail: clip(run.result ?? run.error ?? '', 4000),
            }, run);
            this.emit('runs');
        }
        return run;
    }
    /** The whole flow on one card: po → tech-lead → dev → qa, with dev/qa loops while QA fails. */
    async pipeline(project, cardId) {
        const config = loadConfig(project);
        const id = randomBytes(4).toString('hex');
        const state = { stopped: false };
        this.pipelines.set(id, state);
        const move = (status) => {
            try {
                updateCard(project, cardId, { status });
            }
            catch { }
        };
        try {
            const steps = config.pipeline;
            for (const roleId of steps) {
                if (state.stopped)
                    return;
                if (roleId === 'qa')
                    continue;
                if (roleId === 'dev')
                    move('doing');
                const run = await this.runRole(project, roleId, { card: cardId, pipeline: id });
                if (run.status !== 'done')
                    return;
                if (roleId === 'po')
                    move('todo');
            }
            if (!steps.includes('qa')) {
                move('review');
                return;
            }
            for (let attempt = 0; attempt <= config.maxFixLoops; attempt++) {
                if (state.stopped)
                    return;
                move('qa');
                const qa = await this.runRole(project, 'qa', { card: cardId, pipeline: id });
                if (qa.status !== 'done')
                    return;
                const verdict = /VERDICT:\s*(pass|fail)/gi;
                let last;
                for (const m of (qa.result ?? '').matchAll(verdict))
                    last = m[1].toLowerCase();
                if (last === 'pass') {
                    move('done');
                    return;
                }
                move('doing');
                if (attempt === config.maxFixLoops || !steps.includes('dev') || state.stopped)
                    return;
                const fix = await this.runRole(project, 'dev', { card: cardId, pipeline: id, note: 'QA did not pass this card. Read the latest QA comment on the card and fix every finding.' });
                if (fix.status !== 'done')
                    return;
            }
        }
        finally {
            this.pipelines.delete(id);
        }
    }
}
export function cardPrompt(role, card, note) {
    const lines = [
        `You are the ${role.title} of this project's team. Work on card ${card.id} from the devcrew board, doing your role's part only.`,
        '',
        `## ${card.id}: ${card.title}`,
        `Column: ${card.status}${card.assignee ? ` · Assignee: ${card.assignee}` : ''}`,
        '',
        card.description || '(no description)',
    ];
    if (card.acceptance.length)
        lines.push('', '### Acceptance criteria', ...card.acceptance.map((a) => `- ${a}`));
    if (card.comments.length) {
        lines.push('', '### Comments so far');
        for (const c of card.comments.slice(-12))
            lines.push(`**${c.author}** (${c.at}):`, c.text, '');
    }
    if (note)
        lines.push('', `**Note:** ${note}`);
    lines.push('', 'Your final reply is saved as a comment on the card by devcrew, so make it a complete, concise report of what you did and found. You do not need to call board_comment for it. devcrew moves the card between columns for this run.');
    return lines.join('\n');
}
