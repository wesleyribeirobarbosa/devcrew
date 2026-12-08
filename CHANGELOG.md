# Changelog

All notable changes to devcrew. Versions follow [semantic versioning](https://semver.org).

## [0.1.0] - 2026-12-08

First release.

- **Team in every editor:** Product Owner, Tech Lead, Developer and QA, written once in `.devcrew/roles` and generated as subagents for Claude Code, Cursor and Kiro (`devcrew init`, `devcrew sync`).
- **Intern:** the main agent working without team roles (questions, explanations, small chores) shows up on the dashboard as the Intern.
- **Right-sized teams:** `TEAM.md` and the role descriptions tell the main agent which roles a task needs, from none for a question to the whole team for an unclear feature.
- **Automatic board:** cards are created when a team role starts. Roles move them through `backlog → todo → doing → review → qa → done`. QA's `VERDICT: fail` sends a card back and counts the rejection, and "cancel" moves it to `cancelled`. Kiro spec tasks get their own cards. Every move is kept in the card's history.
- **Board over MCP:** `board_list`, `board_get`, `board_create`, `board_update`, `board_comment`, `team_roles`, shared by all editors.
- **Monitor-only dashboard** (`devcrew serve`): the team strip, a read-only kanban with card details and history, a live feed and sessions from all three editors, with filters per editor and per project. It listens on 127.0.0.1 only.
- **Safe setup:** existing hooks, MCP servers, settings and `CLAUDE.md` content are merged, never overwritten. Role files you edited are kept on `sync`, untouched ones are updated, and new roles are added.
