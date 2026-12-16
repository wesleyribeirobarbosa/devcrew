#!/usr/bin/env node
/**
 * Expande TEAM.md e prompts de papéis benchmark a partir de meta.json + docs/teams/*.md.
 * Uso: node scripts/enrich-team-templates.mjs
 */
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const KIND_DIR = join(ROOT, 'templates/teams/software-delivery/roles');

const KIND_FILES = {
  po: 'po.md',
  'tech-lead': 'tech-lead.md',
  designer: 'designer.md',
  dev: 'dev.md',
  security: 'security.md',
  qa: 'qa.md',
  coordinator: 'coordinator.md',
};

const EDIT_MAP = {
  po: { edits: 'no', owns: 'What and why: cards, acceptance criteria, priorities, scope' },
  'tech-lead': { edits: 'no', owns: 'How: plans, reviews, architecture, performance, risk' },
  designer: { edits: 'design docs only', owns: 'Look and feel: UI/UX, layouts, tokens, art specs' },
  dev: { edits: 'yes', owns: 'Implementation, tests, fixes' },
  security: { edits: 'reports only', owns: 'Security scans, audits, secure practices' },
  qa: { edits: 'no', owns: 'Verification against acceptance criteria, regressions' },
  coordinator: { edits: 'yes (small chores)', owns: 'Talks to the user, routes work, keeps the board' },
};

function splitFm(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
  if (!m) return { fm: '', body: text };
  return { fm: m[1], body: m[2].trim() };
}

function parseFm(fm) {
  const out = {};
  for (const line of fm.split('\n')) {
    const i = line.indexOf(':');
    if (i < 0) continue;
    const k = line.slice(0, i).trim();
    let v = line.slice(i + 1).trim();
    if (v.startsWith('"') && v.endsWith('"')) v = v.slice(1, -1);
    out[k] = v;
  }
  return out;
}

function kindBody(kind, title) {
  const src = readFileSync(join(KIND_DIR, KIND_FILES[kind]), 'utf8');
  let body = splitFm(src).body;
  const swap = [
    [/Product Owner/g, title],
    [/Tech Lead/g, title],
    [/Designer/g, title],
    [/Developer/g, title],
    [/Security Engineer/g, title],
    [/QA Engineer/g, title],
    [/Coordinator/g, title],
    [/\*\*Product Owner\*\*/g, `**${title}**`],
    [/\*\*Tech Lead\*\*/g, `**${title}**`],
    [/\*\*Designer\*\*/g, `**${title}**`],
    [/\*\*Developer\*\*/g, `**${title}**`],
    [/\*\*Security Engineer\*\*/g, `**${title}**`],
    [/\*\*QA Engineer\*\*/g, `**${title}**`],
  ];
  for (const [re, repl] of swap) body = body.replace(re, repl);
  return body;
}

function teamRouting(teamId) {
  const rows = {
    'product-design': [
      ['A question, an explanation, reading research or specs', 'nobody: Coordinator'],
      ['Discovery, user interviews, usability tests', '`ux-researcher`, then `design-lead`'],
      ['New screen, flow, or design-system change', '`product-designer` or `design-system`, then `ui-designer`, then `design-qa`'],
      ['Visual polish, typography, components', '`ui-designer`, then `design-qa`'],
      ['Scope or priorities unclear', '`design-lead` first, then roles below'],
      ['Design review or consistency check', '`design-lead` (and `design-qa` if shippable UI)'],
    ],
    'platform-sre': [
      ['A question or reading infra code', 'nobody: Coordinator'],
      ['New service, pipeline, or platform capability', '`platform-pm`, `platform-engineer`, then `qa`'],
      ['Reliability, SLO, incident, capacity', '`sre` to plan, `platform-engineer`, then `qa`'],
      ['Auth, secrets, dependencies, cloud IAM', '`platform-engineer`, then `security`, then `qa`'],
      ['Scope unclear', '`platform-pm` first'],
      ['Release or build verification', '`qa`'],
    ],
    'game-development': [
      ['A question or reading game code', 'nobody: Coordinator'],
      ['New mechanic, level, or feature slice', '`producer`, `game-designer`, then `game-dev`, then `qa`'],
      ['Art, sprites, UI, animation spec', '`game-art` first, then `game-dev`, then `qa`'],
      ['Scope or milestone unclear', '`producer` first'],
      ['Performance or build on target platform', '`game-dev`, `qa`'],
    ],
    'data-ml': [
      ['A question or reading notebooks/pipelines', 'nobody: Coordinator'],
      ['New dataset, feature, or model experiment', '`po`, `data-engineer`, `ml-engineer`, then `qa`'],
      ['Training, deployment, monitoring', '`ml-engineer`, `ml-ops`, then `qa`'],
      ['Data quality, lineage, governance', '`data-engineer`, then `qa`'],
      ['Scope unclear', '`po` first'],
    ],
  };
  return rows[teamId] ?? [];
}

