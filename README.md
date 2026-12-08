# devcrew

*[Leia em português](README.pt-BR.md)*

**A fixed dev team of agents (Product Owner, Tech Lead, Developer, QA) for Claude Code, Cursor and Kiro, with a local dashboard that watches everything they do.**

[![CI](https://github.com/wesleyribeirobarbosa/devcrew/actions/workflows/ci.yml/badge.svg)](https://github.com/wesleyribeirobarbosa/devcrew/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/wesleyribeirobarbosa/devcrew?color=ff5fa2)](https://github.com/wesleyribeirobarbosa/devcrew/releases/latest)
![Node](https://img.shields.io/badge/node-%E2%89%A520-05f5ff)
![License](https://img.shields.io/badge/license-MIT-b6ff3b)

![The devcrew dashboard: the team, the board and the live feed from Claude Code, Cursor and Kiro](docs/dashboard.png)

You write the roles once. devcrew turns them into subagents in all three editors, teaches them when each role is worth calling, gives them one shared board, and runs a local dashboard that shows what every agent is doing, in every editor, as it happens.

**devcrew never does the work.** It does not run agents, call models or edit code. Your editors do the work; devcrew sets them up, watches, and keeps the board in step.

- **One team, every editor.** `po`, `tech-lead`, `dev` and `qa` become subagents in Claude Code (`.claude/agents`), Cursor (`.cursor/agents`) and Kiro (`.kiro/agents`), generated from the same files in `.devcrew/roles`.
- **A board that runs itself.** Calling a role creates the card, each role moves it, QA's verdict finishes or rejects it, and "cancel" drops it, all from the editors' hooks. Agents add criteria and findings through an MCP server, so the same card follows the work from Cursor to Claude Code to Kiro.
- **A live dashboard.** Editor hooks send each prompt, tool call, file edit and subagent start/stop to `http://127.0.0.1:4747`. You see which role is working, where, and on what. When the main agent works alone (a question, a quick look), it shows up as the **Intern**.
- **The right roles, not all of them.** The team instructions tell the main agent to call only the roles a task needs: a typo needs nobody, a clear bug needs `dev` and `qa`, an unclear feature starts with the `po`.
- **Monitor only.** The dashboard has no buttons that start agents or change files.
- **Local only.** The server listens on 127.0.0.1, refuses other hosts and origins, and keeps its log in `~/.devcrew`.

## Quick start

Requires Node.js 20+.

```bash
npm install -g https://github.com/wesleyribeirobarbosa/devcrew/releases/latest/download/devcrew.tgz
```

```bash
cd your-project
devcrew init
```

```bash
devcrew serve --open
```

Restart Claude Code, Cursor and Kiro (or reopen the project) so they load the new hooks, agents and MCP server. Then work as usual. The main agent brings in the roles a task needs, or you name one:

> The jump feels floaty on mobile, fix it.
> *(a clear bug: the agent calls `dev`, then `qa`)*

> Use the po agent to turn "a daily challenge mode" into cards.

Install devcrew globally: the editors start its MCP server with the `devcrew` command, so it has to stay on your PATH. The URL above always points to the [latest release](https://github.com/wesleyribeirobarbosa/devcrew/releases/latest); run the same command to update, then `devcrew sync` in each project. (Avoid `npm install -g github:…`: recent npm versions install it as a link to a temporary folder that later disappears.)

### Any project, any setup

- **Not a Node.js project?** No problem. devcrew needs Node.js 20+ on your machine, not in the project: `init` only writes config files, so Python, Go, Rust, Unity or Godot repos work the same. Tell the roles your stack (for example "run `pytest` before handing over" in `dev.md` and `qa.md`).
- **Editor opened on a folder of repos?** Works too. The hook finds devcrew projects inside the opened folder, and the dashboard files each event under the repo whose files it touches.
- **Want to see every project, not only devcrew ones?** Run `devcrew watch`. Claude Code and Cursor activity in any folder then shows up on the dashboard (feed and sessions; the team and the board stay in devcrew projects). `devcrew watch --off` turns it off. Kiro has no user-level hooks, so Kiro is watched in projects with `devcrew init`.
- **The editors run the hooks, so `node` must be on the PATH they see.** If you use nvm and start Cursor or Kiro from a desktop icon, install Node.js system-wide or start the editor from a terminal.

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
  S -- "moves cards (auto)" --> board
  S <--> UI["Dashboard"]
```

| Piece | What it does |
| --- | --- |
| `.devcrew/roles/*.md` | The source of truth for each role: front matter (name, title, color, read-only, Kiro tools) and the role's prompt. |
| `devcrew sync` | Writes the editor files from the roles. Run it after you edit a role. |
| `.devcrew/hook.mjs` | A tiny hook every editor calls. It posts the event to the dashboard and gives up after about a second, so it never slows the editor. While the server is off, events wait in `~/.devcrew/spool.jsonl`. |
| `devcrew mcp` | The board as MCP tools: `board_list`, `board_get`, `board_create`, `board_update`, `board_comment`, `team_roles`. |
| `devcrew serve` | The dashboard, the event log and the automatic board. It never runs agents or touches code. |

## The team

| Role | Agent | Owns | Changes code |
| --- | --- | --- | --- |
| Product Owner | `po` | What and why: cards, acceptance criteria, priorities | no |
| Tech Lead | `tech-lead` | How: plans, reviews, architecture, performance | no |
| Developer | `dev` | Implementation, tests, fixes | yes |
| QA Engineer | `qa` | Verification against acceptance criteria, regressions; ends with `VERDICT: pass` or `VERDICT: fail` | no |
| Intern | (main agent) | Questions, explanations, small chores with no team role involved. Shown on the dashboard, not a subagent. | — |

### Who gets called

The team instructions (`.devcrew/TEAM.md`, loaded by every editor) tell the main agent to pick the smallest set of roles that covers the risk:

| The task | Roles |
| --- | --- |
| A question, reading code | none (the Intern) |
| A typo, copy or config change, one-line fix | none, or `dev` |
| A clear bug | `dev` → `qa` |
| A bug with an unknown cause | `tech-lead` → `dev` → `qa` |
| A small, well-defined feature | `dev` → `qa` |
| A feature whose scope is unclear | `po` first, then what it needs |
| Architecture, performance, data, saves, security | `tech-lead` plan → `dev` → `tech-lead` review → `qa` |
| A big feature or an idea | `po` splits it into cards, each card on its own |

The `po` is called when *what* to build is open, the `tech-lead` when *how* is open or risky, the `qa` whenever behaviour people see changes. Edit the table in `TEAM.md` to change the rules for your project.

### The board runs itself

The board has columns `backlog`, `todo`, `doing`, `review`, `qa` and `done`, plus `cancelled` (shown struck through under done). The dashboard moves cards from the editors' hooks, so nobody has to remember to:

| What happens in the editor | On the board |
| --- | --- |
| A team role starts and the session has no open card | A card is created, titled with the user's request |
| `po` starts / finishes | `backlog` / `todo` |
| `tech-lead` starts | `todo` to plan, or `review` when development already happened |
| `dev` starts / finishes | `doing` / `review` |
| `qa` starts | `qa` |
| `qa` ends with `VERDICT: pass` | `done` |
| `qa` ends with `VERDICT: fail` | back to `doing`, rejection counted, findings added as a comment |
| The turn ends with work handed over and no QA | `done` |
| The user says "cancel", "cancela", "esquece"… | `cancelled` |
| A prompt mentions a card id like `C-004` | that card is picked up instead of a new one |
| A Kiro spec task starts / finishes | `doing` / `done` |

Every move is kept in the card's history with who caused it. Questions and chores the Intern handles create no card. Agents still use the board tools to write acceptance criteria, plans and findings, and can move cards themselves.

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

Then run `devcrew sync`. `readonly: true` blocks file edits in Claude Code (`disallowedTools`) and in Cursor (`readonly`); in Kiro, leave `write` out of `kiro_tools`.

## What `devcrew init` writes

| File | Editor | Notes |
| --- | --- | --- |
| `.devcrew/roles/*.md`, `TEAM.md`, `config.json`, `board.json`, `hook.mjs`, `templates.json` | all | Yours to edit and commit. `sync` updates the role files and `TEAM.md` you have not edited to the installed devcrew's version, keeps the ones you edited, and adds new roles. `config.json` can set the project's display `name`. |
| `.claude/agents/<role>.md` | Claude Code | Generated. |
| `.claude/settings.json` | Claude Code | Async hooks merged in; your settings and hooks stay. |
| `.mcp.json` | Claude Code | Adds the `devcrew` server, keeps the others. |
| `CLAUDE.md` | Claude Code | Adds `@.devcrew/TEAM.md` inside a marked block. |
| `.cursor/agents/<role>.md`, `.cursor/rules/devcrew.mdc` | Cursor | Generated. |
| `~/.cursor/hooks.json` | Cursor | One user-level hook for all projects. Recent Cursor versions only run project hooks in trusted folders; user hooks always run. The hook stays silent outside devcrew projects unless `devcrew watch` is on. |
| `.cursor/mcp.json` | Cursor | Merged. |
| `.kiro/agents/<role>.md`, `.kiro/hooks/devcrew.json`, `.kiro/steering/devcrew.md` | Kiro | Generated. |
| `.kiro/settings/mcp.json` | Kiro | Merged. |

Generated files carry a `generated by devcrew` marker. A file without it is yours: devcrew skips it and tells you, unless you pass `--force`. Running `init` or `sync` again is safe, and it changes nothing when nothing changed. Use `--tools claude,cursor` to set up only some editors.

## The dashboard

- **Every project at once.** It opens on **All**: the live feed, the sessions and the board show every project, each with its own colour and name tag. A project with a turn in progress glows at the top. Click a project to see only that one; click it again to go back to all.
- **Plan usage and models per editor, at a glance.** One compact line per editor: it glows while in use, with its current model and small bars for the plan's limits. Click it for the details: each limit with its reset date, and the models that ran in the last 24 hours with their tokens. Only editors used in the last 24 hours show up, and the live feed offers per-editor filters only when more than one is in use. Each session and each card show their models too.

| Editor | Limit | Models and tokens |
| --- | --- | --- |
| Claude Code | 5-hour window and week: saved by the Claude desktop app as you use it, or sent by `devcrew statusline` when you use Claude Code in a terminal (Pro and Max sign-ins). The freshest wins | Read from the session transcript, subagents included |
| Cursor | Not on your machine: Cursor keeps plan usage on its servers (cursor.com/dashboard) | From the hooks, with tokens for each response |
| Kiro | Credits used, limit and reset date, read from Kiro's own settings file | The model picked in Kiro |

devcrew reads these from files the editors already keep. It never signs in anywhere and never sends them out.

## Commands

```text
devcrew init [dir]     Add the team to a project and set up every editor
devcrew sync [dir]     Rewrite the editor files (after editing a role, or updating devcrew)
devcrew serve          Start the dashboard (http://127.0.0.1:4747)
devcrew watch [--off]  Also show Claude Code and Cursor activity in every other project
devcrew statusline [--off]  Send Claude Code's plan limits (5-hour window, week) to the dashboard
devcrew projects       List the projects the dashboard knows
devcrew mcp            Run the board MCP server (editors start this themselves)

--tools claude,cursor,kiro   Only these editors (default: all three)
--force                      Overwrite agent files that devcrew did not create
--port <n>                   Dashboard port (default 4747, or DEVCREW_PORT)
--open                       Open the dashboard in the browser
```

The dashboard follows every project where you ran `devcrew init`. A project that already has devcrew hooks also joins on its own when a session starts in it.

## Privacy

Hook events (prompts, tool names, commands, file paths and short summaries) from devcrew projects (or from every project, with `devcrew watch`) go only to the server on your machine and are stored in `~/.devcrew/events.jsonl`. The log rotates at 10 MB. devcrew makes no network calls of its own and never calls a model.

## Releases

Every change that ships gets a release: bump `version` in `package.json`, add the entry to [CHANGELOG.md](CHANGELOG.md), commit, then tag it:

```bash
git tag v0.2.0 && git push origin v0.2.0
```

The release workflow runs the tests, checks the tag matches `package.json`, and publishes the release with its changelog entry and `devcrew.tgz`.

## Development

```bash
git clone https://github.com/wesleyribeirobarbosa/devcrew && cd devcrew
npm install
npm test
```

```bash
npm run build && node dist/cli.js serve
```

The repository keeps the compiled `dist/`, so commit it with your changes; CI fails when it is out of date. The dashboard is plain HTML, CSS and JS in `web/`, with no build step. The server, CLI and MCP server are TypeScript in `src/`. Templates for new projects are in `templates/`.

## License

[MIT](LICENSE) © Wesley Ribeiro Barbosa
