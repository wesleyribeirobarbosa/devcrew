# Changelog

All notable changes to devcrew. Versions follow [semantic versioning](https://semver.org).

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
