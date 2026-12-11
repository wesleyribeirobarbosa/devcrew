# Hub de painéis (dashboard)

Guia do hub introduzido na **0.13.x**: como organizar projetos em times, abrir o painel filtrado e configurar papéis por painel.

## Fluxo

1. **Splash** — logo e barra de progresso até a primeira carga da API (`prefers-reduced-motion` respeitado).
2. **Hub** — visão geral de times, inbox e resumo de atividade.
3. **Painel** — clique num card de time: chão da equipe, quadro e atividade **só** dos projetos daquele painel.

Volte ao hub pelo botão **Hub** na barra superior (ou pelo logo).

### WSL + Windows no mesmo hub

Com `devcrew serve` no WSL (ou no Windows com o par acessível), o hub pode listar painéis do **outro** ambiente em somente leitura. Veja [Ambientes WSL e Windows](ambientes-wsl-windows.md).

```mermaid
flowchart LR
  splash[Splash] --> hub[Hub]
  hub -->|arrastar projeto| hub
  hub -->|clique no card| panel[Painel filtrado]
  panel -->|Hub| hub
```

## Meus projetos (inbox)

- Lista repositórios **sem** `panelId` em `.devcrew/config.json`.
- **Arraste** cada chip para um card de time abaixo.
- Ao remover um projeto do painel: menu **Projects** → **Enviar para Meus projetos** (desassocia do painel; o repo continua no devcrew).

Regra: **um projeto pertence a no máximo um painel**.

## Resumo no topo do hub

Três colunas compactas (sem feed ruidoso):

| Coluna | Conteúdo |
| --- | --- |
| **IDEs (24h)** | Editores com sessão recente e tempo agregado |
| **Projetos ativos** | Projetos com atividade recente e painel de destino |
| **Por time** | Barras por painel (quantidade de cards abertos / atividade) |

## Cards de time

Cada painel mostra:

- Nome do template (SOFTWARE, GAMES, …) e estado **Ao vivo** ou **Idle**.
- Contagem de projetos e cards; última atividade (`ago`).
- **Heatmap do quadro** — barras por coluna (BL → DN: backlog, todo, doing, review, qa, done).
- Ícones dos papéis do template (mesas no chão quando você abre o painel).

Ações no card:

- **Clique** — abre o painel.
- **ℹ** — sobre o time (template e papéis).
- **Excluir** — remove o painel (projetos voltam ao inbox).

## Novo time

1. **New team** / **Novo time**.
2. Escolha um template (`software-delivery`, `product-design`, `platform-sre`, `game-development`, `data-ml`) ou painel custom.
3. **Prévia do escritório** — confirme o layout de mesas antes de criar.
4. Arraste projetos do inbox para o card novo.

Criar projeto já com template:

```bash
devcrew init --team product-design .
```

Documentação por template e **tabela de papéis padrão de cada time**: [docs/teams/README.md](./teams/README.md) ([PT](./teams/README.pt-BR.md)).

## Painel (dashboard filtrado)

![Hub com dados de exemplo (localhost `?hub-demo`)](./hub-demo.png)

### Barra superior (duas linhas)

| Linha | Conteúdo |
| --- | --- |
| 1 | Logo, **Hub**, **Settings**, conexão, selo **monitor only** |
| 2 | Chip **All**, chips por projeto ativo, **Projects**, uso por editor |

- **Settings** — papéis do painel atual (lista, criar, editar, excluir, **sync**). Papéis *benchmark* do template têm etiqueta **padrão**; customizações ficam em `.devcrew/roles/*.md` do projeto.
- **Motion** — animação do chão segue preferência do sistema; não há toggle na barra na 0.13.

### Projetos no menu Projects

- **Archive** / **Restore** — oculta ou restaura na visão geral.
- **Remove from the dashboard** — apaga eventos em `~/.devcrew` (código e quadro do repo intactos).
- **Enviar para Meus projetos** — só quando o projeto está num painel; volta ao inbox.

### Idioma

Toggle **PT** / **EN** no hub (`web/locales/`). Padrão: navegador `pt-*` → português.

## Persistência

| O quê | Onde |
| --- | --- |
| Lista de painéis | `~/.devcrew/panels.json` |
| Painel do projeto | `.devcrew/config.json` → `panelId` |
| Papéis | `.devcrew/roles/*.md` por projeto |
| Registry de projetos | `~/.devcrew/projects.json` |

### Migração inbox (`hubVersion: 1`)

Na primeira abertura após atualizar para 0.13, painéis automáticos antigos são limpos; todo projeto fica **sem** painel até você reorganizar no hub. Detalhes: [ADR 001](./adr/001-panels-and-i18n.md).

## Registry e desenvolvimento

- **`DEVCREW_HOME`** deve apontar para `~/.devcrew` no uso normal. Se apontar para pasta em `/tmp`, o CLI avisa — pastas `mkdtemp('devcrew-')` de testes **não** entram no registry.
- **`devcrew sync --all`** sincroniza só projetos reais registrados; sandboxes de vitest são ignorados (0.13.1+).

## API (dashboard)

- `GET /api/state` — `panels`, `teamTemplates`, `projects`.
- `POST/DELETE /api/panels` — CRUD de painéis.
- `POST /api/panels/:id/projects` — atribuir projeto.
- `DELETE /api/panels/:id/projects/:projectId` — devolver ao inbox.

## Ilustração (`?hub-demo`)

Em **localhost**, `http://127.0.0.1:4747/?hub-demo` carrega um snapshot fictício (vários times, projetos no inbox, cinco IDEs, cards no heatmap). Serve só para documentação e capturas — não altera `~/.devcrew`.

## Capturas

| Arquivo | O quê |
| --- | --- |
| [hub-demo.png](./hub-demo.png) | Hub ilustrativo (dados fake via `?hub-demo`) |
| [hub-panel.png](./hub-panel.png) | Painel filtrado: chão, quadro, atividade (exemplo real) |
| [card.png](./card.png) | Detalhe de um card |
| [demo.gif](./demo.gif) | GIF do README: multi-projeto / multi-editor no quadro |