# QA — Hub dual-ambiente WSL/Windows (release 0.14.0)

Gate manual recomendado antes de considerar a release fechada no seu ambiente real.

## Pré-requisitos

- `devcrew serve` no **WSL** (ou no Windows com par WSL acessível).
- Pasta **`C:\Users\<você>\.devcrew`** montada no WSL **ou** `DEVCREW_WSL_HOME` apontando para o `.devcrew` do WSL quando o serve roda no Windows.
- Pelo menos **um painel ou projeto** no par (senão o filtro de ambiente não aparece).

## Checklist

| # | Cenário | Esperado |
|---|---------|----------|
| 1 | `GET /api/state` | Objeto `environments` com `primary` e `peer` (`peer.writable === false`). |
| 2 | Hub — filtro | Botões **Todos**, label do principal e do par. |
| 3 | Hub — filtro **Windows** | Só cards do par; sem botão excluir painel. |
| 4 | Abrir painel do par | Selo **somente leitura (par)**; **Projects** vazio ou lista do Windows; sem edição. |
| 5 | Settings no painel par | Toast de somente leitura; nenhuma gravação. |
| 6 | **Hub** de volta | Ambiente principal restaurado; filtro e cards WSL normais. |
| 7 | DnD inbox → card par | Drop ignorado / sem `POST` bem-sucedido. |

## Automação

```bash
npm test   # check:web + check:locale + vitest (incl. environments + dashboard-model)
npm run build
```

## Publicação

Tag `v0.14.0` alinhada a `package.json`; workflow **Release** publica npm + anexa `devcrew.tgz` na GitHub release (ver README — Shipping a version).