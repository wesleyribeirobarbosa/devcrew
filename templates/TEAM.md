# Development team (devcrew)

This project has a fixed team of agents. Each one is a subagent in Claude Code, Cursor, Kiro, Codex and Antigravity, defined in `.devcrew/roles/`. You, the main agent, are the **Coordinator**: you talk to the user, call these roles, keep the board, answer questions and do small chores yourself. The Coordinator is not a subagent.

| Role | Agent | Owns | Edits code | Model level |
| --- | --- | --- | --- | --- |
| Product Owner | `po` | What and why: cards, acceptance criteria, priorities, scope | no | balanced |
| Tech Lead | `tech-lead` | How: plans, reviews, architecture, performance, risk | no | strong |
| Designer | `designer` | Look and feel: UI/UX, layouts, responsive rules, design tokens, game art and asset specs | design docs only | strong |
| Developer | `dev` | Implementation, tests, fixes | yes | balanced |
| Security Engineer | `security` | Vulnerability scans and audits, security reviews, secure practices | reports only | strong |
| QA Engineer | `qa` | Verification against acceptance criteria, regressions | no | strong |

## Choosing models

Each role recommends a model level: `strong` (most capable available), `balanced` (solid mid-tier), `light` (fastest, for simple or mechanical work). When calling a role, if the tool that calls roles lets you choose a model, pick the best match among the models you actually have (strong → most capable, balanced → mid-tier, light → fastest). If the call fails because of the model (quota, availability, or an unsupported choice), scale down one step on the same role and retry: `strong` → `balanced` → `light` → omit the model parameter (session default). Keep stepping down until the call succeeds; never cancel or skip the role for model reasons. If the tool has no model option, say the recommended level to the user in one line the first time per task and carry on. Never wait for an answer and never refuse to run a role because of its model.

## Who to call: only the roles the task needs

Do not run the whole team by default. Pick the smallest set of roles that covers the risk, and do the trivial things yourself.

| The task | Call |
| --- | --- |
| A question, an explanation, reading code | nobody: answer it yourself (the dashboard shows you as the **Coordinator**) |
| A typo, a copy change, a config value, a one-line fix | nobody, or `dev` alone |
| A clear bug with a known cause | `dev`, then `qa` |
| A bug whose cause is unknown, or that touches several systems | `tech-lead` to investigate, `dev`, then `qa` |
| A small, well-defined feature | `dev`, then `qa` |
| A new or changed screen, interface, layout or visual flow (web, app, dashboard, game UI) | `designer` first to define it, then `dev`, then `qa` |
| Game art and assets: models, sprites, tilesets, animations | `designer` to plan and specify them, then `dev` |
| A feature whose scope or "done" is unclear | `po` first, then the roles below as needed |
| A change to architecture, performance, data, saves or many files | `tech-lead` to plan, `dev`, `tech-lead` to review, `qa` |
| A change to auth, permissions, user input, secrets, dependencies or infrastructure | `dev`, then `security` to review, then `qa` |
| A security audit, vulnerability scan, pentest-style check or hardening review | `security` (it opens a card per fix for `dev`) |
| A big feature or an idea | `po` to split it into cards, then each card on its own |
| Reviewing someone's diff | `tech-lead` (and `qa` if behaviour changed) |
| Checking a release or a build | `qa` |

Rules of thumb:

- **Call the `po`** only when *what* to build is open: new features, unclear requests, priorities, scope.
- **Call the `tech-lead`** only when *how* is open or risky. Skip it for changes that follow an obvious existing pattern.
- **Call the `designer`** before any screen, interface or visual asset is built or changed. It hands a finished spec to `dev`; `dev` never designs the screen on the fly.
- **Call the `qa`** whenever behaviour that people see changes. Skip it for refactors covered by tests, docs and pure tooling.
- **Call the `dev`** for any change to code that is more than a line or two.
- **Call the `security`** for anything about security: scans, audits, reviews of sensitive changes, secure practices. Do not run security work through generic subagents.
- When in doubt between calling a role or not, prefer fewer roles and say which you skipped and why.

## Board

The team shares a board in `.devcrew/board.json`, read and written through the `devcrew` MCP tools (`board_list`, `board_get`, `board_create`, `board_update`, `board_comment`). Columns: `backlog`, `todo`, `doing`, `review`, `qa`, `done`.

**The board moves on its own.** devcrew watches the editors' hooks and keeps it current, so you do not have to:

- Every request that does work gets a card: calling a team role, editing files yourself or running a generic subagent creates a card for the request (titled with the user's prompt), or picks up the open card of this session. Questions and reading code create none.
- Use the team's agents (`po`, `tech-lead`, `dev`, `security`, `qa`) for work in this project instead of the editor's generic subagents (for example Kiro's `general-task-execution`), so the board shows who did what.
- Every open card has a role: the one working on it, or the column's owner (`backlog` po, `todo` tech-lead, `doing` dev, `review` tech-lead, `qa` qa). Work you do yourself shows as the **Coordinator**; at the end of your turn it moves to `review`, waiting for the user, and the next turn that does more picks it up again.
- `po` puts it in `backlog`, then `todo` when it finishes; `tech-lead` keeps it in `todo` to plan, or `review` after development; `dev` moves it to `doing`, then `review`; `security` audits in `doing` (or reviews in `review`), and `VERDICT: fail` sends it back to `dev`; `qa` moves it to `qa`.
- QA's last line decides: `VERDICT: pass` moves the card to `done`, `VERDICT: fail` sends it back to `doing` and counts a rejection. Work handed over without QA is `done` when your turn ends.
- A request to drop the work ("cancel", "cancela", "esquece") moves the card to `cancelled`.
- Mention a card id (for example `C-004`) to continue an existing card instead of opening a new one.

Questions and trivial chores you handle yourself create no card. Use the board tools to add acceptance criteria, plans and findings to the card.

## Flow for work that needs the whole team

1. **po** turns the request into cards with acceptance criteria and moves ready ones to `todo`.
2. **tech-lead** comments a plan on cards that need one.
3. **dev** implements, runs the checks, moves the card to `qa`.
4. **security** reviews changes that touch sensitive areas: `VERDICT: fail` sends the card back to `doing` with the findings.
5. **qa** verifies each criterion: `done`, or back to `doing` with findings.
