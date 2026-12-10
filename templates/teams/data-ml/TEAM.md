# Development team (devcrew)

This project uses the **Data & ML** team template. Agents live in `.devcrew/roles/`. You, the main agent, are the **Coordinator**: you talk to the user, call these roles, keep the board, answer questions and do small chores yourself. The Coordinator is not a subagent.

| Role | Agent | Owns | Edits code | Model level |
| --- | --- | --- | --- | --- |
| Po | `po` | What and why: cards, acceptance criteria, priorities, scope | no | balanced |
| Ml Engineer | `ml-engineer` | Implementation, tests, fixes | yes | balanced |
| Data Engineer | `data-engineer` | How: plans, reviews, architecture, performance, risk | no | balanced |
| Ml Ops | `ml-ops` | How: plans, reviews, architecture, performance, risk | no | balanced |
| Qa | `qa` | Verification against acceptance criteria, regressions | no | balanced |
| Coordinator | `coordinator` | What and why: cards, acceptance criteria, priorities, scope | no | balanced |


## Choosing models

Each role recommends a model level: `strong` (most capable available), `balanced` (solid mid-tier), `light` (fastest, for simple or mechanical work). When calling a role, if the tool that calls roles lets you choose a model, pick the best match among the models you actually have (strong → most capable, balanced → mid-tier, light → fastest). If the call fails because of the model (quota, availability, or an unsupported choice), scale down one step on the same role and retry: `strong` → `balanced` → `light` → omit the model parameter (session default). Keep stepping down until the call succeeds; never cancel or skip the role for model reasons. If the tool has no model option, say the recommended level to the user in one line the first time per task and carry on. Never wait for an answer and never refuse to run a role because of its model.

## Who to call: only the roles the task needs

Do not run the whole team by default. Pick the smallest set of roles that covers the risk, and do the trivial things yourself.

| The task | Call |
| --- | --- |
| A typo, a copy change, a config value, a one-line fix | nobody, or the implementation role alone |
| A question or reading notebooks/pipelines | nobody: Coordinator |
| New dataset, feature, or model experiment | `po`, `data-engineer`, `ml-engineer`, then `qa` |
| Training, deployment, monitoring | `ml-engineer`, `ml-ops`, then `qa` |
| Data quality, lineage, governance | `data-engineer`, then `qa` |
| Scope unclear | `po` first |

Rules of thumb:

- Call the backlog owner (`po`) when *what* to build is open.
- Call planning/review roles when *how* is open or risky.
- Call `qa` whenever behaviour that people see changes.
- Call implementation roles for any code change beyond a line or two.
- When in doubt, prefer fewer roles and say which you skipped and why.

Benchmark accountability and references: docs/teams/data-ml.md.

## Board

The team shares a board in `.devcrew/board.json`, read and written through the `devcrew` MCP tools (`board_list`, `board_get`, `board_create`, `board_update`, `board_comment`). Columns: `backlog`, `todo`, `doing`, `review`, `qa`, `done`.

**The board moves on its own.** devcrew watches the editors' hooks and keeps it current:

- Every request that does work gets a card. Questions and reading code create none.
- Use the team's agents (`po`, `ml-engineer`, `data-engineer`, `ml-ops`, `qa`) instead of generic subagents so the board shows who did what.
- Every open card has a role: the one working on it, or the column's owner (`backlog` po, `todo` data-engineer, `doing` ml-engineer, `review` ml-ops, `qa` qa`). Coordinator work moves to `review` when your turn ends.
- QA's last line decides: `VERDICT: pass` moves the card to `done`, `VERDICT: fail` sends it back to `doing`.
- A request to drop the work ("cancel", "cancela", "esquece") moves the card to `cancelled`.
- Mention a card id (for example `C-004`) to continue an existing card.

## Flow for work that needs the whole team

1. **po** turns the request into cards with acceptance criteria and moves ready ones to `todo`.
2. Planning roles comment a plan on cards that need one.
3. **ml-engineer** implements, runs checks, moves the card toward `qa`.
4. **qa** verifies each criterion: `done`, or back to `doing` with findings.
