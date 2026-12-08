# devcrew

**A fixed dev team of agents (Product Owner, Tech Lead, Developer, QA) for Claude Code, Cursor and Kiro, with a local dashboard that shows everything they do.**

[![CI](https://github.com/wesleyribeirobarbosa/devcrew/actions/workflows/ci.yml/badge.svg)](https://github.com/wesleyribeirobarbosa/devcrew/actions/workflows/ci.yml)
![Node](https://img.shields.io/badge/node-%E2%89%A520-05f5ff)
![License](https://img.shields.io/badge/license-MIT-b6ff3b)

![The devcrew dashboard: the team, the board and the live feed from Claude Code, Cursor and Kiro](docs/dashboard.png)

You write the roles once. devcrew turns them into subagents in all three editors, gives them one shared board, and runs a local server that shows what every agent is doing, in every editor, as it happens. From the dashboard you can also run a role, or the whole flow, on a card.

- **One team, every editor.** `po`, `tech-lead`, `dev` and `qa` become subagents in Claude Code (`.claude/agents`), Cursor (`.cursor/agents`) and Kiro (`.kiro/agents`), generated from the same files in `.devcrew/roles`.
- **A shared board.** Cards with acceptance criteria and comments live in `.devcrew/board.json`. Agents read and write it through an MCP server, so a card the PO writes in Cursor is the same card the Developer picks up in Claude Code.
- **A live dashboard.** Editor hooks send each prompt, tool call, file edit and subagent start/stop to `http://127.0.0.1:4747`. You see which role is working, where, and on what.
- **Runs from the dashboard.** Start a role, or the whole flow (PO → Tech Lead → Dev → QA, with a fix loop while QA fails), on a card. Runs use the Claude Agent SDK, and anything outside a safe list waits for you to allow it.
- **Local only.** The server listens on 127.0.0.1, refuses other hosts and origins, and keeps its log in `~/.devcrew`.

## Quick start

Requires Node.js 20+.

```bash
npm install -g https://github.com/wesleyribeirobarbosa/devcrew/archive/refs/heads/main.tar.gz
```

```bash
cd your-project
devcrew init
```

```bash
devcrew serve --open
```

Restart Claude Code, Cursor and Kiro (or reopen the project) so they load the new hooks, agents and MCP server. Then ask for the team in any of them:

> Use the po agent to turn "players say the jump feels floaty on mobile" into cards, then have the tech-lead plan C-001.

Install devcrew globally: the editors start its MCP server with the `devcrew` command, so it has to stay on your PATH. Use the tarball URL above. Recent npm versions install `github:` specs globally as a link to a temporary folder, which breaks once npm cleans it.

## How it works

```mermaid
flowchart LR
  subgraph project[".devcrew/ in your project"]
    roles["roles/*.md"]
    board[("board.json")]
  end
  roles -- devcrew sync --> CC["Claude Code<br/>.claude/agents"]
  roles -- devcrew sync --> CU["Cursor<br/>.cursor/agents"]
  roles -- devcrew sync --> KI["Kiro<br/>.kiro/agents"]
  CC & CU & KI -- "MCP: board_*" --> board
  CC & CU & KI -- "hooks → .devcrew/hook.mjs" --> S["devcrew serve<br/>127.0.0.1:4747"]
  S -- "Agent SDK runs" --> board
  S <--> UI["Dashboard"]
```

| Piece | What it does |
| --- | --- |
| `.devcrew/roles/*.md` | The source of truth for each role: front matter (name, title, color, read-only, Kiro tools) and the role's prompt. |
| `devcrew sync` | Writes the editor files from the roles. Run it after you edit a role. |
| `.devcrew/hook.mjs` | A tiny hook every editor calls. It posts the event to the dashboard and gives up after about a second, so it never slows the editor. While the server is off, events wait in `~/.devcrew/spool.jsonl`. |
| `devcrew mcp` | The board as MCP tools: `board_list`, `board_get`, `board_create`, `board_update`, `board_comment`, `team_roles`. |
| `devcrew serve` | The dashboard, the event log and the runner. |

## The team

| Role | Agent | Owns | Changes code |
| --- | --- | --- | --- |
| Product Owner | `po` | What and why: cards, acceptance criteria, priorities | no |
| Tech Lead | `tech-lead` | How: plans, reviews, architecture, performance | no |
| Developer | `dev` | Implementation, tests, fixes | yes |
| QA Engineer | `qa` | Verification against acceptance criteria, regressions; ends with `VERDICT: pass` or `VERDICT: fail` | no |

The board has six columns: `backlog`, `todo`, `doing`, `review`, `qa` and `done`. The default flow:

1. The **po** turns a request into cards with acceptance criteria and moves the ready ones to `todo`.
2. The **tech-lead** comments a plan on the cards that need one.
3. The **dev** implements the card, runs the checks and moves it to `qa`.
4. The **qa** verifies each criterion. The card moves to `done`, or back to `doing` with the findings.

### Make the team yours

The roles are plain Markdown. Edit `.devcrew/roles/dev.md` to say "you build a Phaser game, run `npm run test:e2e` before handing over", or add a role:

```markdown
---
id: designer
name: designer
title: Game Designer
short: GD
color: "#ff5fa2"
description: Game designer. Use for level layouts, difficulty curves and balancing numbers.
readonly: true
kiro_tools: ["read", "web", "@devcrew"]
---
You are the Game Designer of this team. ...
```

Then run `devcrew sync`. `readonly: true` blocks file edits in Claude Code (`disallowedTools`), in Cursor (`readonly`) and in dashboard runs.

## Running roles from the dashboard

Open a card and press a role, or **Whole flow**. The run uses the [Claude Agent SDK](https://docs.claude.com/en/docs/agent-sdk/overview) inside your project with:

- the Claude Code system prompt, plus the role's prompt;
- your project's `CLAUDE.md`, settings and MCP servers;
- the card, its acceptance criteria and its latest comments as the task.

The final answer becomes a comment on the card, and devcrew moves the card between columns.

Authentication is the same as Claude Code's: log in once with `claude`, or set `ANTHROPIC_API_KEY`.

**Permissions.** These run without asking:

- reading and searching;
- the board tools;
- file edits inside the project, by roles that are not read-only;
- shell commands that match `allowCommands`.

Anything else (another command, a file outside the project, an unknown tool) shows an **Allow / Deny** banner in the dashboard. A request nobody answers is denied after 10 minutes.

`.devcrew/config.json` sets how runs behave:

```json
{
  "model": "claude-opus-5-5",
  "pipeline": ["po", "tech-lead", "dev", "qa"],
  "maxFixLoops": 2,
  "allowCommands": ["git status*", "git diff*", "npm test*", "npm run *", "npx vitest*"]
}
```

| Key | Meaning |
| --- | --- |
| `model` | Model for dashboard runs; `"inherit"` uses your Claude Code default. |
| `pipeline` | The roles a **Whole flow** run goes through, in order. |
| `maxFixLoops` | How many times QA can send a card back to the dev in one run. |
| `allowCommands` | Shell commands that run without asking. `*` is a wildcard, and chained commands must all match. |

Agent SDK runs bill like Claude Code usage. To skip that feature (it brings the SDK's native binary), install with `npm install -g --omit=optional https://github.com/wesleyribeirobarbosa/devcrew/archive/refs/heads/main.tar.gz`. The team, the board and the dashboard still work.

## What `devcrew init` writes

| File | Editor | Notes |
| --- | --- | --- |
| `.devcrew/roles/*.md`, `TEAM.md`, `config.json`, `board.json`, `hook.mjs` | all | Yours to edit and commit (`hook.mjs` is rewritten by sync). |
| `.claude/agents/<role>.md` | Claude Code | Generated. |
| `.claude/settings.json` | Claude Code | Async hooks merged in; your settings and hooks stay. |
| `.mcp.json` | Claude Code | Adds the `devcrew` server, keeps the others. |
| `CLAUDE.md` | Claude Code | Adds `@.devcrew/TEAM.md` inside a marked block. |
| `.cursor/agents/<role>.md`, `.cursor/rules/devcrew.mdc` | Cursor | Generated. |
| `.cursor/hooks.json`, `.cursor/mcp.json` | Cursor | Merged. |
| `.kiro/agents/<role>.md`, `.kiro/hooks/devcrew.json`, `.kiro/steering/devcrew.md` | Kiro | Generated. |
| `.kiro/settings/mcp.json` | Kiro | Merged. |

Generated files carry a `generated by devcrew` marker. A file without it is yours: devcrew skips it and tells you, unless you pass `--force`. Running `init` or `sync` again is safe, and it changes nothing when nothing changed. Use `--tools claude,cursor` to set up only some editors.

## Commands

```text
devcrew init [dir]     Add the team to a project and set up every editor
devcrew sync [dir]     Rewrite the editor files after editing .devcrew/roles or TEAM.md
devcrew serve          Start the dashboard (http://127.0.0.1:4747)
devcrew projects       List the projects the dashboard knows
devcrew mcp            Run the board MCP server (editors start this themselves)

--tools claude,cursor,kiro   Only these editors (default: all three)
--force                      Overwrite agent files that devcrew did not create
--port <n>                   Dashboard port (default 4747, or DEVCREW_PORT)
--open                       Open the dashboard in the browser
```

The dashboard follows every project where you ran `devcrew init`. A project that already has devcrew hooks also joins on its own when a session starts in it.

## Privacy

Hook events (prompts, tool names, commands, file paths and short summaries) go only to the server on your machine and are stored in `~/.devcrew/events.jsonl`. The log rotates at 10 MB. devcrew sends nothing anywhere else. Only dashboard runs talk to the Claude API, the same way Claude Code does.

## Development

```bash
git clone https://github.com/wesleyribeirobarbosa/devcrew && cd devcrew
npm install
npm test
```

```bash
npm run build && node dist/cli.js serve
```

Installs from GitHub use the compiled `dist/` in the repository, so commit it with your changes; CI fails when it is out of date. The dashboard is plain HTML, CSS and JS in `web/`, with no build step. The server, CLI and MCP server are TypeScript in `src/`. Templates for new projects are in `templates/`.

## License

[MIT](LICENSE) © Wesley Ribeiro Barbosa
