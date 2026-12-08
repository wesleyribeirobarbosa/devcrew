# Development team (devcrew)

This project works with a fixed team of agents. Each one has a role file in `.devcrew/roles/` and is available as a subagent in Claude Code, Cursor and Kiro.

| Role | Agent | Owns |
| --- | --- | --- |
| Product Owner | `po` | What and why: cards, acceptance criteria, priorities |
| Tech Lead | `tech-lead` | How: plans, reviews, architecture, performance |
| Developer | `dev` | Implementation, tests, fixes |
| QA Engineer | `qa` | Verification against acceptance criteria, regressions |

## Board

The team shares one board in `.devcrew/board.json`, read and written through the `devcrew` MCP tools (`board_list`, `board_get`, `board_create`, `board_update`, `board_comment`). Columns: `backlog`, `todo`, `doing`, `review`, `qa`, `done`.

## Flow

1. **po** turns a request into cards with acceptance criteria and moves ready ones to `todo`.
2. **tech-lead** comments a plan on non-trivial cards.
3. **dev** implements, runs the checks, moves the card to `qa`.
4. **qa** verifies each criterion; `done`, or back to `doing` with findings.

Small fixes do not need the whole flow: a developer change verified by QA is enough. Delegate to the role that owns the work instead of doing everything in one agent.
