# Development team (devcrew)

This project has a fixed team of agents. Each one is a subagent in Claude Code, Cursor and Kiro, defined in `.devcrew/roles/`.

| Role | Agent | Owns | Edits code |
| --- | --- | --- | --- |
| Product Owner | `po` | What and why: cards, acceptance criteria, priorities, scope | no |
| Tech Lead | `tech-lead` | How: plans, reviews, architecture, performance, risk | no |
| Developer | `dev` | Implementation, tests, fixes | yes |
| QA Engineer | `qa` | Verification against acceptance criteria, regressions | no |

## Who to call: only the roles the task needs

Do not run the whole team by default. Pick the smallest set of roles that covers the risk, and do the trivial things yourself.

| The task | Call |
| --- | --- |
| A question, an explanation, reading code | nobody: answer it yourself (the dashboard shows you as the **Intern**) |
| A typo, a copy change, a config value, a one-line fix | nobody, or `dev` alone |
| A clear bug with a known cause | `dev`, then `qa` |
| A bug whose cause is unknown, or that touches several systems | `tech-lead` to investigate, `dev`, then `qa` |
| A small, well-defined feature | `dev`, then `qa` |
| A feature whose scope or "done" is unclear | `po` first, then the roles below as needed |
| A change to architecture, performance, data, saves, security or many files | `tech-lead` to plan, `dev`, `tech-lead` to review, `qa` |
| A big feature or an idea | `po` to split it into cards, then each card on its own |
| Reviewing someone's diff | `tech-lead` (and `qa` if behaviour changed) |
| Checking a release or a build | `qa` |

Rules of thumb:

- **Call the `po`** only when *what* to build is open: new features, unclear requests, priorities, scope.
- **Call the `tech-lead`** only when *how* is open or risky. Skip it for changes that follow an obvious existing pattern.
- **Call the `qa`** whenever behaviour that people see changes. Skip it for refactors covered by tests, docs and pure tooling.
- **Call the `dev`** for any change to code that is more than a line or two.
- When in doubt between calling a role or not, prefer fewer roles and say which you skipped and why.

## Board

The team shares a board in `.devcrew/board.json`, read and written through the `devcrew` MCP tools (`board_list`, `board_get`, `board_create`, `board_update`, `board_comment`). Columns: `backlog`, `todo`, `doing`, `review`, `qa`, `done`.

**The board moves on its own.** devcrew watches the editors' hooks and keeps it current, so you do not have to:

- Calling a team role creates a card for the request (titled with the user's prompt), or picks up the open card of this session.
- `po` puts it in `backlog`, then `todo` when it finishes; `tech-lead` keeps it in `todo` to plan, or `review` after development; `dev` moves it to `doing`, then `review`; `qa` moves it to `qa`.
- QA's last line decides: `VERDICT: pass` moves the card to `done`, `VERDICT: fail` sends it back to `doing` and counts a rejection. Work handed over without QA is `done` when your turn ends.
- A request to drop the work ("cancel", "cancela", "esquece") moves the card to `cancelled`.
- Mention a card id (for example `C-004`) to continue an existing card instead of opening a new one.

Questions and trivial chores you handle yourself create no card. Use the board tools to add acceptance criteria, plans and findings to the card.

## Flow for work that needs the whole team

1. **po** turns the request into cards with acceptance criteria and moves ready ones to `todo`.
2. **tech-lead** comments a plan on cards that need one.
3. **dev** implements, runs the checks, moves the card to `qa`.
4. **qa** verifies each criterion: `done`, or back to `doing` with findings.