function buildTeamMd(meta, roles) {
  const col = meta.columnOwners;
  const colLine = `\`backlog\` ${col.backlog}, \`todo\` ${col.todo}, \`doing\` ${col.doing}, \`review\` ${col.review}, \`qa\` ${col.qa}`;
  const agents = roles.map((r) => r.id).filter((id) => id !== 'coordinator').join('`, `');

  let table = '| Role | Agent | Owns | Edits code | Model level |\n| --- | --- | --- | --- | --- |\n';
  for (const r of roles) {
    const kind = meta.autoboard?.roleKinds?.[r.id] ?? 'po';
    const map = EDIT_MAP[kind] ?? EDIT_MAP.po;
    const level = r.model_level ?? 'balanced';
    table += `| ${r.title} | \`${r.id}\` | ${map.owns} | ${map.edits} | ${level} |\n`;
  }

  const routing = teamRouting(meta.id)
    .map(([task, call]) => `| ${task} | ${call} |`)
    .join('\n');

  return `# Development team (devcrew)

The **${meta.title}** team: one subagent per role in Claude Code, Cursor, Kiro, Codex and Antigravity (\`.devcrew/roles/\`). You, the main agent, are the **Coordinator**: you talk to the user, call the roles, keep the board and do small chores yourself. You are not a subagent.

${table}

## Choosing models

Levels: \`strong\` (most capable), \`balanced\` (mid-tier), \`light\` (fastest); pick the best match you have. If a call fails because of the model, scale down one step on the same role and retry: \`strong\` → \`balanced\` → \`light\` → omit the model parameter (session default); never cancel or skip the role for model reasons. With no model option, say the recommended level in one line once per task. Never wait for an answer and never refuse to run a role because of its model.

## Who to call: only the roles the task needs

| The task | Call |
| --- | --- |
| A typo, copy, config value, one-line fix | nobody, or the implementation role alone |
${routing}

- Call \`${col.backlog}\` when *what* to build is open, planning/review roles when *how* is open or risky, \`${col.qa}\` when visible behaviour changes, implementation roles for any code change beyond a line or two.
- Use these agents (\`${agents}\`), not generic subagents, so the board shows who did what. Call the fewest roles that cover the risk; in doubt, say which you skipped and why.
- When you call a role, pass the card id (for example \`C-123\`), one line of context and a file allowlist (or "no list: explore"): the rest lives on the card.
- Role replies are at most 8 lines; details go in the card as a comment. \`${col.qa}\` and security reviews add a findings table and end with \`VERDICT:\`.
- Batch fixes: one implementation pass and one review pass, not a round per finding. Reviews cover files changed since the last one.
- With no commits, \`isolation: "worktree"\` fails: run in place and say so; never commit for the user.

Benchmark accountability and references: ${meta.doc}.

## Board

Cards live in \`.devcrew/board.json\`, through the \`devcrew\` MCP tools (\`board_list\`, \`board_get\`, \`board_create\`, \`board_update\`, \`board_comment\`). Columns: \`backlog\`, \`todo\`, \`doing\`, \`review\`, \`qa\`, \`done\`.

The board moves on its own from the editors' hooks: any request that does work gets a card (questions and reading code do not), held by the role working on it or the column's owner (${colLine}). Your own work waits in \`review\` when your turn ends.

- Flow: **${col.backlog}** writes cards and criteria and ends in \`todo\`; planning roles plan there; **${col.doing}** implements; **${col.qa}** verifies each criterion.
- The last line of \`${col.qa}\` decides: \`VERDICT: pass\` moves the card to \`done\`, \`VERDICT: fail\` sends it back to \`doing\`.
- "cancel", "cancela" or "esquece" moves the card to \`cancelled\`. Mention a card id to continue that card.
- If the \`board_*\` tools are not available to you, return the findings in the summary table and the Coordinator records them on the card.
`;
}

const teamsDir = join(ROOT, 'templates/teams');
for (const teamId of readdirSync(teamsDir)) {
  if (teamId === 'software-delivery') continue;
  const dir = join(teamsDir, teamId);
  const meta = JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8'));
  const rolesDir = join(dir, 'roles');
  const roles = [];
  for (const id of meta.benchmarkRoles) {
    const file = join(rolesDir, `${id}.md`);
    const raw = readFileSync(file, 'utf8');
    const { fm, body } = splitFm(raw);
    const parsed = parseFm(fm);
    roles.push({ id, ...parsed });

    const kind = meta.autoboard?.roleKinds?.[id] ?? 'po';
    if (id === 'coordinator') {
      const coord = readFileSync(join(KIND_DIR, 'coordinator.md'), 'utf8');
      const coordBody = splitFm(coord).body.replace(
        /Product Owner, Tech Lead, Developer, Security, QA/g,
        roles
          .filter((r) => r.id !== 'coordinator')
          .map((r) => r.title)
          .join(', '),
      );
      writeFileSync(file, `---\n${fm}\n---\n${coordBody}\n`);
      continue;
    }
  if (body.length < 200) {
      const enriched = `${kindBody(kind, parsed.title)}\n\n## Team context\n\nRead ${meta.doc} for accountability and market references for this benchmark role.\n`;
      writeFileSync(file, `---\n${fm}\n---\n${enriched}`);
    }
  }
  writeFileSync(join(dir, 'TEAM.md'), buildTeamMd(meta, roles));
  console.log('updated', teamId);
}