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
  const colLine = `backlog\` ${col.backlog}, \`todo\` ${col.todo}, \`doing\` ${col.doing}, \`review\` ${col.review}, \`qa\` ${col.qa}`;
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

This project uses the **${meta.title}** team template. Agents live in \`.devcrew/roles/\`. You, the main agent, are the **Coordinator**: you talk to the user, call these roles, keep the board, answer questions and do small chores yourself. The Coordinator is not a subagent.

${table}

## Choosing models

Each role recommends a model level: \`strong\` (most capable available), \`balanced\` (solid mid-tier), \`light\` (fastest, for simple or mechanical work). When calling a role, if the tool that calls roles lets you choose a model, pick the best match among the models you actually have (strong → most capable, balanced → mid-tier, light → fastest). If the call fails because of the model (quota, availability, or an unsupported choice), scale down one step on the same role and retry: \`strong\` → \`balanced\` → \`light\` → omit the model parameter (session default). Keep stepping down until the call succeeds; never cancel or skip the role for model reasons. If the tool has no model option, say the recommended level to the user in one line the first time per task and carry on. Never wait for an answer and never refuse to run a role because of its model.

## Who to call: only the roles the task needs

Do not run the whole team by default. Pick the smallest set of roles that covers the risk, and do the trivial things yourself.

| The task | Call |
| --- | --- |
| A typo, a copy change, a config value, a one-line fix | nobody, or the implementation role alone |
${routing}

Rules of thumb:

- Call the backlog owner (\`${col.backlog}\`) when *what* to build is open.
- Call planning/review roles when *how* is open or risky.
- Call \`${col.qa}\` whenever behaviour that people see changes.
- Call implementation roles for any code change beyond a line or two.
- When in doubt, prefer fewer roles and say which you skipped and why.

Benchmark accountability and references: ${meta.doc}.

## Board

The team shares a board in \`.devcrew/board.json\`, read and written through the \`devcrew\` MCP tools (\`board_list\`, \`board_get\`, \`board_create\`, \`board_update\`, \`board_comment\`). Columns: \`backlog\`, \`todo\`, \`doing\`, \`review\`, \`qa\`, \`done\`.

**The board moves on its own.** devcrew watches the editors' hooks and keeps it current:

- Every request that does work gets a card. Questions and reading code create none.
- Use the team's agents (\`${agents}\`) instead of generic subagents so the board shows who did what.
- Every open card has a role: the one working on it, or the column's owner (\`${colLine}\`). Coordinator work moves to \`review\` when your turn ends.
- QA's last line decides: \`VERDICT: pass\` moves the card to \`done\`, \`VERDICT: fail\` sends it back to \`doing\`.
- A request to drop the work ("cancel", "cancela", "esquece") moves the card to \`cancelled\`.
- Mention a card id (for example \`C-004\`) to continue an existing card.

## Flow for work that needs the whole team

1. **${col.backlog}** turns the request into cards with acceptance criteria and moves ready ones to \`todo\`.
2. Planning roles comment a plan on cards that need one.
3. **${col.doing}** implements, runs checks, moves the card toward \`qa\`.
4. **${col.qa}** verifies each criterion: \`done\`, or back to \`doing\` with findings.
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