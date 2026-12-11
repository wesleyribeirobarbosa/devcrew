# Hub: WSL e Windows no mesmo painel

Quando você roda `devcrew serve` no **WSL** (ou no Windows com o par acessível), o hub pode mostrar **dois mundos** sem trocar de URL: o ambiente onde o servidor está rodando (**principal**) e o `~/.devcrew` do outro sistema (**par**), em modo somente leitura.

## O que você vê no hub

1. **Filtro de ambiente** na barra do hub (quando o par existe): **Todos** | nome do ambiente principal (ex. WSL) | nome do par (ex. Windows).
2. **Cards de time** dos dois lados na mesma grade (com filtro **Todos**) ou só de um ambiente.
3. Badge no card quando o painel é do **par** (somente leitura).
4. Ao **abrir** um painel do par, o dashboard mostra projetos, quadro e atividade daquele `~/.devcrew`, com o selo **somente leitura (par)** — arrastar cards, arquivar e criar painéis ficam bloqueados.

Voltar ao **Hub** restaura o ambiente principal automaticamente.

## Requisitos

| Situação | O que precisa |
|----------|----------------|
| Servidor no WSL | Pasta `C:\Users\<você>\.devcrew` acessível (Windows montado em `/mnt/c/...`). Hooks do editor no Windows continuam drenando para o spool; o painel no WSL já unifica eventos do Windows no ambiente **principal**. |
| Servidor no Windows | `wsl.exe` no PATH e distro com `~/.devcrew` (ou defina `DEVCREW_WSL_HOME` com o caminho absoluto da pasta `.devcrew` no WSL). |

Se o par não for encontrado, o hub funciona como antes — só o ambiente principal.

## Variáveis úteis

- `DEVCREW_WSL_HOME` — caminho da pasta `.devcrew` no WSL quando o servidor roda no Windows.
- `DEVCREW_WSL_DISTRO` / `WSL_DISTRO_NAME` — distro usada para descobrir o home no WSL.

## Limitações (0.14.0)

- O **par** é **snapshot**: não há SSE em tempo real do outro OS; sessões “ao vivo” no card usam os últimos eventos gravados em `events.jsonl` do par.
- **IDs de painel** iguais nos dois lados são raros; o hub distingue pelo `data-env` (`primary` / `peer`).
- Edições (painéis, inbox, quadro) só no ambiente **principal** — onde o `devcrew serve` está rodando.

## Mais leitura

- [Hub de painéis](hub.md)
- [Windows, WSL no README](../docs/README.pt-BR.md#windows-wsl-linux-e-macos) (seção do manual PT)