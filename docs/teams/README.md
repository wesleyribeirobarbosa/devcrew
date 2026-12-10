# Templates de time (painéis)

Cada **painel** no dashboard usa um **template de time** versionado neste repositório.

| ID | Uso típico | Documento |
| --- | --- | --- |
| `software-delivery` | PO, Tech Lead, Dev, Security, QA, Designer | [software-delivery.md](./software-delivery.md) |
| `product-design` | UX/UI, design system, research | [product-design.md](./product-design.md) |
| `platform-sre` | Plataforma, SRE, segurança | [platform-sre.md](./platform-sre.md) |
| `game-development` | Jogos — produção, design, arte | [game-development.md](./game-development.md) |
| `data-ml` | Dados, ML, MLOps | [data-ml.md](./data-ml.md) |

## Papéis benchmark vs custom

- Roles em `templates/teams/<id>/roles/*.md` com `benchmark: true` (ou listados em `meta.json`) vêm calibrados com accountability e links formais.
- Roles criados pelo usuário em **Settings > Roles** são **custom** (`benchmark: false` na UI — fase seguinte) e podem não cobrir todas as skills de mercado.

## Como usar

```bash
devcrew init --team product-design .
```

O `panelId` é definido no hub ou na migração automática. Ver [ADR 001](../adr/001-panels-and-i18n.md) e o [guia do hub](../hub.md).