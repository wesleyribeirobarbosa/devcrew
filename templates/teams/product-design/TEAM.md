# Development team (devcrew)

This project uses the **Product & design** team template. Agents live in `.devcrew/roles/`. You, the main agent, are the **Coordinator**: you talk to the user, call these roles, keep the board, answer questions and do small chores yourself. The Coordinator is not a subagent.

| Role | Agent | Owns | Edits code | Model level |
| --- | --- | --- | --- | --- |
| Design Lead | `design-lead` | How: plans, reviews, architecture, performance, risk | no | balanced |
| Ux Researcher | `ux-researcher` | What and why: cards, acceptance criteria, priorities, scope | no | balanced |
| Product Designer | `product-designer` | Look and feel: UI/UX, layouts, tokens, art specs | design docs only | balanced |
| Ui Designer | `ui-designer` | Implementation, tests, fixes | yes | balanced |
| Design System | `design-system` | Implementation, tests, fixes | yes | balanced |
| Design Qa | `design-qa` | Verification against acceptance criteria, regressions | no | balanced |
| Coordinator | `coordinator` | What and why: cards, acceptance criteria, priorities, scope | no | balanced |


## Choosing models

Each role recommends a model level: `strong` (most capable available), `balanced` (solid mid-tier), `light` (fastest, for simple or mechanical work). When calling a role, if the tool that calls roles lets you choose a model, pick the best match among the models you actually have (strong → most capable, balanced → mid-tier, light → fastest). If the call fails because of the model (quota, availability, or an unsupported choice), scale down one step on the same role and retry: `strong` → `balanced` → `light` → omit the model parameter (session default). Keep stepping down until the call succeeds; never cancel or skip the role for model reasons. If the tool has no model option, say the recommended level to the user in one line the first time per task and carry on. Never wait for an answer and never refuse to run a role because of its model.

## Who to call: only the roles the task needs

Do not run the whole team by default. Pick the smallest set of roles that covers the risk, and do the trivial things yourself.

| The task | Call |
| --- | --- |
| A typo, a copy change, a config value, a one-line fix | nobody, or the implementation role alone |
| A question, an explanation, reading research or specs | nobody: Coordinator |
| Discovery, user interviews, usability tests | `ux-researcher`, then `design-lead` |
| New screen, flow, or design-system change | `product-designer` or `design-system`, then `ui-designer`, then `design-qa` |
| Visual polish, typography, components | `ui-designer`, then `design-qa` |
| Scope or priorities unclear | `design-lead` first, then roles below |
| Design review or consistency check | `design-lead` (and `design-qa` if shippable UI) |

Rules of thumb:

- Call the backlog owner (`design-lead`) when *what* to build is open.
- Call planning/review roles when *how* is open or risky.
- Call `design-qa` whenever behaviour that people see changes.
- Call implementation roles for any code change beyond a line or two.
- When in doubt, prefer fewer roles and say which you skipped and why.

Benchmark accountability and references: docs/teams/product-design.md.

## Board

The team shares a board in `.devcrew/board.json`, read and written through the `devcrew` MCP tools (`board_list`, `board_get`, `board_create`, `board_update`, `board_comment`). Columns: `backlog`, `todo`, `doing`, `review`, `qa`, `done`.

**The board moves on its own.** devcrew watches the editors' hooks and keeps it current:

- Every request that does work gets a card. Questions and reading code create none.
- Use the team's agents (`design-lead`, `ux-researcher`, `product-designer`, `ui-designer`, `design-system`, `design-qa`) instead of generic subagents so the board shows who did what.
- Every open card has a role: the one working on it, or the column's owner (`backlog` design-lead, `todo` product-designer, `doing` ui-designer, `review` design-lead, `qa` design-qa`). Coordinator work moves to `review` when your turn ends.
- QA's last line decides: `VERDICT: pass` moves the card to `done`, `VERDICT: fail` sends it back to `doing`.
- A request to drop the work ("cancel", "cancela", "esquece") moves the card to `cancelled`.
- Mention a card id (for example `C-004`) to continue an existing card.

## Flow for work that needs the whole team

1. **design-lead** turns the request into cards with acceptance criteria and moves ready ones to `todo`.
2. Planning roles comment a plan on cards that need one.
3. **ui-designer** implements, runs checks, moves the card toward `qa`.
4. **design-qa** verifies each criterion: `done`, or back to `doing` with findings.
