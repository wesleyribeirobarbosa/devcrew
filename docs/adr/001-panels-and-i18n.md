# ADR 001 — Painéis, templates de time e i18n

**Status:** aceito  
**Data:** 2026-12-10  
**Versão alvo:** 0.13.0

## Contexto

O devcrew assumia um único time por projeto (`templates/TEAM.md`). Usuários alternam contextos (engenharia, design, plataforma, jogos, dados) e precisam de painéis distintos com papéis calibrados por referências de mercado, sem perder a configuração customizável de roles.

## Decisões

1. **Painel** = um template de time + N projetos. Cada **projeto** pertence a **exatamente um** painel (`panelId` em `.devcrew/config.json`).
2. Persistência em `~/.devcrew/panels.json` (lista de painéis, `projectIds`, `teamTemplateId`, `lastActiveAt`).
3. **Cinco templates v1:** `software-delivery`, `product-design`, `platform-sre`, `game-development`, `data-ml` em `templates/teams/<id>/`.
4. **Fluxo UI:** splash → **hub multi-painel** (sempre) → clique → dashboard filtrado. Sem atalho “último painel” na v1.
5. **i18n:** PT (padrão ou navegador `pt-*`) e EN via `web/locales/*.json` e toggle no hub.
6. Migração inbox (`hubVersion: 1`): na primeira abertura após a atualização, painéis antigos são limpos e todo projeto fica em **Meus projetos** sem `panelId`; o usuário cria times e arrasta os projetos.

## Consequências

- API `/api/panels` (CRUD) e campos `panels` / `teamTemplates` em `/api/state`.
- `devcrew init --team <id>` escolhe o template na criação do projeto.
- Autoboard e donos de coluna por template via `meta.json` (`columnOwners`, `autoboard.roleKinds`).
- Prévia “escritório” ao criar painel (`panel-preview-open` → confirmar → `POST /api/panels`).
- `TEAM.md` e prompts benchmark dos quatro templates não-software gerados via `scripts/enrich-team-templates.mjs` + `docs/teams/*.md`.

## Referências

- `docs/teams/README.md`
- Plano de fases 0–6 (board / conversa do produto)