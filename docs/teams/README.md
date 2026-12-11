# Team templates (panels)

Each **panel** on the hub uses one **team template** from `templates/teams/<id>/`. When you run `devcrew init`, the default is **`software-delivery`**; pick another with `devcrew init --team <id> .`. You can also create panels from the hub (**New team**) and assign projects by drag-and-drop.

Besides these five official templates, the hub supports a **custom panel** (roles you define in Settings).

## Overview

| Template ID | Hub label (typical) | Best for |
| --- | --- | --- |
| `software-delivery` | Software delivery | Web/apps, general product engineering |
| `product-design` | Product & design | UX research, product/UI design, design system |
| `platform-sre` | Platform / SRE | Infra, reliability, platform tooling |
| `game-development` | Game development | Games — design, code, art |
| `data-ml` | Data & ML | Pipelines, models, MLOps |

Per-template guides (accountability, when to call whom): [software-delivery.md](./software-delivery.md), [product-design.md](./product-design.md), [platform-sre.md](./platform-sre.md), [game-development.md](./game-development.md), [data-ml.md](./data-ml.md).

## Default roles by template

Agent ids are what you invoke (`Use the dev agent…`) and what appear on the dashboard floor. Every template also uses the main chat agent as **Coordinator** (not a subagent file on `software-delivery`; listed in other templates’ `TEAM.md` for instructions).

### `software-delivery` (default on `devcrew init`)

| Role | Agent | Edits code |
| --- | --- | --- |
| Product Owner | `po` | no |
| Tech Lead | `tech-lead` | no |
| Designer | `designer` | design docs only |
| Developer | `dev` | yes |
| Security Engineer | `security` | reports only |
| QA Engineer | `qa` | no |

### `product-design`

| Role | Agent | Edits code |
| --- | --- | --- |
| Design Lead | `design-lead` | no |
| UX Researcher | `ux-researcher` | no |
| Product Designer | `product-designer` | design docs only |
| UI Designer | `ui-designer` | yes |
| Design System | `design-system` | yes |
| Design QA | `design-qa` | no |

### `platform-sre`

| Role | Agent | Edits code |
| --- | --- | --- |
| Platform PM | `platform-pm` | no |
| Platform Engineer | `platform-engineer` | yes |
| SRE | `sre` | no |
| Security | `security` | reports only |
| QA | `qa` | no |

### `game-development`

| Role | Agent | Edits code |
| --- | --- | --- |
| Producer | `producer` | no |
| Game Designer | `game-designer` | no |
| Game Developer | `game-dev` | yes |
| Game Art | `game-art` | design docs / art specs |
| QA | `qa` | no |

### `data-ml`

| Role | Agent | Edits code |
| --- | --- | --- |
| Product Owner | `po` | no |
| ML Engineer | `ml-engineer` | yes |
| Data Engineer | `data-engineer` | no |
| ML Ops | `ml-ops` | no |
| QA | `qa` | no |

## Benchmark vs custom roles

- Roles shipped under `templates/teams/<id>/roles/*.md` are **benchmark** roles (calibrated briefs; see each template doc).
- Roles you add in **Settings > Roles** are **custom** for that project or custom panel.

## How to use

```bash
devcrew init                          # software-delivery
devcrew init --team game-development .
devcrew init --team data-ml .
```

Set `teamTemplateId` / `panelId` in `.devcrew/config.json`, or use the hub inbox. See [hub guide](../hub.md) and [ADR 001](../adr/001-panels-and-i18n.md).