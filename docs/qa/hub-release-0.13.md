# QA — Hub multi-painel e release 0.13.0

**Data:** 2026-12-10  
**Escopo:** splash → hub → inbox → criar time (prévia escritório) → painel filtrado; i18n PT/EN; templates de time; autoboard por `roleKinds`.

## Checklist

| # | Cenário | Resultado |
| --- | --- | --- |
| 1 | Migração `hubVersion: 1` — painéis legados removidos, projetos na inbox | Coberto por `test/panels.test.ts` |
| 2 | CRUD painéis + duplicata de template oficial | Coberto por `test/panels.test.ts` |
| 3 | `columnOwners` / `roleKinds` nos 5 templates | Coberto por `test/teamBoard.test.ts`, `test/teamTemplateContent.test.ts` |
| 4 | Frontend `node --check` (hub, settings, view) | CI local `npm run check:web` |
| 5 | Prévia escritório antes de `POST /api/panels` | Implementado em `web/js/hub.js` (`panel-preview-open`) |
| 6 | Demo `?demo` removido | Sem `demo.js` / controles demo no bundle |
| 7 | Help hub só texto | `renderHubHelp()` |
| 8 | Card Novo time (`hub.newTeam`) | `addTeamHubCard()` |

## Regressão manual sugerida

1. `devcrew serve` → splash → hub com **Meus projetos**.
2. **Novo time** → escolher template → modal com chão → **Criar painel**.
3. Arrastar projeto da inbox para o card do time; abrir painel.
4. Alternar PT/EN no hub; textos de help e picker atualizam.
5. Settings do painel: papéis com tag **padrão** nos benchmarks.

## VERDICT: pass

Automação: 335+ testes Vitest + `check:web`. Itens visuais 5–7 validados por inspeção de código e checklist acima; recomenda-se smoke manual antes de publicar no npm.