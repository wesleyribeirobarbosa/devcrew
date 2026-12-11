# Templates de time (painéis)

Cada **painel** no hub usa um **template de time** em `templates/teams/<id>/`. O `devcrew init` padrão usa **`software-delivery`**; escolha outro com `devcrew init --team <id> .`. No hub, **Novo time** cria painéis e você arrasta projetos do inbox.

Além dos cinco templates oficiais, existe **painel custom** (papéis definidos em Settings).

## Visão geral

| ID do template | Rótulo no hub | Uso típico |
| --- | --- | --- |
| `software-delivery` | Entrega de software | Web/apps, engenharia de produto |
| `product-design` | Produto e design | UX, UI, design system |
| `platform-sre` | Plataforma / SRE | Infra, confiabilidade, ferramentas |
| `game-development` | Desenvolvimento de jogos | Design, código e arte de jogos |
| `data-ml` | Dados e ML | Pipelines, modelos, MLOps |

Guias por template: [software-delivery.md](./software-delivery.md), [product-design.md](./product-design.md), [platform-sre.md](./platform-sre.md), [game-development.md](./game-development.md), [data-ml.md](./data-ml.md).

## Papéis padrão por template

Os **ids de agente** são o que você invoca e o que aparece no chão do painel. O chat principal é sempre o **Coordinator** (coordenador).

### `software-delivery` (padrão do `devcrew init`)

| Papel | Agente | Edita código |
| --- | --- | --- |
| Product Owner | `po` | não |
| Tech Lead | `tech-lead` | não |
| Designer | `designer` | só docs de design |
| Developer | `dev` | sim |
| Security Engineer | `security` | só relatórios |
| QA Engineer | `qa` | não |

### `product-design`

| Papel | Agente | Edita código |
| --- | --- | --- |
| Design Lead | `design-lead` | não |
| UX Researcher | `ux-researcher` | não |
| Product Designer | `product-designer` | só docs de design |
| UI Designer | `ui-designer` | sim |
| Design System | `design-system` | sim |
| Design QA | `design-qa` | não |

### `platform-sre`

| Papel | Agente | Edita código |
| --- | --- | --- |
| Platform PM | `platform-pm` | não |
| Platform Engineer | `platform-engineer` | sim |
| SRE | `sre` | não |
| Security | `security` | só relatórios |
| QA | `qa` | não |

### `game-development`

| Papel | Agente | Edita código |
| --- | --- | --- |
| Producer | `producer` | não |
| Game Designer | `game-designer` | não |
| Game Developer | `game-dev` | sim |
| Game Art | `game-art` | specs de arte |
| QA | `qa` | não |

### `data-ml`

| Papel | Agente | Edita código |
| --- | --- | --- |
| Product Owner | `po` | não |
| ML Engineer | `ml-engineer` | sim |
| Data Engineer | `data-engineer` | não |
| ML Ops | `ml-ops` | não |
| QA | `qa` | não |

## Benchmark vs custom

- Papéis em `templates/teams/<id>/roles/` são **benchmark** (briefs calibrados).
- Papéis criados em **Settings > Roles** são **custom**.

## Como usar

```bash
devcrew init
devcrew init --team product-design .
```

Ver [guia do hub](../hub.md) e [ADR 001](../adr/001-panels-and-i18n.md).