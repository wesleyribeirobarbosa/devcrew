# Gate de release — dois QA em paralelo (interface inteira)

**Quando:** antes de tag `v*` / publish npm. **Não** publicar se qualquer QA terminar com `VERDICT: fail`.

Automação obrigatória (local e CI):

```bash
npm test                    # inclui check:web + vitest
npm run check:locale        # paridade en/pt + anti-regressão de strings fixas
```

---

## QA A — Hub, splash, locales e Settings

**Agente:** `qa` (modelo strong)  
**Raiz:** repositório devcrew

### Escopo

1. Paridade `web/locales/en.json` ↔ `pt.json` (`hub.*`, `dash.*`, `settings.*`) — `npm run check:locale`.
2. Hub: splash → **Meus projetos** / inbox → **Novo time** → prévia → criar painel → abrir painel.
3. Toggle **PT / EN** no hub: zero mistura de idiomas no hub, help, picker, cards, resumo.
4. **Settings** (painel custom): títulos, abas, sync, tags benchmark — tudo no idioma ativo.
5. `http://127.0.0.1:4747/?hub-demo` (localhost): smoke visual sem erro no console.

### Entregável

- Tabela: área | passo | esperado | obtido | P0/P1/P2
- Lista de strings ainda fixas em JS/HTML (arquivo:linha)
- Última linha: `VERDICT: pass` ou `VERDICT: fail`

---

## QA B — Painel (dashboard filtrado), Projetos, Board, Activity, Usage

**Agente:** `qa` (modelo strong)  
**Raiz:** repositório devcrew

### Escopo

1. Com locale **PT**: barra **Projetos**, **Configurações**, **Hub**, chips, alerta “aguardando”.
2. Popover **Projetos**: seções Ativos/Inativos/…; menu ⋯ — **Arquivar**, **Enviar para Meus projetos**, **Remover** (tudo PT).
3. Repetir com locale **EN** — tudo EN (incluindo o mesmo menu).
4. Abas **Quadro** / **Atividade**; lista “aguardando”; popover **Uso**; filtro de editores.
5. Board: colunas, card vazio, projeto **watched**; toast ao mover para inbox / arquivar.
6. Erro **Forbidden**: toast localizado (não `Forbidden.` cru).

### Entregável

- Checklist por região (hub já coberto por A; foco no painel)
- Regressões i18n P0
- Última linha: `VERDICT: pass` ou `VERDICT: fail`

---

## Coordinator

1. Disparar **QA A** e **QA B** em **paralelo** (dois subagentes `qa`).
2. Se um falhar → card volta para `dev`; corrigir; repetir gate.
3. Só após **dois** `VERDICT: pass` + `npm test` verde → preparar `CHANGELOG` e **pedir aprovação explícita do usuário** antes de tag/npm.
4. **Nunca** publicar release sem o usuário mandar.

### Dois dev em paralelo (i18n completo)

| Dev | Escopo | Run |
| --- | --- | --- |
| [Dev A](9c9d480c-cfae-49a8-8859-23a9c2780ecf) | `model.js`, `main.js`, splash, `i18n.js`, chaves base | OK |
| [Dev B](ff19361c-1a6a-4dc5-9461-4a4ead707765) | `view.js` inteiro + chaves `dash.*` | OK |

### Dois QA por idioma

| QA | Locale | Run |
| --- | --- | --- |
| [QA PT](db277f9b-4710-4284-8f1f-d00553ae079f) | pt | fail → corrigido (shell HTML, `#conn`, `col.short` PT) |
| [QA EN](4e2ed8bc-a831-4fe4-b7a9-81522c79b8ee) | en | pass estático; `npm test` verde local |

## Histórico

| Versão | QA A | QA B | Notas |
| --- | --- | --- | --- |
| 0.13.6 | [QA A](7fb7e717-b8fb-4bea-91a0-dc10bdb63384) **fail** | [QA B](ca54669c-45c9-47f7-9f0a-888360ff3922) **fail** | Tag saiu antes do gate; menu ⋯ OK; Activity/Usage/Board ainda com EN fixo. |
| 0.13.7+ | Rodar dois `qa` em paralelo de novo após `dev` | Idem | Exigir `npm test` (incl. `check:locale`) verde + dois `VERDICT: pass`. |
| 0.14.0 | Hub dual-env: `npm test` + checklist [dual-env-release-0.14.md](dual-env-release-0.14.md) | Smoke WSL + `C:\Users\…\.devcrew` | API `environments`, filtro hub, painel par read-only, Hub restaura primary. |