# devcrew

*[Leia em português](docs/README.pt-BR.md)*

**Agent teams for Claude Code, Grok Build (formerly Cursor), Kiro, Codex and Antigravity — five official templates (software, product design, platform/SRE, games, data/ML) or custom panels, a self-moving board, panel hub and a local dashboard that watches everything they do.**

[![CI](https://github.com/wesleyribeirobarbosa/devcrew/actions/workflows/ci.yml/badge.svg)](https://github.com/wesleyribeirobarbosa/devcrew/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/wesleyribeirobarbosa/devcrew?color=ff5fa2)](https://github.com/wesleyribeirobarbosa/devcrew/releases/latest)
![Node](https://img.shields.io/badge/node-%E2%89%A520-05f5ff)
![License](https://img.shields.io/badge/license-MIT-b6ff3b)

![devcrew hub: my projects inbox, team panel cards with board heatmap, and activity summary (sample data)](https://cdn.jsdelivr.net/npm/@bytecode.std/devcrew/docs/hub-demo.png)

![devcrew demo: three projects at once, Claude Code, Grok Build and Kiro working, cards moving through the board, QA rejecting and then passing a card](https://cdn.jsdelivr.net/npm/@bytecode.std/devcrew/docs/demo.gif)

<sub>Hub illustration (`?hub-demo` on localhost). Demo GIF: three projects, three editors, cards on the board, plan usage, and card details. After the splash, the live dashboard opens the [panel hub](docs/hub.md) (0.13+) to organize repos into teams.</sub>

You write the roles once. devcrew turns them into subagents in all five editors, teaches them when each role is worth calling, gives them one shared board, and runs a local dashboard that shows what every agent is doing, in every editor, as it happens.

**devcrew never does the work.** It does not run agents, call models or edit code. Your editors do the work; devcrew sets them up, watches, and keeps the board in step.

- **Pick a team shape, one sync everywhere.** Five templates ship with benchmark roles — default **`software-delivery`** (`po`, `tech-lead`, `designer`, `dev`, `security`, `qa`); also **`product-design`**, **`platform-sre`**, **`game-development`**, **`data-ml`**, or a **custom** panel. `devcrew init --team game-development .` (or choose a template on the hub). Roles become subagents in all editors (`.claude/agents`, `.cursor/agents`, `.kiro/agents`, `.codex/agents`, `.agents/agents`) from `.devcrew/roles`. Full role list: [docs/teams/README.md](docs/teams/README.md).
- **A board that runs itself.** Calling a role creates the card, each role moves it, QA's verdict finishes or rejects it, and "cancel" drops it, all from the editors' hooks. Agents add criteria and findings through an MCP server, so the same card follows the work from one editor to another.
- **A live dashboard.** Editor hooks send each prompt, tool call, file edit and subagent start/stop to `http://127.0.0.1:4747`. You see every project at once, which role is working, where, on what and with which model, and how close each editor is to its plan's limit. The main agent shows up as the **Coordinator**: it talks to you, calls the roles and keeps the board, and lights up when it works alone (a question, a quick look).
- **The right roles, not all of them.** The team instructions tell the main agent to call only the roles a task needs: a typo needs nobody, a clear bug needs `dev` and `qa`, an unclear feature starts with the `po`.
- **Monitor only.** The dashboard has no buttons that start agents or change your code. Besides archiving or removing a project from its view, it only edits your team: **Settings > Roles** changes `.devcrew/roles/*.md` and runs `devcrew sync`.
- **Local only.** The server listens on 127.0.0.1, refuses other hosts and origins, and keeps its log in `~/.devcrew`.

## Quick start

Requires Node.js 20+.

```bash
npm install -g @bytecode.std/devcrew
```

**Alternative (GitHub release tarball):** if the npm registry is unreachable or you need a specific release asset:

```bash
npm install -g https://github.com/wesleyribeirobarbosa/devcrew/releases/latest/download/devcrew.tgz
```

```bash
cd your-project
devcrew init
```

Restart Claude Code, Grok Build, Kiro, Codex and Antigravity (or reopen the project) so they load the new hooks, agents and MCP server. Then work as usual. Open the dashboard at http://127.0.0.1:4747.

**The dashboard runs on its own.** Nobody needs to run `devcrew serve` or keep a terminal open: `devcrew init`, every editor (through the devcrew MCP server) and every hook start it in the background when it is not running, and events wait in a spool meanwhile. After an update, the first of them replaces the older version that is still running. Its log is `~/.devcrew/serve.log`; `devcrew status` and `devcrew stop` are there if you want them, and `DEVCREW_NO_AUTOSTART=1` turns starting on its own off. The main agent brings in the roles a task needs, or you name one:

> The jump feels floaty on mobile, fix it.
> *(a clear bug: the agent calls `dev`, then `qa`)*

> Use the po agent to turn "a daily challenge mode" into cards.

Install devcrew globally: the editors start its MCP server with the `devcrew` command, so it has to stay on your PATH. To update after an npm install, run `devcrew update` (it installs the latest version from the [npm registry](https://www.npmjs.com/package/@bytecode.std/devcrew), syncs every project and restarts the dashboard). You can also run `npm install -g @bytecode.std/devcrew@latest` by hand. `devcrew sync --all` only rewrites editor files. (Avoid `npm install -g github:…`: recent npm versions install it as a link to a temporary folder that later disappears.)

Tarball installs from [GitHub releases](https://github.com/wesleyribeirobarbosa/devcrew/releases/latest) still work; set `DEVCREW_UPDATE_TARBALL=1` or point `DEVCREW_UPDATE_URL` at the GitHub releases API if you want `devcrew update` to keep using the release tarball instead of npm.

### Migrating from the GitHub tarball

If you previously installed with `npm install -g` and a release `.tgz` URL, switch to the npm package (recommended). Your projects (`.devcrew/`, boards, roles) and `~/.devcrew` stay as they are; only the global CLI binary changes.

```bash
npm uninstall -g devcrew
npm install -g @bytecode.std/devcrew
devcrew --version
```

If `npm uninstall -g devcrew` does not remove the command, also run `npm uninstall -g @bytecode.std/devcrew`, then install again. On nvm, if `devcrew` is still on your PATH, remove the stale symlink under your Node prefix (for example `~/.nvm/versions/node/<version>/bin/devcrew`) and run `npm install -g @bytecode.std/devcrew` once more.

Optionally refresh every project’s editor files from the new install:

```bash
devcrew sync --all
```

Then restart your editors. From now on, use `devcrew update` or `npm install -g @bytecode.std/devcrew@latest` instead of the release tarball.

To remove devcrew from every project and your machine, run `devcrew uninstall` (see [Uninstall](#uninstall)).

### Any project, any setup

- **Not a Node.js project?** No problem. devcrew needs Node.js 20+ on your machine, not in the project: `init` only writes config files, so Python, Go, Rust, Unity or Godot repos work the same. Tell the roles your stack (for example "run `pytest` before handing over" in `dev.md` and `qa.md`).
- **Editor opened on a folder of repos?** Works too. The hook finds devcrew projects inside the opened folder, and the dashboard files each event under the repo whose files it touches.
- **Want to see every project, not only devcrew ones?** Run `devcrew watch`. Claude Code, Grok Build, Codex and Antigravity activity in any folder then shows up on the dashboard (feed and sessions; the team and the board stay in devcrew projects). `watch` adds user-level hooks in `~/.claude/settings.json`, `~/.cursor/hooks.json`, `~/.codex/hooks.json` and `~/.gemini/config/hooks.json` (Codex asks you to review the new hook in `/hooks`). `devcrew watch --off` turns it off. Kiro has no user-level hooks, so Kiro is watched in projects with `devcrew init`.
- **The editors run the hooks, so `node` must be on the PATH they see.** If you use nvm and start an editor from a desktop icon, install Node.js system-wide or start the editor from a terminal.

## How it works

```mermaid
flowchart LR
  subgraph project[".devcrew/ in your project"]
    roles["roles/*.md"]
    board[("board.json")]
  end
  roles -- devcrew sync --> CC["Claude Code<br/>.claude/agents"]
  roles -- devcrew sync --> CU["Grok Build<br/>.cursor/agents"]
  roles -- devcrew sync --> KI["Kiro<br/>.kiro/agents"]
  roles -- devcrew sync --> CX["Codex<br/>.codex/agents"]
  roles -- devcrew sync --> AG["Antigravity<br/>.agents/agents"]
  CC & CU & KI & CX & AG -- "MCP: board_*" --> board
  CC & CU & KI & CX & AG -- "hooks → .devcrew/hook.mjs" --> S["devcrew serve<br/>127.0.0.1:4747"]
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

Five roles are subagents in every editor; the sixth, the Coordinator, is the main agent itself. Each role knows what it owns, what it never does, and whom it hands over to.

| Role | Agent | Model level | Owns | Changes code | Steps in when | Hands over |
| --- | --- | --- | --- | --- | --- | --- |
| Product Owner | `po` | balanced | What and why: cards, acceptance criteria, priorities, scope | no | *What* to build is open: a new feature, an idea, a vague request, a priority call | Cards in `todo` with acceptance criteria |
| Tech Lead | `tech-lead` | strong | How: plans, reviews, architecture, performance, risk | no | *How* is open or risky: architecture, performance, data, saves, security, many files, a bug with an unknown cause; or a diff to review | A plan on the card, or review findings |
| Designer | `designer` | strong | Look and feel: UI/UX, layouts, responsive rules, design tokens, game art and asset specs | design docs only | **Before** any screen, interface, layout or visual asset is built or changed: web and app UI, dashboards, game HUDs and menus, models, sprites, tilesets, animations | A design spec on the card (and in `docs/design/`), handed to `dev` |
| Developer | `dev` | balanced | Implementation, tests, fixes | yes | Any code change beyond a line or two: a card, a bug, QA or review findings | The change, with tests run, in `review` |
| Security Engineer | `security` | strong | Vulnerability scans and audits (code, dependencies, secrets, servers, CI), security reviews, secure practices | reports only | Anything about security: an audit or scan, a change to auth, permissions, input, secrets, dependencies or infrastructure | Findings by severity on the card, a card per fix for `dev`, and `VERDICT: pass` or `VERDICT: fail` (back to `dev`) |
| QA Engineer | `qa` | strong | Verification against the acceptance criteria, regressions | no | Behaviour people see changed: after `dev`, before a release | `VERDICT: pass` (card done) or `VERDICT: fail` (back to `dev` with findings) |
| Coordinator | (main agent) | (none, you pick) | Talking to you, calling the team's roles, keeping the board, questions, explanations, one-line chores | small things | Always: it decides which roles a request needs, and answers or fixes small things alone | The request routed to the right roles; nothing on the board for a question |

The Coordinator is not a subagent: it is how the dashboard shows the main agent, which orchestrates the other roles and works on its own for small things, so a question still lights something up.

### Models and credits

Each role recommends a model level: `strong` (most capable available; deep reasoning, strict validation), `balanced` (solid mid-tier; most execution work) or `light` (fast and cheap; mechanical work). Levels are advice only: **devcrew never forces a model**, never writes model names into generated agent files, and a missing “strong” model must not block Tech Lead, Security, QA or Designer.

**Scale-down when the recommended model is missing.** Where the editor lets the Coordinator pick a model per role call (Claude Code, Grok Build/Cursor), it:

1. Picks the best match among the models you actually have for that level.
2. If the call fails (quota, plan limits, availability, or an unsupported choice), scales down one step and retries the **same** role: `strong` → `balanced` → `light` → omit the model (session default).
3. Keeps stepping down until the call succeeds. It never cancels or skips the role for model reasons, and never waits for you to pick a model.

Where the tool has no model option (Kiro), or the editor owns the model itself (Codex has no `model` key on roles; Antigravity drops `model`), the level stays advice and the session model is used. The dashboard's "Models per stage" shows what was actually used.

### Who gets called

The team instructions (`.devcrew/TEAM.md`, loaded by every editor) tell the main agent to pick the smallest set of roles that covers the risk:

| The task | Roles |
| --- | --- |
| A question, reading code | none (the Coordinator) |
| A typo, copy or config change, one-line fix | none, or `dev` |
| A clear bug | `dev` → `qa` |
| A bug with an unknown cause | `tech-lead` → `dev` → `qa` |
| A small, well-defined feature | `dev` → `qa` |
| A feature whose scope is unclear | `po` first, then what it needs |
| Architecture, performance, data, saves | `tech-lead` plan → `dev` → `tech-lead` review → `qa` |
| Auth, permissions, input, secrets, dependencies, infrastructure | `dev` → `security` review → `qa` |
| A security audit, vulnerability scan or hardening review | `security`, then a `dev` card per fix |
| A big feature or an idea | `po` splits it into cards, each card on its own |

The `po` is called when *what* to build is open, the `tech-lead` when *how* is open or risky, the `qa` whenever behaviour people see changes. Edit the table in `TEAM.md` to change the rules for your project.

### The board runs itself

The board has columns `backlog`, `todo`, `doing`, `review`, `qa` and `done`, plus `cancelled` (shown struck through under done). The dashboard moves cards from the editors' hooks, so nobody has to remember to:

| What happens in the editor | On the board |
| --- | --- |
| A team role starts, the main agent edits files, or a generic subagent works (not the ones that only look around, like Explore) and the session has no open card | A card is created, titled with the user's request |
| The main agent's own work ends with the turn | `review` (waiting for you); the next turn that does more takes it back to `doing`, one that does not closes it |
| `po` starts / finishes | `backlog` / `todo` |
| `tech-lead` starts | `todo` to plan, or `review` when development already happened |
| `dev` starts / finishes | `doing` / `review` |
| `security` starts / ends | `doing` for an audit, `review` for a change; `VERDICT: fail` sends it back to `dev` with the findings |
| `qa` starts | `qa` |
| `qa` ends with `VERDICT: pass` | `done` |
| `qa` ends with `VERDICT: fail` | back to `doing`, rejection counted, findings added as a comment |
| The turn ends with work handed over and no QA | `done` |
| The user says "cancel", "cancela", "esquece"… | `cancelled` |
| A prompt mentions a card id like `C-004` | that card is picked up instead of a new one |
| A Kiro spec task starts / finishes | `doing` / `done` |

Kiro reports a subagent's start through a `PreToolUse` hook on the tool that runs it, and its finish when that tool returns, so the subagent's own tool calls count for its role. Projects whose Kiro hooks predate this (run `devcrew sync` to update them) only report the finish, and then the start and finish are applied together. Every open card always has a role: the one working on it, or the column's owner (`backlog` po, `todo` tech-lead, `doing` dev, `review` tech-lead, `qa` qa) when a card is created or moved without one.

Every move is kept in the card's history with who caused it. Questions and reading code create no card. Agents still use the board tools to write acceptance criteria, plans and findings, and can move cards themselves.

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

Then run `devcrew sync`. `readonly: true` blocks file edits in Claude Code (`disallowedTools`) and in Grok Build (`readonly`); in Kiro, leave `write` out of `kiro_tools`.

### Settings: edit the team from the dashboard

The gear in the top bar opens **Settings**. Its **Roles** tab lists the roles of a project (pick it at the top) with their colour, short code, access and model level. Click a role to edit its title, short code, colour, description, model level, read-only access, Kiro tools and prompt, then **Save**. **+ New role** creates one, **Delete** removes one (the Coordinator can be edited, not deleted), and **Sync editors** runs `devcrew sync` for that project and lists the files it changed. Restart the editors afterwards. It writes exactly the files you would edit by hand, `.devcrew/roles/*.md`, and refuses ids, colours and tools that `devcrew sync` would not accept. Only the dashboard page itself can call it: the requests need a header other web pages cannot send.

## What `devcrew init` writes

**Your folders are safe.** devcrew only adds its own files and merges its entries into shared ones. It never deletes a file or a folder in `.claude`, `.cursor` or `.kiro`, never touches your own agents, rules, commands, steering, specs or hooks, and keeps every setting, hook and MCP server you already have when it merges `settings.json` and the `mcp.json` files. A file of yours with the same name as one of devcrew's is skipped (and reported); with `--force` it is replaced, and yours is kept next to it as `.bak`. A JSON file it cannot read is left alone. Only `devcrew uninstall` deletes anything, and only what devcrew created (see [Uninstall](#uninstall)).

| File | Editor | Notes |
| --- | --- | --- |
| `.devcrew/roles/*.md`, `TEAM.md`, `config.json`, `board.json`, `hook.mjs`, `templates.json` | all | Yours to edit and commit. `sync` updates the role files and `TEAM.md` you have not edited to the installed devcrew's version, keeps the ones you edited, and adds new roles. `config.json` can set the project's display `name`. |
| `.claude/agents/<role>.md` | Claude Code | Generated. |
| `.claude/settings.json` | Claude Code | Async hooks merged in; your settings and hooks stay. |
| `.mcp.json` | Claude Code | Adds the `devcrew` server, keeps the others. |
| `CLAUDE.md` | Claude Code | Adds `@.devcrew/TEAM.md` inside a marked block. |
| `.cursor/agents/<role>.md`, `.cursor/rules/devcrew.mdc` | Grok Build | Generated. |
| `~/.cursor/hooks.json` | Grok Build | One user-level hook for all projects. Recent Grok Build versions only run project hooks in trusted folders; user hooks always run. The hook stays silent outside devcrew projects unless `devcrew watch` is on. |
| `.cursor/mcp.json` | Grok Build | Merged. |
| `.kiro/agents/<role>.md`, `.kiro/hooks/devcrew.json`, `.kiro/steering/devcrew.md` | Kiro | Generated. |
| `.kiro/settings/mcp.json` | Kiro | Merged. |
| `.codex/agents/<role>.toml` | Codex | Generated: one custom agent per role. |
| `.codex/hooks.json` | Codex | Hooks merged in; your own hooks stay. |
| `.codex/config.toml` | Codex | The devcrew MCP server, inside a `# devcrew:start` / `# devcrew:end` section. The rest of the file is never touched. |
| `AGENTS.md` | Codex and Antigravity | The team instructions, in one marked block shared by both. Your text stays. |
| `.agents/agents/<role>.md` | Antigravity | Generated: one subagent per role. |
| `.agents/hooks.json` | Antigravity | Hooks added under the key `devcrew`; your own hooks stay. |
| `~/.gemini/config/mcp_config.json` | Antigravity | Antigravity has only a global MCP config, so devcrew adds one `devcrew` entry there. |

Generated files carry a `generated by devcrew` marker. A file without it is yours: devcrew skips it and tells you, unless you pass `--force`. Running `init` or `sync` again is safe, and it changes nothing when nothing changed. Use `--tools claude,cursor` to set up only some editors (`claude`, `cursor`, `kiro`, `codex`, `antigravity`). `devcrew uninstall` removes exactly these files, blocks and entries, and nothing else. See [Codex and Antigravity](#codex-and-antigravity) and [Windows, WSL, Linux and macOS](#windows-wsl-linux-and-macos).

## Codex and Antigravity
`devcrew init` and `devcrew sync` set up both by default (see [What `devcrew init` writes](#what-devcrew-init-writes)). What the dashboard gets from each editor:
| | Claude Code | Grok Build | Kiro | Codex | Antigravity |
| --- | --- | --- | --- | --- | --- |
| Prompts, tool calls, file edits | yes | yes | yes | yes (`apply_patch` shows as a file edit) | yes |
| Subagent start and stop, with QA and Security verdicts | yes | yes | yes | yes | yes (see below) |
| Models | yes | yes | yes | yes | yes |
| Tokens | yes | yes | no | yes, from Codex's session files | yes, from the conversation transcripts |
| Plan limits | yes | no | yes | yes | no |
| Waiting for approval | yes | no | no | yes | no |
| Session end | yes | yes | yes | yes | no: sessions end when idle |
**Codex.**
- Codex loads project hooks and config only in trusted projects. Trust the project when Codex asks, then review the devcrew hooks in `/hooks`.
- The hook runs as `node .devcrew/hook.mjs codex`, a relative path, so start Codex at the project root.
- Codex has no per-agent read-only mode. Read-only roles get an instruction not to modify files, and nothing enforces it.
- Role files have no `model` key, so Codex keeps the model you chose.
- The approval prompt shows as "waiting for approval" on the dashboard. The hook prints nothing, so Codex asks as usual.
**Antigravity** (IDE, App and CLI).
- devcrew never registers a `PreToolUse` hook for it: Antigravity blocks a tool call when that hook answers without a decision.
- It has no approval event and no session-end event.
- It has only a global MCP config. devcrew adds one `devcrew` entry to `~/.gemini/config/mcp_config.json` (`DEVCREW_GEMINI_HOME` changes the folder) and uninstall removes it. Because that server is global, the board tools accept an optional `project` argument (your workspace path), used only when the server did not start inside a devcrew project.
- Subagents run as separate conversations. devcrew takes their role from `invoke_subagent` and their final reply, including the QA or Security verdict, from their last `send_message` to the main agent.
- Role files drop `model`. Read-only roles get no write tools.
- It reports no plan limits. The dashboard shows models and tokens only.
## Windows, WSL, Linux and macOS
The dashboard runs where devcrew is installed, on `127.0.0.1:4747`. Editors on another OS can report to it.
- **Windows editor, devcrew in WSL.** Windows reaches WSL on `127.0.0.1:4747`, and the other way around. Inside WSL, `devcrew serve` and `devcrew status` print the URL Windows can use.
- **Paths.** Paths in another OS's form (`C:\Users\x`, `/mnt/c/...`, `\\wsl.localhost\<distro>\...`) are translated to the form of the machine that runs the dashboard. A project seen in two forms is one project.
- **`node`.** The hook needs `node` on the PATH of the editor's own OS. A Windows editor needs Node.js installed on Windows.
- **`devcrew` for MCP.** The editor starts the MCP server with the `devcrew` command, so devcrew must also be installed on the editor's OS: on Windows, run `npm install -g` there too. From WSL, devcrew also writes a `wsl.exe` MCP entry into the Windows Antigravity profiles that have a `.gemini` folder, so Windows Antigravity can use the WSL install.
- **Offline hooks.** When a Windows hook cannot reach the dashboard, it keeps the events in a spool in the Windows home. A dashboard in WSL picks them up from there.
- **WSL must be running** for a dashboard inside it to receive events.
- **Dual-environment hub (WSL ↔ Windows).** When the other OS’s `~/.devcrew` is reachable, the hub shows both: filter **All / primary / peer**, open peer panels in **read-only** mode. See [docs/ambientes-wsl-windows.md](docs/ambientes-wsl-windows.md) (PT).
Linux and macOS need nothing extra.
## Panels and team templates

After the splash you always land on the **panel hub** ([guide](docs/hub.md), PT). From there:

| Step | What you do |
| --- | --- |
| Inbox | **My projects** lists repos with no team yet — drag each chip onto a team card below. |
| New team | **New team** → pick a template → office preview → create the panel. |
| Work | Click a team card → floor, board and activity for **only** that panel’s projects. |
| Back | **Hub** in the top bar (or the logo) returns to the hub. |

<sub>Hub screenshot at the top uses sample data — preview with `http://127.0.0.1:4747/?hub-demo` on localhost; your hub shows real repos.</sub>

Each panel uses one **team template** (or custom roles). A project belongs to **one** panel (`panelId` in `.devcrew/config.json`). `devcrew init` defaults to **`software-delivery`**; other templates: `--team product-design`, `platform-sre`, `game-development`, `data-ml`.

| Template | Default agents (invoke by id) |
| --- | --- |
| **software-delivery** | `po`, `tech-lead`, `designer`, `dev`, `security`, `qa` |
| **product-design** | `design-lead`, `ux-researcher`, `product-designer`, `ui-designer`, `design-system`, `design-qa` |
| **platform-sre** | `platform-pm`, `platform-engineer`, `sre`, `security`, `qa` |
| **game-development** | `producer`, `game-designer`, `game-dev`, `game-art`, `qa` |
| **data-ml** | `po`, `ml-engineer`, `data-engineer`, `ml-ops`, `qa` |

Templates live under `templates/teams/<id>/`. Role briefs and when to call whom: [docs/teams/README.md](docs/teams/README.md). Decisions and migration: [docs/adr/001-panels-and-i18n.md](docs/adr/001-panels-and-i18n.md).

**Hub-only UI**

- **Summary strip** — IDEs used in 24h, recently active projects, per-team bars (no noisy live feed).
- **Team cards** — project/card counts, last activity, **Live** when something runs, mini **board heatmap** (BL → DN), role icons for the template.
- **Language** — PT / EN toggle on the hub (`web/locales/`).
- **First upgrade to 0.13** — `hubVersion: 1` clears legacy auto-panels; everything starts in **My projects** until you assign teams.

**Registry (0.13.1+)**

- Keep `DEVCREW_HOME` unset for normal use (`~/.devcrew`). If it points at a `/tmp` folder, the CLI warns you.
- Vitest sandboxes (`/tmp/devcrew-*`) are not registered and are pruned from `projects.json`.
- `devcrew sync --all` skips those sandboxes.

## The dashboard
It runs on its own at `http://127.0.0.1:4747` (see [Quick start](#quick-start)). devcrew does not start with the operating system: the dashboard starts when an editor opens a devcrew project or a hook fires. It only watches: no button starts, stops or messages an agent, and the **monitor only** badge says so. Besides archiving, restoring, removing a project, or **sending it back to My projects**, the only thing it changes is your team's role files, from **Settings > Roles** (scoped to the open panel when you are inside one).

**Top bar (two rows, inside a panel).** Row 1: logo, **Hub**, **Settings**, connection state, **monitor only**. Row 2: **All**, a chip per project with a turn running (or waiting for you), **Projects**, optional **waiting for you** alert, then plan-usage rings per editor. Click a project chip to filter; click again or **All** to clear. Narrow screens collapse chips to initials or one **N active** chip.

**Projects.** The **Projects** menu lists every project the dashboard knows, in four groups: **Active now**, **Idle**, **Watched** (folders seen through `devcrew watch`, with activity but no team or board) and **Archived**. Pick one to filter. The **⋯** menu of a project offers:
- **Archive**: hides it from the main view and keeps its history. It comes back on its own when something runs in it. **Restore** brings it back by hand.
- **Remove from the dashboard**: deletes its events and sessions from `~/.devcrew` after you confirm. Its code, its board and its editor files are not touched. It shows up again the next time something runs in it.
- **Send to My projects** (when the project is on a panel): removes `panelId` so the chip returns to the hub inbox.
**Usage.** One entry per editor used in the last 24 hours, with its full name, a ring for its tightest plan limit and the percentage (amber at 70%, red at 90%). Click it for the usage menu: one row per editor with its state, the model in use and its limits. Click a row to open its details: each limit with its reset date, and the models of the last 24 hours with their tokens (input, output, cache). Numbers more than 30 minutes old are marked **stale**, and the details say why.
| Editor | Plan limit | Models and tokens |
| --- | --- | --- |
| Claude Code | 5-hour window and week: saved by the Claude desktop app when it opens, when a limit is reached and when the 5-hour window resets (not continuously, so they can fall behind), or sent by `devcrew statusline` when you use Claude Code in a terminal (Pro and Max sign-ins). The freshest wins | Read from the session transcript, subagents included |
| Grok Build | Not on your machine: Grok Build keeps plan usage on its servers (cursor.com/dashboard) | From the hooks, with tokens for each response |
| Kiro | Credits used, limit and reset date, read from Kiro's own settings file | The model picked in Kiro. Kiro does not report tokens to its hooks, so Kiro shows models only |
| Codex | The plan window (5 hours, week or 30 days) that Codex writes in its own session files | Tokens per model, read from those session files, subagents included |
| Antigravity | None: Antigravity does not share plan limits, and the dashboard says so | Tokens per model, read from the conversation transcripts, subagents included |
devcrew reads these from files the editors already keep. It never signs in anywhere and never sends them out.
**Team floor.** One desk per role of the projects in view, custom roles included, in their colours. A figure sits at the desk while the role works and leaves when it is done. Several instances of a role at once (two `dev` subagents in parallel) show as **×2**. When the board hands a card from one role to another, a figure walks the card to the next desk when motion is on (`prefers-reduced-motion` turns walking off). Click a desk for the role's details: one row per instance with the project, the editor, the model (or *not reported by* the editor), the card it works on, what it is doing now and how long it has been running, plus the cards it holds while idle.
**Board.** The columns `backlog → todo → doing → review → qa → done`, filled and moved by the roles (see [The board runs itself](#the-board-runs-itself)). Each card shows its project, id and title, the role that has it, `↩ 1` when it was sent back, the number of acceptance criteria and comments, and the tokens spent on it. A dot marks cards being worked on right now. **Done** shows the latest five; **Show all** shows the rest. Cancelled cards sit struck through under `done`.
Click a card for its journey: a flow chart with one box per column it went through, arrows between them and return arrows labelled *QA rejected*, *Security found problems* or *Review sent it back*. Each box shows who worked there, the editors, the models, the tokens and the time spent. Click a box for every visit to that column: who moved the card there and why, who worked, the models with their tokens, the comments written there and how it left. Cards from before 0.11 have no per-visit record: a column visited once uses its stage totals, and a column visited several times shows its totals, marked *totals, recorded before 0.11*. Below the chart, collapsed sections hold the description, the acceptance criteria, the tokens by model, the comments and the raw history.
**Activity.** **Live** shows the turns running now: editor, project, roles, what the agent is doing, and counts of commands, edits and errors. Click a row for its prompt, models and a timeline. A finished turn stays for 25 seconds, dimmed, then moves to **History**. When nothing runs, Live says so. **History** lists the finished turns (prompt, roles, duration, counts, tokens) and the recent milestones: prompts, roles starting and finishing, verdicts, card moves, errors and waits. **Raw log** shows every event. The pause button freezes the list; new events wait until you resume. A filter picks the editors shown. On a phone, **Board** and **Activity** are two tabs.
**Waiting for you.** When a Claude Code agent asks for permission (a command, an edit, a tool) or asks you a question, its project chip turns amber, the top bar shows **waiting for you**, Activity shows a **Waiting for you** row with the editor, the project and what it wants to run, and the browser tab title counts them. It calms down as soon as anything else happens in that session. Codex reports it too. Grok Build, Kiro and Antigravity do not report permission prompts to their hooks.
**Browsers.** Chrome 111+, Firefox 113+ and Safari 16.4+.
## Commands

```text
devcrew init [dir]     Add the team to a project and set up every editor
devcrew sync [dir]     Rewrite the editor files (after editing a role, or updating devcrew)
devcrew sync --all     Sync every project the dashboard knows
devcrew update [--check]  Install the latest version from npm (global install), sync every project, restart the dashboard
devcrew serve          Run the dashboard in this terminal (not needed: it starts on its own)
devcrew serve --background  Start it in the background and return
devcrew status         Is the dashboard running, which version, where
devcrew stop           Stop it (the editors start it again when they need it)
devcrew watch [--off]  Also show Claude Code, Grok Build, Codex and Antigravity activity in every other project
devcrew statusline [--off]  Send Claude Code's plan limits (5-hour window, week) to the dashboard
devcrew projects       List the projects the dashboard knows
devcrew mcp            Run the board MCP server (editors start this themselves)
devcrew uninstall [dir...]  Remove devcrew from every project, your user folder and npm (asks first)

--tools claude,cursor,kiro,codex,antigravity   Only these editors (default: all five)
--force                      Overwrite agent files that devcrew did not create
--port <n>                   Dashboard port (default 4747, or DEVCREW_PORT)
--open                       Open the dashboard in the browser
--yes                        uninstall: do not ask
--keep-package               uninstall: keep the npm package installed
```

The dashboard follows every project where you ran `devcrew init`. A project that already has devcrew hooks also joins on its own when a session starts in it.

## Uninstall

One command removes devcrew from everything:

```bash
devcrew uninstall
```

It first lists what it will remove and asks `Remove devcrew from everything listed above? [y/N]`. Nothing changes unless you answer `y`. Then it:

- stops the dashboard;
- cleans every project the dashboard knows, the current folder if it has a `.devcrew/`, and any folder you name (`devcrew uninstall ../other-repo`): it deletes the agents, rules, steering and Kiro hooks that carry the `generated by devcrew` marker, takes devcrew's hooks out of `.claude/settings.json`, the `devcrew` server out of the `mcp.json` files and its block out of `CLAUDE.md` and `AGENTS.md`, and removes the `.claude`, `.cursor`, `.kiro`, `.codex` and `.agents` folders only when they are left empty;
- deletes each project's `.devcrew/` folder, **including the board (`board.json`), your roles and `TEAM.md`**. Commit it or copy it first if you want to keep it;
- takes devcrew's hooks and status line out of `~/.claude/settings.json` (your previous status line comes back) its hooks out of `~/.cursor/hooks.json`, `~/.codex/hooks.json` and `~/.gemini/config/hooks.json`, and its `devcrew` entry out of Antigravity's global `~/.gemini/config/mcp_config.json` (from WSL, also out of your Windows profiles);
- deletes `~/.devcrew` (the dashboard log, the events and the project list);
- runs `npm uninstall -g @bytecode.std/devcrew`. If that fails, it prints the command for you to run.

Your own files stay: agents, rules, commands, specs, settings, hooks, MCP servers and your text in `CLAUDE.md`. A JSON file it cannot read is left alone and marked with `!`; then the last line says what is left to remove by hand and the command exits with code 1. `--yes` (or `-y`) skips the question, for scripts. `--keep-package` keeps the npm package installed. Restart Claude Code, Grok Build, Kiro, Codex and Antigravity afterwards so they drop the hooks and the MCP server.

## Privacy

Hook events (prompts, tool names, commands, file paths and short summaries) from devcrew projects (or from every project, with `devcrew watch`), in any of the five editors, go only to the server on your machine and are stored in `~/.devcrew/events.jsonl`. The log rotates at 10 MB. Day-to-day work stays local: devcrew does not call models. The only built-in network use is optional — `devcrew update` (and `devcrew update --check`) contact the npm registry, or GitHub if you set `DEVCREW_UPDATE_URL`.

## Using devcrew as a library

The same npm package exposes programmatic APIs (ES modules). Example:

```js
import { init, readBoard, VERSION } from '@bytecode.std/devcrew';

console.log('devcrew', VERSION);
init('/path/to/your-project');
console.log(readBoard('/path/to/your-project').cards.length);
```

Useful exports include `init`, `sync`, board helpers (`readBoard`, `createCard`, `updateCard`, …), `listProjects`, and `VERSION`. TypeScript types are not shipped in the package yet; import from the compiled `.js` entry or add local types if you need them.

## Updating devcrew

```bash
npm install -g @bytecode.std/devcrew@latest
```

or:

```bash
devcrew update
```

## Releases (maintainers)

Shipping a version updates **npm and GitHub together**. Push a git tag that matches `version` in `package.json`:

1. Bump `version` in `package.json`.
2. Add the release notes under that version in [CHANGELOG.md](CHANGELOG.md).
3. Commit on `main` and push.
4. Tag and push:

```bash
git tag v0.12.6
git push origin v0.12.6
```

The [Release workflow](.github/workflows/release.yml) then:

- runs the same checks as CI (typecheck, fresh `dist/`, tests, CLI smoke test);
- publishes **`@bytecode.std/devcrew`** to the [npm registry](https://www.npmjs.com/package/@bytecode.std/devcrew) (skips if that version is already there);
- creates or updates the **GitHub release** for the tag with the CHANGELOG excerpt and **`devcrew.tgz`**.

Users on npm run `devcrew update` or `npm install -g @bytecode.std/devcrew@latest` after a release.

### One-time npm setup for automated publishes

Configure this once on https://www.npmjs.com/package/@bytecode.std/devcrew → **Settings** → **Trusted publishers** → **GitHub Actions**:

| Field | Value |
| --- | --- |
| Organization or user | `wesleyribeirobarbosa` |
| Repository | `devcrew` |
| Workflow filename | `release.yml` |

Allow **direct publish** (`npm publish`) for that workflow. With trusted publishing, the workflow uses OIDC (no long-lived token). Requires npm CLI 11+ on the runner (the workflow installs it).

**Fallback:** add a repository secret `NPM_TOKEN` (granular access token with publish + bypass 2FA on `@bytecode.std/devcrew`) if trusted publishing is not configured yet.

Manual publish from your machine is only needed for emergencies:

```bash
npm ci && npm test && npm run build && npm publish --access public
```

## Development

```bash
git clone https://github.com/wesleyribeirobarbosa/devcrew && cd devcrew
npm install
npm test
```

```bash
npm run build && node dist/cli.js serve
```

The repository keeps the compiled `dist/`, so commit it with your changes; CI fails when it is out of date. The dashboard is plain HTML, CSS and JS in `web/`, with no build step. The server, CLI and MCP server are TypeScript in `src/`, with one adapter per editor in `src/adapters/`. Templates for new projects are in `templates/`.

A scheduled GitHub Action ([IDE doc watch](docs/ide-doc-watch.md)) fetches official hook documentation from the five editors once a week; if integration-critical terms disappear or the docs mention breaking changes, it opens a labeled issue automatically.

## License

[MIT](LICENSE) © Wesley Ribeiro Barbosa
