# Changelog

All notable changes to devcrew. Versions follow [semantic versioning](https://semver.org).

## [Unreleased]

## [0.15.2] - 2026-12-16

- **Claude Code: board tools for background subagents (#14).** `devcrew init`/`sync` now pre-approve the devcrew MCP server (`permissions.allow: ["mcp__devcrew"]` in `.claude/settings.json`), so `security`, `qa` and other subagents that cannot prompt for permission can use `board_*`. It merges with your own permissions, never touches `deny`/`ask` (if `mcp__devcrew` is there, it is respected and a note is printed), and `devcrew uninstall` removes only that entry. If the tools are still unavailable, roles return their findings in the summary table and the Coordinator writes them to the card.
- **Review roles (#8, #9, #11, #12, #13).** `security`, `qa` and `tech-lead` reply in two parts: a compact summary with a findings table and a final machine-readable `VERDICT: pass|fail`, and the full detail as a `board_comment` instead of in the reply. `security` and `qa` review the files changed since the last review first and keep a "Findings ledger" on the card (open, partial, fixed) for re-reviews; `security` separates "blocks real data" from "can wait" and lists a pre-launch checklist; `qa` starts from a clean state and runs every documented command and the real entrypoints, with a "Docs vs. reality" section; `tech-lead` reviews with a rules/ADR compliance matrix and ends with an owner-decisions list; `dev` adds smoke tests for entrypoints and tests at integration boundaries.
- **Team text (#14, #7).** `TEAM.md` (4.5 KB, still about a third smaller than 0.14) tells the Coordinator to pass the card id, one line of context and a file allowlist when calling a role, to batch fixes into one dev pass and one review pass, and to run in place when `isolation: "worktree"` fails in a repo without commits (never commit on the user's behalf).
- **Fix:** "deixa pra lá" at the end of a prompt now cancels the open card (the word boundary failed after an accented letter); cancel words that are only part of a longer word (`cancelamento`, `esquecemos`) do not.
- **Note:** the review-role changes add roughly 500–750 bytes to each review subagent; their effect on total token use has not been measured in real sessions.

## [0.15.0] - 2026-12-13

Token savings release: devcrew now organises the work **and** trims what it makes agents read. Sizes are bytes; tokens are estimated as bytes / 4.

**Fixed**
- **Auto-board:** a subagent hand-back (or any long text) containing a word like `abort` no longer cancels the open card (#6). Only short prompts (≤160 chars) typed by the user cancel; `<agent-message>`, `[Subagent hand-back]`, task notifications and system reminders are ignored; `abort`, `drop it` and `forget it` left the cancel words.

**Token savings (before → after)**

| Item | Before | After | Saved |
| --- | --- | --- | --- |
| `TEAM.md` (loaded every session in Claude Code) | 6,893 B (~1,723 tok) | 4,086 B (~1,022 tok) | −41% (~700 tok) |
| `AGENTS.md` (Codex, Antigravity) | 7,014 B | 4,207 B | −40% |
| Kiro steering / Cursor rule | 6,996 B / ~7,065 B | 4,189 B / 4,258 B | −40% |
| Role files (all seven) | 17,060 B | 15,660 B | −8% |
| MCP tool schemas (`tools/list`) | 5,086 B | 3,904 B | −23% |
| `board_get`, largest card (C-012) | 24,073 B | 599 B | −97% |
| `board_get`, median of 22 cards | 3,755 B | 380 B | −90% |
| `board_list`, 22 cards (1 open) | 5,162 B | 246 B | −95% |
| `board_create` reply | 961 B | ~140 B | −85% |
| `team_roles` reply | ~2.6 KB | 561 B | −78% |

Measured on this repo's own board and in a throw-away project (`init`, then a JSON-RPC client against `devcrew mcp`). Not measured: the effect of shorter role replies or of passing card ids instead of re-explaining, and real editor sessions.

**Changed (MCP, behaviour)**
- `board_get` returns the card plus its last 5 comments; `full: true` returns everything (history, stages, tokens, session). It also finds archived cards.
- `board_list` hides `done`/`cancelled` by default and takes `limit` (50), `assignee`, `all` and a list for `status`. It always returns `{ cards, note? }` (was a bare array): clients that read the array must read `cards`.
- `board_create` returns a card summary; `team_roles` is compact (`full: true` adds titles and descriptions).
- Tool descriptions and schemas are shorter.

**Changed (team text)**
- `TEAM.md` and every team template trimmed, with two new rules: hand over work with the card id plus one line, and roles reply in at most 8 lines (details go in `board_comment`). The repeated "Model level" paragraph is now one line per role. `qa` defaults to `balanced` (`strong` only for ambiguous bugs, releases and sensitive areas).
- **Board size:** history no longer stores zero-token models, notes are cut at 300 chars, and `done`/`cancelled` cards untouched for 30 days move to `.devcrew/archive.json`.
- **Measuring:** `devcrew sync` prints the size of the team text, the generated rules and the roles, and warns when an editor may load the same text twice. `DEVCREW_MCP_STATS=1` logs the bytes each MCP call returns.
- **Maintenance:** IDE doc watch now runs weekly, reports only new deprecation snippets and opens no issue while one is open.

## [0.14.2] - 2026-12-10

- **CI:** release test updated for multi-template README wording (same docs as 0.14.1).

## [0.14.1] - 2026-12-10

- **Docs:** README (EN + `docs/README.pt-BR.md`) and npm `description` now describe **five team templates** and list default agent ids per template (`software-delivery`, `product-design`, `platform-sre`, `game-development`, `data-ml`). Expanded [docs/teams/README.md](docs/teams/README.md) and new [docs/teams/README.pt-BR.md](docs/teams/README.pt-BR.md).

## [0.14.0] - 2026-12-10

- **Hub multi-ambiente (WSL ↔ Windows):** com `devcrew serve` no WSL ou no Windows, o dashboard expõe `environments.primary` e `environments.peer` em `GET /api/state` quando o outro `~/.devcrew` é alcançável (WSL → `/mnt/c/Users/…`; Windows → `wsl.exe` ou `DEVCREW_WSL_HOME`). No hub: filtro **Todos / principal / par**, badge nos cards do par, painéis do par sem excluir nem aceitar DnD da inbox.
- **Painel do par (somente leitura):** abrir um time do par monta snapshot (projetos, quadros, papéis, sessões derivadas de `events.jsonl`); mutações na API, Settings e inbox ficam bloqueadas; **Hub** restaura o ambiente principal; SSE do servidor principal não mistura estado no modo par.
- **Docs:** guia do usuário [docs/ambientes-wsl-windows.md](docs/ambientes-wsl-windows.md); README (EN + `docs/README.pt-BR.md`) e [docs/hub.md](docs/hub.md) atualizados; notas de release em [docs/qa/dual-env-release-0.14.md](docs/qa/dual-env-release-0.14.md).
- **Testes:** `test/environments.test.ts`; filtro do hub no `dashboard-model`; `npm test` e `check:locale` (517 chaves EN/PT).

## [0.13.7] - 2026-12-10

- **Kiro (CLI / background subagents):** `KiroState` links child `sess_*` sessions to the coordinator chat; deferred `invoke_sub_agent` no longer emits a premature `subagent.stop`; child `SessionEnd` finishes the role; tool/file edits mark sessions busy; job-notification prompts are dropped; fewer spurious `Save <file>` board cards while a team subagent is active.
- **Hub / dashboard:** **Send to My projects** sends `x-devcrew: dashboard` on `DELETE /api/panels/:id/projects/:projectId` (fixes 403 Forbidden).
- **Dashboard i18n:** full PT/EN pass on chrome, board, hub and splash (`check:locale` in `npm test`).
- **Maintenance:** daily GitHub Action **IDE doc watch** fetches official hook docs from the five editors and opens a labeled issue when integration-critical terms drift ([docs/ide-doc-watch.md](docs/ide-doc-watch.md)).

## [0.13.6] - 2026-12-10

- **Dashboard i18n:** Projects menu (archive, restore, remove, send to inbox), popover sections, top bar and chips use `web/locales` — no more English mixed with Portuguese when PT is selected.
- **Errors:** API `Forbidden` toasts show a localized hint to open `http://127.0.0.1:4747` in the browser.

## [0.13.5] - 2026-12-10

- **Docs:** Hub illustration back at the top of README (EN) and `docs/README.pt-BR.md`, with **absolute** image URLs (jsDelivr) so npmjs.com and GitHub render them; relative `docs/*.png` broke on the registry after `hub.png` was removed.
- **npm:** Portuguese readme moved to `docs/README.pt-BR.md` so the package page uses **README.md** (English) instead of treating `README.pt-BR.md` as the published readme.

## [0.13.4] - 2026-12-10

- **Docs:** README keeps the main `demo.gif`; hub guide uses an **illustration** (`docs/hub-demo.png`) from localhost `?hub-demo`, not a screenshot of real projects. Removed the old `hub.png` capture.
- **Dashboard:** `?hub-demo` on localhost only — fake teams, inbox, IDEs and board heatmap for documentation previews (no SSE, no server writes).

## [0.13.3] - 2026-12-10

- **Registry:** detect vitest sandboxes under macOS temp dirs (`/var/folders/.../T/devcrew-*`), not only Linux `/tmp` (fixes CI on `macos-latest`).
- **Release:** the workflow now verifies the npm **tarball URL** returns HTTP 200, not only that `npm view` reports the version (0.13.2 listed on npm without a downloadable tarball).

## [0.13.2] - 2026-12-10

- **Documentation:** README (EN and pt-BR) covers the panel hub, inbox, summary strip, team cards with board heatmap, two-row top bar, **Send to My projects**, registry rules and `DEVCREW_HOME`. New [docs/hub.md](docs/hub.md) (PT) with flow, persistence and API notes. Fresh screenshots `docs/hub.png` and `docs/hub-panel.png`; `docs/dashboard.png` updated to match the current panel UI.

## [0.13.1] - 2026-12-10

- **Project registry:** vitest sandboxes under `/tmp/devcrew-*` are no longer auto-registered or synced by `devcrew sync --all`; stale entries are pruned from `projects.json` when the dashboard loads.
- **DEVCREW_HOME:** warns when it points at a temp folder so a test home does not replace `~/.devcrew` by accident.

## [0.13.0] - 2026-12-10

- **Panel hub:** after the splash, a multi-panel hub (PT/EN) lists team panels, **My projects** inbox chips, drag-and-drop assignment, create/delete panels, and filtered dashboard per panel. Custom panels with Settings > Roles scoped to the panel blueprint.
- **Hub summary:** a compact three-column strip (IDE sessions in 24h, recently active projects, per-team activity bars) instead of a noisy mission-control feed.
- **Team panel cards:** per-column board heatmap on each panel card, larger cards with readable project names, and an inline **Live** badge next to counts.
- **Inbox return:** removing a project from a panel (Projects menu **Send to My projects**) unassigns it from the panel via `DELETE /api/panels/:id/projects/:projectId`.
- **Dashboard chrome:** two-row top bar (brand + Hub/Settings; chips, Projects, usage), hub overlays dismissed when you open a panel floor, and safer relative-time formatting for hub timestamps.
- **Panel role blueprint:** official template roles exposed for Settings and covered by `officialPanelRoles` tests.
- **Five team templates:** `software-delivery`, `product-design`, `platform-sre`, `game-development`, `data-ml` under `templates/teams/` with docs in `docs/teams/` and `devcrew init --team <id>`.
- **Inbox migration:** first load on this version clears legacy auto-panels and leaves projects unassigned until you organize them on the hub (`hubVersion: 1`).
- **Autoboard per template:** column owners and automatic board moves respect each template’s `meta.json` (`columnOwners`, `autoboard.roleKinds`).
- **Settings:** roles list shows a **benchmark** / **padrão** tag for template default roles.
- **Office preview:** choosing a team template opens a full-floor preview before the panel is created.
- **Team templates:** benchmark `TEAM.md` and role prompts for non-software templates; `scripts/enrich-team-templates.mjs` to regenerate from software role baselines.
- **Removed** the `?demo` fake-data mode from the dashboard and obsolete hub GIF/prototype assets.

## [0.12.6] - 2026-12-10
- **Cursor subagent sessions:** child conversation hooks (file edits, tools) are correlated to the parent chat via `subagentStart`, so the automatic board no longer opens a new `Edit <path>` card per subagent on a fresh `cursor:<uuid>` session.
- **Cursor file edits outside the repo:** `afterFileEdit` events whose absolute path is outside the workspace root (including Grok Build internal paths under `~/.cursor/projects/…`) are ignored.
- **Cursor turn end:** when `stop` fires on the parent session but `subagentStop` never arrived, stale `active` roles are cleared and dev/security handoffs run so cards move out of `doing` instead of staying **stalled**.

## [0.12.5] - 2026-12-09
- **Dashboard splash:** opening the live dashboard shows a short branded splash (logo, status line, progress bar) until the first successful API load, then fades out with a minimum display time. Respects `prefers-reduced-motion`.
- **Dashboard host check:** loopback `Host` headers without an explicit port (for example `127.0.0.1` from the terminal link) are allowed again, fixing `{"error":"Forbidden host."}` on open.
- **Release automation:** pushing a `v*` git tag runs the Release workflow, which publishes `@bytecode.std/devcrew` to npm and updates the GitHub release with `devcrew.tgz` and CHANGELOG notes. Documented trusted-publisher setup for maintainers.

## [0.12.4] - 2026-12-09
- **Model scale-down on role calls:** `TEAM.md` tells the Coordinator to pick the best available model match first, then on quota or availability failure scale down one step at a time (`strong` → `balanced` → `light` → omit the model, session default) and retry the same role instead of cancelling it. Role templates and the README (EN and pt-BR) spell out the ladder so missing strong models never block Tech Lead, Security, QA or Designer; devcrew still never forces a model or writes model names into generated agent files.

## [0.12.3] - 2026-12-09
- **Release pipeline:** publishing a tag always attaches `devcrew.tgz` even if a GitHub release for that tag already exists (the failure mode that left v0.12.2 without an installable asset and broke `devcrew update`). The release job now runs the same typecheck, `dist/` freshness, unit tests and CLI smoke checks as CI, then verifies the tarball is on the release before finishing. CI also runs on version tags.

## [0.12.2] - 2026-12-09
- **Board session when work moves editors:** a card started in Kiro (or another editor) is claimed by the session that continues it — by card id in the prompt, by the sole other open card on adopt, or when a team role starts — so the dashboard shows the editor you are in now.

## [0.12.1] - 2026-12-09
- The Settings button in the top bar is a gear with a *Settings* label (the label hides on narrow screens).

## [0.12.0] - 2026-12-09
- **Designer role (`designer`):** called before any screen, interface, layout or visual asset is built or changed (web and app UI, dashboards, game HUDs and menus, models, sprites, tilesets, animations). It defines layout, flows, responsive rules, design tokens and asset specs from proven UI/UX practice and hands a finished spec to `dev`. Its card stays in `todo` while it designs. `TEAM.md` calls it before `dev` for screens and game art. `devcrew sync` adds it to existing projects.
- **Settings > Roles in the dashboard:** the gear in the top bar lists a project's roles and lets you edit, create and delete them and run `devcrew sync`, without touching files by hand. It writes only `.devcrew/roles/*.md` (with the same checks as `devcrew sync`) and the editor files `sync` writes; requests need a dashboard-only header.

## [0.11.1] - 2026-12-09
- **A card's role tag says who is working now:** it is filled only while that role works on the card; otherwise it reads "with DEV", outlined and muted. An open card no role has touched for 30 minutes shows *stalled · 2h*.

## [0.11.0] - 2026-12-09
- **Safer boards and uninstall:** card fields read from `board.json` are forced to their expected types (a cloned repo's board can no longer put markup in the dashboard), role colours must be hex, hook ids are clipped to 128 printable characters, and `devcrew uninstall <dir>` no longer also cleans the folder you run it from.
- **New dashboard.** The page is rebuilt on native ES modules in `web/js/` (no build step), with bundled Space Grotesk and JetBrains Mono fonts (OFL, licenses in `web/fonts/`). A one-row top bar holds **All**, a chip per project with a turn running or an agent waiting, the **Projects** popover (Active now, Idle, Watched, Archived, with archive, restore and remove), the usage bar with a usage menu per editor, a **Motion** toggle and the **monitor only** badge. The team floor has one desk per role (custom roles included): figures arrive and leave with the work, parallel instances show as **×N**, and a figure walks a card from one desk to the next when the board hands it over. Click a desk for every running instance (project, editor, model, card, current action, running time). Click a card for its flow chart: one box per column, return arrows such as *QA rejected*, and per-visit details. **Activity** splits into **Live** (turns running now; a finished one stays 25 seconds) and **History** (finished turns, milestones, raw log), with pause. `?demo` runs the page on fake data for screenshots. Static files are served with a Content-Security-Policy (scripts, styles, fonts and data from the dashboard only, no inline scripts) and `nosniff`. Supported browsers: Chrome 111+, Firefox 113+, Safari 16.4+. The README screenshots and GIF still show the old dashboard and will be regenerated.
- **Grok Build label.** Cursor is now called Grok Build in the dashboard, card notes (*work started in Grok Build*), usage messages, CLI text and the README. The `cursor` key, `--tools cursor`, `.cursor/` paths, hook names, URLs and the TEAM.md/AGENTS.md text stay as they were.
- **Per-visit work on cards.** Each history entry of a card can carry `work: { roles, editors, models }`: what happened while the card sat in the column that entry entered (until the next move). A second visit to `doing` after a QA rejection keeps its own roles, editors and tokens. Only the last 40 entries keep it (12 models, 10 roles, 5 editors per visit); `stages` and `tokens` are unchanged and boards without `work` load as before.
- **Subagent instances and cards on events.** Sessions list `agents` (one entry per running subagent: id, role, model, card, last action), keyed by the editor's id (Claude Code and Codex `agent_id`, Antigravity's subagent conversation, Cursor and Kiro ids when present) or a made-up `<role>#<n>` paired in order. Events carry `agent`, and `card` / `column` once the automatic board has run, in the live stream and in `events.jsonl`.
- **Finished turns.** The server keeps the last 200 finished turns (prompt, roles, cards, command/edit/error counts, tokens per model, up to 20 milestones), rebuilt from `events.jsonl` at start. `/api/state` returns the latest 80 as `turns`, and the live stream sends a `turn` message when one ends.
## [0.10.0] - 2026-12-09
- **Codex and Antigravity support.** devcrew now sets up five editors: Claude Code, Cursor, Kiro, Codex and Antigravity (`--tools` lists `claude,cursor,kiro,codex,antigravity`, all by default). `devcrew watch` also covers Codex and Antigravity. See [Codex and Antigravity](README.md#codex-and-antigravity) and [Windows, WSL, Linux and macOS](README.md#windows-wsl-linux-and-macos).
- **Windows/WSL path translation.** The dashboard knows the `codex` and `antigravity` sources (labels, colors, filters). Paths that editors report in another OS's form (`C:\Users\x`, `/mnt/c/...`, `\\wsl.localhost\<distro>\...`) are translated to the form of the machine the dashboard runs on, and a project seen in two forms is one project. The hook now reports where it ran, handles Windows and `\\wsl.localhost` project folders, and always stays silent: it prints nothing and exits 0, so it never blocks or changes what an editor does. Inside WSL the dashboard also picks up events that Windows hooks spooled in the Windows home, and `devcrew serve` / `status` print the URL Windows can use.
- **OpenAI Codex support** (`--tools codex`, included by default). `devcrew init` / `sync` write, in the project: `.codex/agents/<role>.toml` (one custom agent per role: `name`, `description`, `developer_instructions`, no `model` key, so Codex keeps your model; read-only roles get an explicit "do not modify files" instruction, since Codex has no per-agent read-only sandbox), `.codex/hooks.json` (SessionStart, SessionEnd, UserPromptSubmit, PostToolUse, SubagentStart, SubagentStop, Stop and PermissionRequest, merged with your own hooks), a marked `# devcrew:start`/`# devcrew:end` section in `.codex/config.toml` with the devcrew MCP server (the rest of the file is never touched), and the team instructions as a marked block in `AGENTS.md` (shared with Antigravity; a warning appears if the block nears Codex's 32 KiB limit). The board follows Codex like the other editors: subagent tool calls count for the subagent's role (Codex names it in every event), edits made with `apply_patch` show as file edits, PermissionRequest shows "waiting for approval" (the hook prints nothing, so Codex keeps its normal approval prompt), and QA/Security verdicts move cards. **Trust:** Codex loads project hooks and config only in trusted projects and asks you to review new hooks in `/hooks`; hooks use the relative command `node .devcrew/hook.mjs codex`, so start Codex at the project root. **Tokens and plan limit** are read from Codex's own session (rollout) files, per model, including subagents; the dashboard shows the plan window (5h, week or 30d) reported there. `devcrew watch` also installs a user-level hook in `~/.codex/hooks.json` (`DEVCREW_CODEX_HOME` or `CODEX_HOME` override it), `watch --off` and `devcrew uninstall` remove it, and uninstall takes out the `.codex` files and the `AGENTS.md` block devcrew made.
- **Google Antigravity support** (IDE, App and CLI; `--tools antigravity`, included by default). `devcrew init` / `sync` write, in the project: `.agents/agents/<role>.md` (subagents with `subagent: true`, `mainAgent: false`, an explicit `tools` list mapped from each role's tools, read-only roles without write tools, and no `model` key), a `devcrew` entry in `.agents/hooks.json` (SessionStart, PreInvocation, PostInvocation, PostToolUse and Stop, merged with your own hooks; the command runs from `.agents/`, so it is `node ../.devcrew/hook.mjs antigravity`) and the team instructions as the marked block in `AGENTS.md`, shared with Codex. **PreToolUse is never registered**: Antigravity blocks a tool call whose PreToolUse hook answers without a decision. Antigravity has no per-project MCP file, so devcrew adds a `devcrew` entry to the global `~/.gemini/config/mcp_config.json` (`DEVCREW_GEMINI_HOME` overrides the folder); inside WSL it also writes it to Windows profiles that have a `.gemini` folder, started through `wsl.exe -d <distro> -e <node> <devcrew cli> mcp` (absolute paths, so it does not depend on the PATH of a login shell; `devcrew sync` rewrites the older `bash -lc` form). A Codex project on a Windows drive mount (`/mnt/c/...`) seen from WSL gets the same launch in `.codex/config.toml`, since the editor is then the Windows app. Because that server is global, every board tool takes an optional `project` (your workspace path), used only when the server did not start inside a devcrew project. Subagents run as separate conversations: devcrew joins them to the root session, takes their role from the `TypeName` of `invoke_subagent` and their final reply (and the QA/Security verdict) from their last `send_message` to the root, so the board moves as in the other editors. The root's Stop counts only when Antigravity is fully idle. Antigravity sends **no approval event and no session end**, so devcrew shows no "waiting for approval" and sessions end when idle. Tokens per model come from the conversation transcripts (root and subagents); Antigravity shares no plan limits, and the dashboard says so. `devcrew watch` also installs a user-level hook in `~/.gemini/config/hooks.json`; `watch --off` and `devcrew uninstall` remove it, the global MCP entry and everything else devcrew made in `.agents`.
## [0.9.0] - 2026-12-08
- **Roles recommend a model level:** `strong` (tech-lead, security, qa), `balanced` (po, dev) or `light` (mechanical work). It is text only: an optional `model_level` key in the role files, a "Choosing models" section in `TEAM.md` and a "Model level" paragraph in each role. devcrew never forces a model, writes no model names and generated agent files do not change. `team_roles` also returns the level. `devcrew sync` updates roles you did not edit. In Claude Code the Coordinator passes the level as the model of each call (the Agent tool takes a model per call); in Kiro, whose tool has no such option, it is advice only.

## [0.8.1] - 2026-12-08
- **The dashboard follows the model you switch to:** after `/model` in Claude Code (Opus → Sonnet, say), the session shows the model of the transcript's last assistant message instead of keeping the first model it saw. The usage update is also sent when only the model changed. Cursor and Kiro already followed each event and Kiro's selected model.
## [0.8.0] - 2026-12-08
- Intern renamed to Coordinator; `devcrew sync` migrates existing projects.
- **`devcrew update`:** installs the latest release from GitHub (`--check` only compares versions), then syncs every project with the new version and restarts the dashboard. **`devcrew sync --all`** syncs every project the dashboard knows.

- **`devcrew uninstall`:** one command removes devcrew from every project the dashboard knows (plus the current folder and any folder you name), from your user folder and from npm. It lists what it will remove and asks first; `--yes` skips the question and `--keep-package` keeps the npm package. Only what devcrew created goes: files with the `generated by devcrew` marker, its hooks and MCP entries in shared JSON files, its block in `CLAUDE.md`, the folders it left empty, each project's `.devcrew/` folder (board included) and `~/.devcrew`. Your own files, settings, hooks and MCP servers stay. See [Uninstall](README.md#uninstall).
- The README says plainly that devcrew does not start with the operating system: the dashboard starts when an editor opens a devcrew project or a hook fires.
- **Models per stage of a card:** each card records, per column (backlog, todo, doing, review, qa), the models used there with their tokens and the roles that worked there. The card details show them as *doing · Developer · Opus 120k, Sonnet 3k*. A model reported without tokens (Cursor, Kiro) is listed with no count; Kiro uses the model selected in Kiro, since its hooks name none and report no tokens. Older boards load as before.
- **QA and Security verdicts are no longer lost on long replies:** the verdict is read from the role's whole reply (Claude Code, Cursor and Kiro) before the detail is clipped, and clipped details keep their last lines, so comments with findings keep the `VERDICT:` line.
- **Kiro subagent work goes to the subagent's role, not the Coordinator:** devcrew now adds a Kiro `PreToolUse` hook on the subagent tools, so the board sees the start and the subagent's own tool calls count for its role. Several subagents of the same role running in parallel also count for that role. Projects that have not run `devcrew sync` yet keep working as before (start and finish applied together).
- **The end of a turn closes every card it handed over**, not only the latest one, when parallel subagents each worked on their own card.
- `devcrew uninstall`: a file it had to leave (a JSON file it cannot read) counts as a problem: the last line says what is left and it exits with code 1, and a failed `npm uninstall` is marked with `!`. Deleting `~/.devcrew` waits for the stopped dashboard and retries, for Windows where its log can still be open (EBUSY). Claude Code's user `settings.json` is listed once.

## [0.7.1] - 2026-12-08

- **Your editor folders are guaranteed safe:** a test now runs `init`, `sync` and `sync --force` over a project full of your own files in `.claude`, `.cursor` and `.kiro` (agents, rules, commands, steering, specs, hooks, settings, MCP servers) and fails if any of them is deleted or changed. devcrew never deletes in those folders and refuses to write over a folder.
- `--force` over a file of yours keeps it next to the new one as `.bak`.

## [0.7.0] - 2026-12-08

- **The dashboard runs on its own:** nobody runs `devcrew serve` or keeps a terminal open anymore. `devcrew init` and `sync`, the devcrew MCP server that every editor starts, and every hook bring it up in the background when it is not running (events wait in the spool meanwhile, as before). Log in `~/.devcrew/serve.log`.
- **Updates replace the running dashboard:** after installing a new devcrew, the first editor, hook or `devcrew sync` stops the older dashboard and starts the new one, including the ones from before 0.7.
- **`devcrew serve --background`, `devcrew status`, `devcrew stop`.** `devcrew serve` with one already running just says where it is instead of failing. `DEVCREW_NO_AUTOSTART=1` turns starting on its own off.

## [0.6.0] - 2026-12-08

- **Security Engineer (`security`):** a new role for anything about security: vulnerability scans and audits of code, dependencies, secrets, servers and CI, security reviews of sensitive changes, and secure practices. It rates findings by severity, opens a card per fix for `dev`, and ends with `VERDICT: pass` or `VERDICT: fail` (the card goes back to `dev`). `devcrew sync` adds it to existing projects.
- **Everything that does work shows on the board:** the main agent editing files itself, or a generic subagent working (Claude Code's general-purpose, Kiro's general-task-execution…), now creates or picks up the session's card, not only the team roles. The main agent's own work goes to `review` at the end of the turn, back to `doing` when the next turn does more, and to `done` when one does not.
- **Kiro subagents move the board:** Kiro reports a subagent (`invoke_sub_agent`) only when it is done; devcrew now applies its start and finish, so `dev`, `security`, `qa` and the others move cards in Kiro as they do in Claude Code and Cursor. Kiro's `fs_write` counts as a file edit.
- **Every open card has a role:** a card created or moved without one (for example through the MCP tools) gets the column's owner: `backlog` po, `todo` tech-lead, `doing` dev, `review` tech-lead, `qa` qa. Closed cards keep who had them.
- **Team tiles match the board:** while a turn runs, the role that has the session's card lights up, even when the editor does not report the subagent while it works. Idle tiles show the cards they hold.
- **Waiting for your approval:** when a Claude Code agent asks for permission or asks you something, its project pulses amber, the editor bar's Claude Code line pulses with **⚠ approve**, the Live panel shows a **⚠ Waiting for you** row, and the tab title counts them. It needs the new `PermissionRequest` and `Notification` hooks, which `devcrew sync` (and `devcrew watch` for other folders) installs. Cursor and Kiro do not report permission prompts to hooks.

## [0.5.1] - 2026-12-08

- **Tokens per card count every role:** the Product Owner's and the Tech Lead's work (`backlog`, `todo`) now adds to the card too, not only from the Developer on. Any card a role has worked on shows what it spent.

## [0.5.0] - 2026-12-08

- **Tokens per card:** from the moment the Developer picks a card up, the tokens its session spends are added to the card while it is in `doing`, `review` and `qa` (QA rejections included). The card shows the total (`⚡ 120k`) and its details split it into input, output and cache, per model. Saved in `board.json`, so it survives restarts. Claude Code usage is now also read when a subagent starts, and before the event that moves the card, so each role's tokens land in the right column.

## [0.4.1] - 2026-12-08

- **Stale plan usage is marked:** plan limits more than 30 minutes old are dimmed in the editor bar with a **⚠ 2h ago** tag, and the details explain why. The Claude desktop app saves its usage only when it opens, when a limit is reached and when the 5-hour window resets, and its Code tab does not run the status line, so the real usage may be higher than shown.

## [0.4.0] - 2026-12-08

- **Archive a project:** the **⋯** on a project hides it from the main view and keeps its history. Archived projects are listed under **Archived** (view, restore, remove), and come back on their own when something runs in them.
- **Remove a project from the dashboard:** deletes its events and sessions from `~/.devcrew`, without touching its code, board or editor files. It shows up again the next time something runs in it.

## [0.3.2] - 2026-12-08

- **Demo in the README:** an animated tour with made-up projects: three projects and editors at once, cards created and moved by the roles, a QA rejection, a cancelled card, the editor bar and a card's details.
- **Docs:** every area of the dashboard explained (project bar, team, editor bar, board and cards, card details, live feed), and when each role steps in and what it hands over, in English and Portuguese.
- Card ids no longer wrap under the project tag on narrow columns.

## [0.3.1] - 2026-12-08

- **Claude Code limits from the desktop app:** the 5-hour and weekly usage the Claude desktop app saves on this machine now show on the dashboard, no status line needed. When `devcrew statusline` also reports (Claude Code in a terminal), the freshest wins.
- **Compact editor bar:** one small line per editor in use, glowing while it runs, with the current model and mini bars for its limits. A click opens the details (meters, reset dates, models and tokens).

## [0.3.0] - 2026-12-08

- **All projects at once:** the dashboard opens on every project. The feed, the sessions and the board mix them, each project with its own colour and name tag on cards, sessions and events. Projects with a turn in progress glow at the top. Clicking a project filters everything to it; clicking it again shows all.
- **Plan usage per editor:** Kiro credits (used, limit, reset date) from Kiro's settings file; Claude Code's 5-hour and weekly limits through the new `devcrew statusline` (it keeps and still prints your previous status line). Cursor keeps plan usage on its servers, and the panel says so.
- **Only the editors in use:** usage panels and live-feed filters appear only for editors used in the last 24 hours (in the selected project); with one editor in use there are no filters.
- **Models per run:** each session, card and role event shows the models it used, with tokens: Claude Code from the session transcript (subagents included), Cursor from its hooks.
- Tests never read the real editors' files.

## [0.2.0] - 2026-12-08

- **Cursor works again:** recent Cursor versions only run project hooks in trusted folders, so devcrew now installs one user-level hook in `~/.cursor/hooks.json`. `sync` removes the old project-level entries. Events from Claude Code hooks that Cursor also runs are no longer counted twice.
- **Editor opened on a folder of repos:** the hook finds devcrew projects inside the opened folder, and the dashboard files each event under the repo whose files it touches.
- **`devcrew watch`:** shows Claude Code and Cursor activity from every project on the dashboard, not only devcrew ones (feed and sessions only). `devcrew watch --off` turns it off. Without it, the hook stays silent outside devcrew projects.
- Docs: using devcrew in projects that are not Node.js, and `node` on the editors' PATH.
- Tests never touch the real `~/.cursor` or `~/.claude`.

## [0.1.0] - 2026-12-08

First release.

- **Team in every editor:** Product Owner, Tech Lead, Developer and QA, written once in `.devcrew/roles` and generated as subagents for Claude Code, Cursor and Kiro (`devcrew init`, `devcrew sync`).
- **Intern:** the main agent working without team roles (questions, explanations, small chores) shows up on the dashboard as the Intern.
- **Right-sized teams:** `TEAM.md` and the role descriptions tell the main agent which roles a task needs, from none for a question to the whole team for an unclear feature.
- **Automatic board:** cards are created when a team role starts. Roles move them through `backlog → todo → doing → review → qa → done`. QA's `VERDICT: fail` sends a card back and counts the rejection, and "cancel" moves it to `cancelled`. Kiro spec tasks get their own cards. Every move is kept in the card's history.
- **Board over MCP:** `board_list`, `board_get`, `board_create`, `board_update`, `board_comment`, `team_roles`, shared by all editors.
- **Monitor-only dashboard** (`devcrew serve`): the team strip, a read-only kanban with card details and history, a live feed and sessions from all three editors, with filters per editor and per project. It listens on 127.0.0.1 only.
- **Safe setup:** existing hooks, MCP servers, settings and `CLAUDE.md` content are merged, never overwritten. Role files you edited are kept on `sync`, untouched ones are updated, and new roles are added.
