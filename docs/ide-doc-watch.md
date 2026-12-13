# Monitor semanal da documentação das IDEs

O devcrew integra-se a **Claude Code**, **Grok Build (Cursor)**, **Kiro**, **Codex** e **Antigravity** via hooks, nomes de eventos e caminhos de projeto (`.cursor/`, `.kiro/hooks/`, etc.). Quando um fornecedor muda a documentação, adapters em `src/adapters/` e o normalizador em `src/server/normalize.ts` podem precisar de ajuste.

## O que roda

| Item | Descrição |
| --- | --- |
| Workflow | [`.github/workflows/ide-doc-watch.yml`](../.github/workflows/ide-doc-watch.yml) — cron **segunda-feira 14:00 UTC** (~11h BRT) e `workflow_dispatch` |
| Script | [`scripts/ide-doc-watch/run.mjs`](../scripts/ide-doc-watch/run.mjs) |
| Fontes | [`scripts/ide-doc-watch/config.json`](../scripts/ide-doc-watch/config.json) (URLs oficiais + termos exigidos) |
| Baseline | [`scripts/ide-doc-watch/baseline.json`](../scripts/ide-doc-watch/baseline.json) (hash SHA-256 do texto extraído) |

## Quando abre issue

- **Alta:** falha ao baixar a doc ou termo obrigatório sumiu da página (ex.: `SubagentStart`, `PreToolUse`, `hooks.json`).
- **Média:** a doc mudou e há trecho com linguagem de breaking/deprecação perto de termos monitorados.

Só reporta trechos de deprecação **novos** (as chaves já vistas ficam na baseline) e não abre issue nova enquanto houver uma aberta do monitor. Issues usam o rótulo **`ide-doc-watch`** e o prefixo **`[ide-doc-watch]`** no título. O fingerprint no título evita duplicar a mesma alerta enquanto a issue estiver aberta.

Mudanças de conteúdo **sem** sinais fortes apenas atualizam a baseline (commit do bot) e registram log no job — sem issue.

## Rodar localmente

```bash
# Atualizar baseline após mudar config.json ou adapters
node scripts/ide-doc-watch/run.mjs --write-baseline --dry-run

# Simular o job (sem criar issue)
node scripts/ide-doc-watch/run.mjs --dry-run

# Simular com criação de issue (precisa de gh auth)
node scripts/ide-doc-watch/run.mjs
```

## Manter o config

Ao alterar `src/adapters/*.ts` (eventos, matchers, paths), revise `requiredTerms` e `watchTerms` do editor correspondente em `config.json`. Os campos `adapter` no config são referência para quem tria a issue.