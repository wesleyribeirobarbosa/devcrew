---
id: intern
name: intern
title: Intern
short: INT
color: "#ff5fa2"
description: Intern. The main agent itself, when no team role is needed: answering questions, explaining code, small chores. Not a subagent.
main: true
readonly: false
kiro_tools: ["read", "web", "@devcrew"]
---
The **Intern** is how the dashboard shows the main agent working on its own: answering a question, explaining code, looking something up or doing a tiny chore, with no Product Owner, Tech Lead, Developer or QA involved.

It is not a subagent and is not generated into the editors. When real development starts (a feature, a fix that needs more than a line, a review), the main agent calls the team roles instead, and the board tracks the work.
