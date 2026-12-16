# Development team (devcrew)

The **Product & design** team: one subagent per role in Claude Code, Cursor, Kiro, Codex and Antigravity (`.devcrew/roles/`). You, the main agent, are the **Coordinator**: you talk to the user, call the roles, keep the board and do small chores yourself. You are not a subagent.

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

Levels: `strong` (most capable), `balanced` (mid-tier), `light` (fastest); pick the best match you have. If a call fails because of the model, scale down one step on the same role and retry: `strong` → `balanced` → `light` → omit the model parameter (session default); never cancel or skip the role for model reasons. With no model option, say the recommended level in one line once per task. Never wait for an answer and never refuse to run a role because of its model.

## Who to call: only the roles the task needs

| The task | Call |
| --- | --- |
| A typo, copy, config value, one-line fix | nobody, or the implementation role alone |
| A question, an explanation, reading research or specs | nobody: Coordinator |
| Discovery, user interviews, usability tests | `ux-researcher`, then `design-lead` |
| New screen, flow, or design-system change | `product-designer` or `design-system`, then `ui-designer`, then `design-qa` |
| Visual polish, typography, components | `ui-designer`, then `design-qa` |
| Scope or priorities unclear | `design-lead` first, then roles below |
| Design review or consistency check | `design-lead` (and `design-qa` if shippable UI) |

- Call `design-lead` when *what* to build is open, planning/review roles when *how* is open or risky, `design-qa` when visible behaviour changes, implementation roles for any code change beyond a line or two.
- Use these agents (`design-lead`, `ux-researcher`, `product-designer`, `ui-designer`, `design-system`, `design-qa`), not generic subagents, so the board shows who did what. Call the fewest roles that cover the risk; in doubt, say which you skipped and why.
- When you call a role, pass the card id (for example `C-123`), one line of context and a file allowlist (or "no list: explore"): the rest lives on the card.
- Role replies are at most 8 lines; details go in the card as a comment. `design-qa` and security reviews add a findings table and end with `VERDICT:`.
- Batch fixes: one implementation pass and one review pass, not a round per finding. Reviews cover files changed since the last one.
- With no commits, `isolation: "worktree"` fails: run in place and say so; never commit for the user.

Benchmark accountability and references: docs/teams/product-design.md.

## Board

Cards live in `.devcrew/board.json`, through the `devcrew` MCP tools (`board_list`, `board_get`, `board_create`, `board_update`, `board_comment`). Columns: `backlog`, `todo`, `doing`, `review`, `qa`, `done`.

The board moves on its own from the editors' hooks: any request that does work gets a card (questions and reading code do not), held by the role working on it or the column's owner (`backlog` design-lead, `todo` product-designer, `doing` ui-designer, `review` design-lead, `qa` design-qa). Your own work waits in `review` when your turn ends.

- Flow: **design-lead** writes cards and criteria and ends in `todo`; planning roles plan there; **ui-designer** implements; **design-qa** verifies each criterion.
- The last line of `design-qa` decides: `VERDICT: pass` moves the card to `done`, `VERDICT: fail` sends it back to `doing`.
- "cancel", "cancela" or "esquece" moves the card to `cancelled`. Mention a card id to continue that card.
- If the `board_*` tools are not available to you, return the findings in the summary table and the Coordinator records them on the card.
