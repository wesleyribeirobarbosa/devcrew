# devcrew

*[Read in English](../README.md)*

**Equipes de agentes para Claude Code, Grok Build (antigo Cursor), Kiro, Codex e Antigravity — cinco templates oficiais (software, produto/design, plataforma/SRE, jogos, dados/ML) ou painéis custom, quadro automático, hub de painéis e dashboard local.**

[![CI](https://github.com/wesleyribeirobarbosa/devcrew/actions/workflows/ci.yml/badge.svg)](https://github.com/wesleyribeirobarbosa/devcrew/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/wesleyribeirobarbosa/devcrew?color=ff5fa2)](https://github.com/wesleyribeirobarbosa/devcrew/releases/latest)
![Node](https://img.shields.io/badge/node-%E2%89%A520-05f5ff)
![Licença](https://img.shields.io/badge/licen%C3%A7a-MIT-b6ff3b)

![Hub devcrew: inbox Meus projetos, cards de time com heatmap do quadro e resumo de atividade (dados de exemplo)](https://cdn.jsdelivr.net/npm/@bytecode.std/devcrew/docs/hub-demo.png)

![Demo do devcrew: três projetos ao mesmo tempo, Claude Code, Grok Build e Kiro trabalhando, cards andando pelo quadro, o QA reprovando e depois aprovando um card](https://cdn.jsdelivr.net/npm/@bytecode.std/devcrew/docs/demo.gif)

<sub>Ilustração do hub (`?hub-demo` em localhost). GIF de exemplo: três projetos, três editores, cards no quadro, uso do plano e detalhes de um card. Depois da splash, o painel ao vivo abre o [hub de painéis](hub.md) (0.13+) para organizar repositórios em times.</sub>

Você escreve os papéis uma vez. O devcrew transforma esses papéis em subagentes nos cinco editores, ensina quando vale chamar cada um, dá a eles um quadro compartilhado e roda um painel local que mostra o que cada agente está fazendo, em cada editor, na hora.

**O devcrew nunca faz o trabalho.** Ele não roda agentes, não chama modelos e não edita código. Quem trabalha são os seus editores; o devcrew configura, observa e mantém o quadro em dia.

- **Escolha o formato do time, um sync em todos os editores.** Cinco templates com papéis benchmark — padrão **`software-delivery`** (`po`, `tech-lead`, `designer`, `dev`, `security`, `qa`); também **`product-design`**, **`platform-sre`**, **`game-development`**, **`data-ml`** ou painel **custom**. `devcrew init --team game-development .` (ou escolha no hub). Os papéis viram subagentes nos cinco editores a partir de `.devcrew/roles`. Lista completa: [docs/teams/README.pt-BR.md](teams/README.pt-BR.md).
- **Um quadro que anda sozinho.** Chamar um papel cria o card, cada papel move o card, o veredito do QA conclui ou reprova, e "cancela" descarta. Tudo a partir dos hooks dos editores. Os agentes escrevem critérios e achados por um servidor MCP, então o mesmo card segue o trabalho do Grok Build para o Claude Code e para o Kiro.
- **Um painel ao vivo.** Os hooks dos editores mandam cada prompt, uso de ferramenta, edição de arquivo e início/fim de subagente para `http://127.0.0.1:4747`. Você vê todos os projetos de uma vez, qual papel está trabalhando, onde, em quê e com qual modelo, e o quanto cada editor está perto do limite do plano. O agente principal aparece como **Coordinator** (coordenador): ele conversa com você, chama os papéis e cuida do quadro, e acende quando trabalha sozinho (uma pergunta, uma olhada rápida).
- **Os papéis certos, não todos.** As instruções da equipe dizem ao agente principal para chamar só os papéis que a tarefa precisa: um erro de digitação não precisa de ninguém, um bug claro precisa de `dev` e `qa`, uma feature vaga começa pelo `po`.
- **Só monitora.** O painel não tem botões que iniciam agentes ou mudam o seu código. Além de arquivar ou tirar um projeto da visão dele, ele só edita a sua equipe: **Settings > Roles** altera `.devcrew/roles/*.md` e roda `devcrew sync`.
- **Só local.** O servidor escuta em 127.0.0.1, recusa outros hosts e origens e guarda o log em `~/.devcrew`.

## Começo rápido

Requer Node.js 20+.

```bash
npm install -g @bytecode.std/devcrew
```

**Alternativa (tarball da release no GitHub):** se o registry npm não estiver acessível ou você precisar do asset de uma release específica:

```bash
npm install -g https://github.com/wesleyribeirobarbosa/devcrew/releases/latest/download/devcrew.tgz
```

```bash
cd seu-projeto
devcrew init
```

Reinicie o Claude Code, o Grok Build, o Kiro, o Codex e o Antigravity (ou reabra o projeto) para eles carregarem os hooks, os agentes e o servidor MCP. Depois trabalhe normalmente. O painel fica em http://127.0.0.1:4747.

**O painel roda sozinho.** Ninguém precisa rodar `devcrew serve` nem deixar um terminal aberto: o `devcrew init`, todo editor (pelo servidor MCP do devcrew) e todo hook sobem o painel em segundo plano quando ele não está rodando, e os eventos esperam num spool enquanto isso. Depois de uma atualização, o primeiro deles troca a versão antiga que ainda estiver rodando. O log fica em `~/.devcrew/serve.log`; `devcrew status` e `devcrew stop` existem se você quiser, e `DEVCREW_NO_AUTOSTART=1` desliga a subida automática. O agente principal chama os papéis que a tarefa precisa, ou você chama um pelo nome:

> O pulo está flutuante no celular, corrige.
> *(bug claro: o agente chama `dev` e depois `qa`)*

> Usa o po para transformar "um modo de desafio diário" em cards.

Instale o devcrew de forma global: os editores iniciam o servidor MCP com o comando `devcrew`, então ele precisa ficar no PATH. Para atualizar depois de instalar pelo npm, rode `devcrew update` (instala a versão mais recente no [registry npm](https://www.npmjs.com/package/@bytecode.std/devcrew), sincroniza todos os projetos e reinicia o painel). Você também pode rodar `npm install -g @bytecode.std/devcrew@latest` à mão. O `devcrew sync --all` só reescreve os arquivos dos editores. (Evite `npm install -g github:…`: versões recentes do npm instalam isso como link para uma pasta temporária que depois some.)

Instalações pelo tarball das [releases no GitHub](https://github.com/wesleyribeirobarbosa/devcrew/releases/latest) continuam funcionando; use `DEVCREW_UPDATE_TARBALL=1` ou aponte `DEVCREW_UPDATE_URL` para a API de releases do GitHub se quiser que o `devcrew update` continue usando o tarball em vez do npm.

### Migrar do tarball do GitHub

Se você instalou antes com `npm install -g` e a URL do `.tgz` da release, passe para o pacote no npm (recomendado). Os projetos (`.devcrew/`, quadro, papéis) e o `~/.devcrew` continuam iguais; só muda o binário global do CLI.

```bash
npm uninstall -g devcrew
npm install -g @bytecode.std/devcrew
devcrew --version
```

Se o `npm uninstall -g devcrew` não tirar o comando, rode também `npm uninstall -g @bytecode.std/devcrew` e instale de novo. Com nvm, se `devcrew` ainda aparecer no PATH, apague o symlink antigo no prefixo do Node (por exemplo `~/.nvm/versions/node/<versão>/bin/devcrew`) e rode `npm install -g @bytecode.std/devcrew` outra vez.

Opcional: alinhar os arquivos dos editores em todos os projetos à versão nova:

```bash
devcrew sync --all
```

Depois reinicie os editores. Daqui em diante use `devcrew update` ou `npm install -g @bytecode.std/devcrew@latest` em vez do tarball da release.

Para tirar o devcrew de todos os projetos e da sua máquina, rode `devcrew uninstall` (veja [Desinstalar](#desinstalar)).

### Qualquer projeto, qualquer jeito

- **Projeto que não é Node.js?** Sem problema. O devcrew precisa do Node.js 20+ na sua máquina, não no projeto: o `init` só escreve arquivos de configuração, então repositórios Python, Go, Rust, Unity ou Godot funcionam igual. Diga aos papéis qual é a sua stack (por exemplo "rode `pytest` antes de entregar" no `dev.md` e no `qa.md`).
- **Editor aberto numa pasta com vários repositórios?** Também funciona. O hook encontra projetos devcrew dentro da pasta aberta, e o painel coloca cada evento no repositório cujos arquivos ele toca.
- **Quer ver todos os projetos, não só os com devcrew?** Rode `devcrew watch`. A atividade do Claude Code, do Grok Build, do Codex e do Antigravity em qualquer pasta passa a aparecer no painel (feed e sessões; a equipe e o quadro continuam só nos projetos devcrew). O `watch` adiciona hooks no nível do usuário em `~/.claude/settings.json`, `~/.cursor/hooks.json`, `~/.codex/hooks.json` e `~/.gemini/config/hooks.json` (o Codex pede que você revise o hook novo em `/hooks`). `devcrew watch --off` desliga. O Kiro não tem hooks no nível do usuário, então ele é acompanhado nos projetos com `devcrew init`.
- **Quem roda os hooks são os editores, então o `node` precisa estar no PATH que eles enxergam.** Se você usa nvm e abre um editor pelo ícone, instale o Node.js no sistema ou abra o editor pelo terminal.

## Como funciona

```mermaid
flowchart LR
  subgraph project[".devcrew/ no seu projeto"]
    roles["roles/*.md"]
    board[("board.json")]
  end
  roles -- devcrew sync --> CC["Claude Code<br/>.claude/agents"]
  roles -- devcrew sync --> CU["Grok Build<br/>.cursor/agents"]
  roles -- devcrew sync --> KI["Kiro<br/>.kiro/agents"]
  roles -- devcrew sync --> CX["Codex<br/>.codex/agents"]
  roles -- devcrew sync --> AG["Antigravity<br/>.agents/agents"]
  CC & CU & KI & CX & AG -- "MCP: board_*" --> board
  CC & CU & KI & CX & AG -- "hooks → .devcrew/hook.mjs" --> S["devcrew serve<br/>127.0.0.1:4747"]
  S -- "move cards (auto)" --> board
  S <--> UI["Painel"]
```

| Peça | O que faz |
| --- | --- |
| `.devcrew/roles/*.md` | A fonte de verdade de cada papel: front matter (nome, título, cor, somente leitura, ferramentas do Kiro) e o prompt do papel. |
| `devcrew sync` | Gera os arquivos dos editores a partir dos papéis. Rode depois de editar um papel ou de atualizar o devcrew. |
| `.devcrew/hook.mjs` | Um hook pequeno que todos os editores chamam. Ele manda o evento para o painel e desiste em cerca de um segundo, então nunca deixa o editor lento. Com o servidor desligado, os eventos esperam em `~/.devcrew/spool.jsonl`. |
| `devcrew mcp` | O quadro como ferramentas MCP: `board_list`, `board_get`, `board_create`, `board_update`, `board_comment`, `team_roles`. |
| `devcrew serve` | O painel, o log de eventos e o quadro automático. Nunca roda agentes nem mexe em código. |

## A equipe

Cinco papéis são subagentes em todos os editores; o sexto, o Coordinator, é o próprio agente principal. Cada papel sabe do que cuida, o que nunca faz e para quem passa o trabalho.

| Papel | Agente | Nível de modelo | Cuida de | Mexe no código | Entra em ação quando | Entrega |
| --- | --- | --- | --- | --- | --- | --- |
| Product Owner | `po` | balanced | O quê e por quê: cards, critérios de aceite, prioridades, escopo | não | *O que* construir está em aberto: uma feature nova, uma ideia, um pedido vago, uma decisão de prioridade | Cards em `todo` com critérios de aceite |
| Tech Lead | `tech-lead` | strong | Como: planos, revisões, arquitetura, desempenho, risco | não | *Como* fazer está em aberto ou é arriscado: arquitetura, desempenho, dados, saves, segurança, muitos arquivos, um bug de causa desconhecida; ou um diff para revisar | Um plano no card, ou os achados da revisão |
| Designer | `designer` | strong | Aparência e uso: UI/UX, layouts, regras de responsividade, tokens de design, arte e especificação de assets de jogos | só documentos de design | **Antes** de qualquer tela, interface, layout ou asset visual ser feito ou alterado: UI web e de apps, dashboards, HUD e menus de jogos, modelos, sprites, tilesets, animações | Uma especificação de design no card (e em `docs/design/`), entregue ao `dev` |
| Developer | `dev` | balanced | Implementação, testes, correções | sim | Qualquer mudança de código além de uma ou duas linhas: um card, um bug, achados do QA ou da revisão | A mudança, com os testes rodados, em `review` |
| Security Engineer | `security` | strong | Varreduras e auditorias de vulnerabilidades (código, dependências, segredos, servidores, CI), revisões de segurança, boas práticas | só relatórios | Qualquer coisa de segurança: uma auditoria ou varredura, uma mudança em autenticação, permissões, entrada de dados, segredos, dependências ou infraestrutura | Achados por severidade no card, um card por correção para o `dev`, e `VERDICT: pass` ou `VERDICT: fail` (volta para o `dev`) |
| QA Engineer | `qa` | strong | Verificação contra os critérios de aceite, regressões | não | Mudou algo que as pessoas veem: depois do `dev`, antes de uma release | `VERDICT: pass` (card concluído) ou `VERDICT: fail` (volta para o `dev` com os achados) |
| Coordinator | (agente principal) | (nenhum, você escolhe) | Conversar com você, chamar os papéis da equipe, cuidar do quadro, perguntas, explicações, tarefinhas de uma linha | coisas pequenas | Sempre: decide quais papéis um pedido precisa, e responde ou resolve sozinho as coisas pequenas | O pedido encaminhado aos papéis certos; nada no quadro para uma pergunta |

O Coordinator não é um subagente: é como o painel mostra o agente principal, que orquestra os outros papéis e trabalha sozinho nas coisas pequenas, então até uma pergunta acende alguma coisa.

### Modelos e créditos

Cada papel recomenda um nível de modelo: `strong` (o mais capaz disponível; raciocínio profundo, validação rigorosa), `balanced` (intermediário sólido; a maior parte do trabalho de execução) ou `light` (rápido e barato; trabalho mecânico). Os níveis são só orientação: o **devcrew nunca força um modelo**, não grava nomes de modelo nos agents gerados, e a falta de um modelo “strong” **não pode** impedir Tech Lead, Security, QA ou Designer.

**Redução de degrau quando o modelo recomendado não está disponível.** Onde o editor deixa o Coordinator escolher um modelo por chamada de papel (Claude Code, Grok Build/Cursor), ele:

1. Escolhe o melhor entre os modelos que você realmente tem para aquele nível.
2. Se a chamada falhar (cota, limite do plano, indisponibilidade ou escolha não suportada), reduz um degrau e tenta de novo o **mesmo** papel: `strong` → `balanced` → `light` → omitir o modelo (padrão da sessão).
3. Continua descendo até a chamada funcionar. Nunca cancela nem pula o papel por causa do modelo, e nunca espera você escolher um.

Onde a ferramenta não tem opção de modelo (Kiro), ou o editor manda no modelo (Codex sem chave `model` nos papéis; Antigravity descarta `model`), o nível continua só sugestão e vale o modelo da sessão. O "Models per stage" do painel mostra o que foi realmente usado.

### Quem é chamado

As instruções da equipe (`.devcrew/TEAM.md`, carregado por todos os editores) dizem ao agente principal para escolher o menor conjunto de papéis que cobre o risco:

| A tarefa | Papéis |
| --- | --- |
| Uma pergunta, ler código | nenhum (o Coordinator) |
| Erro de digitação, texto, config, correção de uma linha | nenhum, ou `dev` |
| Um bug claro | `dev` → `qa` |
| Um bug de causa desconhecida | `tech-lead` → `dev` → `qa` |
| Uma feature pequena e bem definida | `dev` → `qa` |
| Uma feature de escopo vago | `po` primeiro, depois o que precisar |
| Arquitetura, desempenho, dados, saves | `tech-lead` planeja → `dev` → `tech-lead` revisa → `qa` |
| Autenticação, permissões, entrada de dados, segredos, dependências, infraestrutura | `dev` → `security` revisa → `qa` |
| Uma auditoria de segurança, varredura de vulnerabilidades ou revisão de hardening | `security`, depois um card de `dev` por correção |
| Uma feature grande ou uma ideia | `po` quebra em cards, cada card segue sozinho |

O `po` é chamado quando *o que* construir está em aberto, o `tech-lead` quando o *como* está em aberto ou é arriscado, e o `qa` sempre que muda algo que as pessoas veem. Edite a tabela no `TEAM.md` para mudar as regras do seu projeto.

### O quadro anda sozinho

O quadro tem as colunas `backlog`, `todo`, `doing`, `review`, `qa` e `done`, mais `cancelled` (mostrado riscado dentro de done). O painel move os cards a partir dos hooks dos editores, então ninguém precisa lembrar de mover:

| O que acontece no editor | No quadro |
| --- | --- |
| Um papel da equipe começa, o agente principal edita arquivos ou um subagente genérico trabalha (não os que só olham, como o Explore) e a sessão não tem card aberto | Um card é criado, com o título do pedido |
| O trabalho do próprio agente principal termina com o turno | `review` (esperando você); o próximo turno que fizer mais coisa volta para `doing`, um que não fizer fecha o card |
| `po` começa / termina | `backlog` / `todo` |
| `tech-lead` começa | `todo` para planejar, ou `review` se já houve desenvolvimento |
| `dev` começa / termina | `doing` / `review` |
| `security` começa / termina | `doing` numa auditoria, `review` numa mudança; `VERDICT: fail` volta para o `dev` com os achados |
| `qa` começa | `qa` |
| `qa` termina com `VERDICT: pass` | `done` |
| `qa` termina com `VERDICT: fail` | volta para `doing`, conta uma reprovação, achados viram comentário |
| O turno acaba com o trabalho entregue e sem QA | `done` |
| O usuário diz "cancela", "esquece", "cancel"… | `cancelled` |
| Um prompt cita um id de card como `C-004` | esse card é retomado em vez de criar outro |
| Uma task de spec do Kiro começa / termina | `doing` / `done` |

O Kiro avisa do início de um subagente por um hook `PreToolUse` na ferramenta que o roda, e do fim quando essa ferramenta retorna, então as chamadas de ferramenta do próprio subagente contam para o papel dele. Projetos com hooks do Kiro de antes disso (rode `devcrew sync` para atualizá-los) só avisam do fim, e aí o início e o fim são aplicados juntos. Todo card aberto sempre tem um papel: quem está trabalhando nele, ou o dono da coluna (`backlog` po, `todo` tech-lead, `doing` dev, `review` tech-lead, `qa` qa) quando o card é criado ou movido sem um.

Cada movimento fica no histórico do card, com quem causou. Perguntas e leitura de código não criam card. Os agentes continuam usando as ferramentas do quadro para escrever critérios de aceite, planos e achados, e podem mover cards eles mesmos.

### Deixe a equipe com a sua cara

Os papéis são Markdown puro. Edite `.devcrew/roles/dev.md` para dizer "você faz um jogo em Phaser, rode `npm run test:e2e` antes de entregar", ou crie um papel:

```markdown
---
id: designer
name: designer
title: Game Designer
short: GD
color: "#ff5fa2"
description: Game designer. Use for level layouts, difficulty curves and balancing numbers.
readonly: true
kiro_tools: ["read", "web", "@devcrew"]
---
You are the Game Designer of this team. ...
```

Depois rode `devcrew sync`. `readonly: true` bloqueia edição de arquivos no Claude Code (`disallowedTools`) e no Grok Build (`readonly`); no Kiro, deixe `write` fora de `kiro_tools`.

### Settings: edite a equipe pelo painel

A engrenagem na barra do topo abre o **Settings**. A aba **Roles** lista os papéis de um projeto (escolha o projeto no topo) com cor, sigla, acesso e nível de modelo. Clique num papel para editar título, sigla, cor, descrição, nível de modelo, acesso somente leitura, ferramentas do Kiro e prompt, depois **Save**. **+ New role** cria um papel, **Delete** remove (o Coordinator pode ser editado, não removido) e **Sync editors** roda `devcrew sync` naquele projeto e lista os arquivos alterados. Depois reinicie os editores. Ele grava exatamente os arquivos que você editaria à mão, `.devcrew/roles/*.md`, e recusa ids, cores e ferramentas que o `devcrew sync` não aceitaria. Só a própria página do painel consegue chamar isso: as requisições exigem um cabeçalho que outras páginas não conseguem enviar.

## O que o `devcrew init` escreve

**Suas pastas estão seguras.** O devcrew só adiciona os próprios arquivos e faz merge das entradas dele nos arquivos compartilhados. Ele nunca apaga arquivo nem pasta em `.claude`, `.cursor` ou `.kiro`, nunca mexe nos seus agentes, regras, comandos, steering, specs ou hooks, e mantém toda configuração, hook e servidor MCP que você já tem quando faz merge do `settings.json` e dos `mcp.json`. Um arquivo seu com o mesmo nome de um do devcrew é pulado (e avisado); com `--force` ele é substituído e o seu fica ao lado como `.bak`. Um JSON que ele não consegue ler fica intocado. Só o `devcrew uninstall` apaga algo, e só o que o devcrew criou (veja [Desinstalar](#desinstalar)).

| Arquivo | Editor | Observação |
| --- | --- | --- |
| `.devcrew/roles/*.md`, `TEAM.md`, `config.json`, `board.json`, `hook.mjs`, `templates.json` | todos | Seus para editar e commitar. O `sync` atualiza os papéis e o `TEAM.md` que você não editou para a versão instalada, mantém os que você editou e adiciona papéis novos. `config.json` pode definir o `name` do projeto no painel. |
| `.claude/agents/<papel>.md` | Claude Code | Gerado. |
| `.claude/settings.json` | Claude Code | Hooks assíncronos mesclados; suas configurações e hooks ficam. |
| `.mcp.json` | Claude Code | Adiciona o servidor `devcrew`, mantém os outros. |
| `CLAUDE.md` | Claude Code | Adiciona `@.devcrew/TEAM.md` dentro de um bloco marcado. |
| `.cursor/agents/<papel>.md`, `.cursor/rules/devcrew.mdc` | Grok Build | Gerados. |
| `~/.cursor/hooks.json` | Grok Build | Um hook no nível do usuário para todos os projetos. Versões recentes do Grok Build só rodam hooks de projeto em pastas confiáveis; hooks do usuário rodam sempre. O hook fica em silêncio fora de projetos devcrew, a não ser com `devcrew watch` ligado. |
| `.cursor/mcp.json` | Grok Build | Mesclado. |
| `.kiro/agents/<papel>.md`, `.kiro/hooks/devcrew.json`, `.kiro/steering/devcrew.md` | Kiro | Gerados. |
| `.kiro/settings/mcp.json` | Kiro | Mesclado. |
| `.codex/agents/<papel>.toml` | Codex | Gerado: um agente personalizado por papel. |
| `.codex/hooks.json` | Codex | Hooks mesclados; os seus hooks ficam. |
| `.codex/config.toml` | Codex | O servidor MCP do devcrew, numa seção marcada com `# devcrew:start` / `# devcrew:end`. O resto do arquivo nunca é tocado. |
| `AGENTS.md` | Codex e Antigravity | As instruções da equipe, num único bloco marcado compartilhado pelos dois. O seu texto fica. |
| `.agents/agents/<papel>.md` | Antigravity | Gerado: um subagente por papel. |
| `.agents/hooks.json` | Antigravity | Hooks adicionados sob a chave `devcrew`; os seus hooks ficam. |
| `~/.gemini/config/mcp_config.json` | Antigravity | O Antigravity só tem configuração de MCP global, então o devcrew adiciona uma entrada `devcrew` ali. |

Arquivos gerados levam a marca `generated by devcrew`. Um arquivo sem ela é seu: o devcrew pula e avisa, a menos que você passe `--force`. Rodar `init` ou `sync` de novo é seguro e não muda nada quando nada mudou. Use `--tools claude,cursor` para configurar só alguns editores (`claude`, `cursor`, `kiro`, `codex`, `antigravity`). O `devcrew uninstall` remove exatamente esses arquivos, blocos e entradas, e mais nada. Veja [Codex e Antigravity](#codex-e-antigravity) e [Windows, WSL, Linux e macOS](#windows-wsl-linux-e-macos).

## Codex e Antigravity
`devcrew init` e `devcrew sync` configuram os dois por padrão (veja [O que o `devcrew init` escreve](#o-que-o-devcrew-init-escreve)). O que o painel recebe de cada editor:
| | Claude Code | Grok Build | Kiro | Codex | Antigravity |
| --- | --- | --- | --- | --- | --- |
| Prompts, chamadas de ferramenta, edições de arquivo | sim | sim | sim | sim (`apply_patch` aparece como edição de arquivo) | sim |
| Início e fim de subagente, com vereditos do QA e do Security | sim | sim | sim | sim | sim (veja abaixo) |
| Modelos | sim | sim | sim | sim | sim |
| Tokens | sim | sim | não | sim, dos arquivos de sessão do Codex | sim, dos transcripts das conversas |
| Limites do plano | sim | não | sim | sim | não |
| Esperando aprovação | sim | não | não | sim | não |
| Fim de sessão | sim | sim | sim | sim | não: a sessão termina quando fica ociosa |
**Codex.**
- O Codex carrega hooks e configuração de projeto só em projetos confiáveis. Confie no projeto quando o Codex perguntar e depois revise os hooks do devcrew em `/hooks`.
- O hook roda como `node .devcrew/hook.mjs codex`, com caminho relativo, então abra o Codex na raiz do projeto.
- O Codex não tem modo somente leitura por agente. Os papéis somente leitura recebem uma instrução para não modificar arquivos, e nada garante que ela seja seguida.
- Os arquivos dos papéis não têm a chave `model`, então o Codex mantém o modelo que você escolheu.
- O pedido de aprovação aparece no painel como "esperando aprovação". O hook não imprime nada, então o Codex pergunta como sempre.
**Antigravity** (IDE, App e CLI).
- O devcrew nunca registra um hook `PreToolUse` para ele: o Antigravity bloqueia a chamada de ferramenta quando esse hook responde sem uma decisão.
- Ele não tem evento de aprovação nem de fim de sessão.
- Ele só tem configuração de MCP global. O devcrew adiciona uma entrada `devcrew` em `~/.gemini/config/mcp_config.json` (`DEVCREW_GEMINI_HOME` troca a pasta) e o uninstall remove. Como esse servidor é global, as ferramentas do quadro aceitam um argumento opcional `project` (o caminho do seu workspace), usado só quando o servidor não iniciou dentro de um projeto devcrew.
- Os subagentes rodam como conversas separadas. O devcrew pega o papel deles do `invoke_subagent` e a resposta final, incluindo o veredito do QA ou do Security, do último `send_message` deles para o agente principal.
- Os arquivos dos papéis descartam o `model`. Papéis somente leitura ficam sem ferramentas de escrita.
- Ele não informa limites do plano. O painel mostra só modelos e tokens.
## Windows, WSL, Linux e macOS
O painel roda onde o devcrew está instalado, em `127.0.0.1:4747`. Editores de outro sistema operacional podem reportar para ele.
- **Editor no Windows, devcrew no WSL.** O Windows alcança o WSL em `127.0.0.1:4747`, e o contrário também. Dentro do WSL, `devcrew serve` e `devcrew status` mostram a URL que o Windows pode usar.
- **Caminhos.** Caminhos na forma de outro sistema (`C:\Users\x`, `/mnt/c/...`, `\\wsl.localhost\<distro>\...`) são traduzidos para a forma da máquina que roda o painel. Um projeto visto em duas formas é um só projeto.
- **`node`.** O hook precisa do `node` no PATH do sistema do próprio editor. Um editor no Windows precisa do Node.js instalado no Windows.
- **`devcrew` para o MCP.** O editor inicia o servidor MCP com o comando `devcrew`, então o devcrew também precisa estar instalado no sistema do editor: no Windows, rode `npm install -g` lá também. A partir do WSL, o devcrew também grava uma entrada MCP com `wsl.exe` nos perfis do Antigravity no Windows que têm uma pasta `.gemini`, para o Antigravity do Windows usar a instalação do WSL.
- **Hooks sem painel.** Quando um hook do Windows não alcança o painel, ele guarda os eventos num spool na pasta do usuário do Windows. Um painel no WSL recolhe os eventos de lá.
- **O WSL precisa estar rodando** para um painel dentro dele receber eventos.
- **Hub com dois ambientes (WSL ↔ Windows).** Se o `~/.devcrew` do outro sistema estiver acessível, o hub lista os dois: filtro **Todos / principal / par** e painéis do par em **somente leitura**. Veja [ambientes-wsl-windows.md](ambientes-wsl-windows.md).
Linux e macOS não precisam de nada extra.
## Painéis e templates de time

Depois da splash você cai sempre no **hub de painéis** ([guia](hub.md)). A partir daí:

| Passo | Ação |
| --- | --- |
| Inbox | **Meus projetos** — repositórios sem time; arraste cada chip para um card abaixo. |
| Novo time | **Novo time** → template → prévia do escritório → criar painel. |
| Trabalhar | Clique no card do time → chão, quadro e atividade **só** daquele painel. |
| Voltar | **Hub** na barra (ou o logo) volta ao hub. |

<sub>Captura do hub no topo usa dados de exemplo — em localhost abra `http://127.0.0.1:4747/?hub-demo`; o seu hub mostra os repositórios reais.</sub>

Cada painel usa um **template de time** (ou papéis custom). Um projeto pertence a **um** painel (`panelId` em `.devcrew/config.json`). O `devcrew init` padrão é **`software-delivery`**; outros: `--team product-design`, `platform-sre`, `game-development`, `data-ml`.

| Template | Agentes padrão (id para invocar) |
| --- | --- |
| **software-delivery** | `po`, `tech-lead`, `designer`, `dev`, `security`, `qa` |
| **product-design** | `design-lead`, `ux-researcher`, `product-designer`, `ui-designer`, `design-system`, `design-qa` |
| **platform-sre** | `platform-pm`, `platform-engineer`, `sre`, `security`, `qa` |
| **game-development** | `producer`, `game-designer`, `game-dev`, `game-art`, `qa` |
| **data-ml** | `po`, `ml-engineer`, `data-engineer`, `ml-ops`, `qa` |

Templates em `templates/teams/<id>/`. Papéis e quando chamar cada um: [teams/README.pt-BR.md](teams/README.pt-BR.md). Migração: [ADR 001](adr/001-panels-and-i18n.md).

**Só no hub**

- **Faixa de resumo** — IDEs em 24h, projetos ativos, barras por time.
- **Cards de time** — contagens, última atividade, **Ao vivo**, heatmap do quadro (BL → DN), ícones dos papéis.
- **Idioma** — toggle PT / EN no hub.
- **Primeira atualização para 0.13** — `hubVersion: 1` limpa painéis automáticos antigos; tudo começa em **Meus projetos**.

**Registry (0.13.1+)**

- Use `~/.devcrew` (não defina `DEVCREW_HOME` no dia a dia). Pasta em `/tmp` gera aviso no CLI.
- Sandboxes de teste (`/tmp/devcrew-*`) não entram no registry e são removidos do `projects.json`.
- `devcrew sync --all` ignora essas pastas.

## O painel
Ele roda sozinho em `http://127.0.0.1:4747` (veja o [Começo rápido](#começo-rápido)). O devcrew não inicia com o sistema operacional: o painel sobe quando um editor abre um projeto devcrew ou um hook dispara. Ele só observa: nenhum botão inicia, para ou manda mensagem a um agente, e o selo **monitor only** avisa isso. Além de arquivar, restaurar, remover um projeto ou **enviar de volta a Meus projetos**, a única coisa que ele altera são os arquivos de papéis da equipe, em **Settings > Roles** (escopo do painel aberto quando você está dentro de um).

**Barra superior (duas linhas, dentro do painel).** Linha 1: logo, **Hub**, **Settings**, conexão, **monitor only**. Linha 2: **All**, chips de projetos com turno rodando (ou esperando você), **Projects**, alerta **waiting for you** se houver, anéis de uso por editor. Clique num chip para filtrar; de novo ou **All** para limpar. Telas estreitas colapsam para iniciais ou **N active**.

**Projetos.** O menu **Projects** lista todos os projetos em **Active now**, **Idle**, **Watched** (`devcrew watch`, sem equipe/quadro) e **Archived**. O menu **⋯** oferece:
- **Archive**: tira da visão principal; volta sozinho com nova atividade. **Restore** traz de volta na hora.
- **Remove from the dashboard**: apaga eventos/sessões em `~/.devcrew` (código e quadro do repo intactos).
- **Enviar para Meus projetos** (projeto num painel): remove `panelId` e o chip volta ao inbox do hub.
**Uso.** Uma entrada por editor usado nas últimas 24 horas, com o nome completo, um anel com o limite mais apertado do plano e a porcentagem (amarelo a partir de 70%, vermelho a partir de 90%). Clique para abrir o menu de uso: uma linha por editor com o estado, o modelo em uso e os limites. Clique numa linha para ver os detalhes: cada limite com a data em que zera, e os modelos das últimas 24 horas com os tokens (entrada, saída, cache). Números com mais de 30 minutos aparecem como **stale**, e os detalhes explicam o motivo.
| Editor | Limite do plano | Modelos e tokens |
| --- | --- | --- |
| Claude Code | Janela de 5 horas e semana: salvos pelo app desktop do Claude quando ele abre, quando um limite é atingido e quando a janela de 5 horas zera (não o tempo todo, então podem ficar atrasados), ou enviados pelo `devcrew statusline` quando você usa o Claude Code no terminal (login Pro e Max). Vale o mais recente | Lidos do transcript da sessão, com os subagentes |
| Grok Build | Não fica na sua máquina: o Grok Build guarda o uso do plano nos servidores dele (cursor.com/dashboard) | Dos hooks, com os tokens de cada resposta |
| Kiro | Créditos usados, limite e data em que zera, lidos do arquivo de configuração do próprio Kiro | O modelo escolhido no Kiro. O Kiro não informa tokens aos hooks, então mostra só os modelos |
| Codex | A janela do plano (5 horas, semana ou 30 dias) que o Codex grava nos próprios arquivos de sessão | Tokens por modelo, lidos desses arquivos, com os subagentes |
| Antigravity | Nenhum: o Antigravity não compartilha limites do plano, e o painel avisa isso | Tokens por modelo, lidos dos transcripts das conversas, com os subagentes |
O devcrew lê isso de arquivos que os editores já guardam. Ele nunca faz login em lugar nenhum e nunca envia esses dados para fora.
**Equipe.** Uma mesa por papel dos projetos em vista, inclusive papéis próprios, cada um com a sua cor. Uma figura senta na mesa enquanto o papel trabalha e sai quando termina. Várias instâncias de um papel ao mesmo tempo (dois subagentes `dev` em paralelo) aparecem como **×2**. Quando o quadro passa um card de um papel para outro, uma figura leva o card até a próxima mesa se a animação estiver ativa (`prefers-reduced-motion` desliga o caminhar). Clique numa mesa para ver o papel: uma linha por instância com o projeto, o editor, o modelo (ou *not reported by* o editor), o card em que trabalha, o que está fazendo agora e há quanto tempo roda, além dos cards que ele segura enquanto está parado.
**Quadro.** As colunas `backlog → todo → doing → review → qa → done`, preenchidas e movidas pelos papéis (veja [O quadro anda sozinho](#o-quadro-anda-sozinho)). Cada card mostra o projeto, o id e o título, o papel que está com ele, `↩ 1` quando foi devolvido, o número de critérios de aceite e de comentários, e os tokens gastos nele. Um ponto marca os cards em trabalho agora. **Done** mostra os cinco últimos; **Show all** mostra o resto. Cards cancelados ficam riscados em `done`.
Clique num card para ver o caminho dele: um fluxograma com uma caixa por coluna por onde passou, setas entre elas e setas de volta com *QA rejected*, *Security found problems* ou *Review sent it back*. Cada caixa mostra quem trabalhou ali, os editores, os modelos, os tokens e o tempo. Clique numa caixa para ver cada passagem pela coluna: quem moveu o card para lá e por quê, quem trabalhou, os modelos com os tokens, os comentários escritos ali e como saiu. Cards de antes da 0.11 não têm registro por passagem: uma coluna visitada uma vez usa os totais da etapa, e uma coluna visitada várias vezes mostra os totais, marcados *totals, recorded before 0.11*. Abaixo do fluxograma, seções fechadas guardam a descrição, os critérios de aceite, os tokens por modelo, os comentários e o histórico bruto.
**Atividade.** **Live** mostra os turnos rodando agora: editor, projeto, papéis, o que o agente está fazendo e a contagem de comandos, edições e erros. Clique numa linha para ver o prompt, os modelos e uma linha do tempo. Um turno que terminou fica 25 segundos, apagado, e depois vai para **History**. Quando nada roda, o Live avisa. **History** lista os turnos terminados (prompt, papéis, duração, contagens, tokens) e os marcos recentes: prompts, papéis começando e terminando, veredictos, cards movidos, erros e esperas. **Raw log** mostra todos os eventos. O botão de pausa congela a lista; os eventos novos esperam até você retomar. Um filtro escolhe os editores mostrados. No celular, **Board** e **Activity** são duas abas.
**Esperando você.** Quando um agente do Claude Code pede permissão (um comando, uma edição, uma ferramenta) ou faz uma pergunta, o chip do projeto fica amarelo, a barra do topo mostra **waiting for you**, a Atividade mostra uma linha **Waiting for you** com o editor, o projeto e o que ele quer rodar, e o título da aba conta quantos são. Tudo volta ao normal assim que acontece qualquer outra coisa naquela sessão. O Codex também avisa. O Grok Build, o Kiro e o Antigravity não avisam os hooks quando pedem permissão.
**Navegadores.** Chrome 111+, Firefox 113+ e Safari 16.4+.
## Comandos

```text
devcrew init [dir]     Add the team to a project and set up every editor
devcrew sync [dir]     Rewrite the editor files (after editing a role, or updating devcrew)
devcrew sync --all     Sync every project the dashboard knows
devcrew update [--check]  Instala a versão mais recente pelo npm (instalação global), sincroniza os projetos e reinicia o painel
devcrew serve          Run the dashboard in this terminal (not needed: it starts on its own)
devcrew serve --background  Start it in the background and return
devcrew status         Is the dashboard running, which version, where
devcrew stop           Stop it (the editors start it again when they need it)
devcrew watch [--off]  Also show Claude Code, Grok Build, Codex and Antigravity activity in every other project
devcrew statusline [--off]  Send Claude Code's plan limits (5-hour window, week) to the dashboard
devcrew projects       List the projects the dashboard knows
devcrew mcp            Run the board MCP server (editors start this themselves)
devcrew uninstall [dir...]  Remove devcrew from every project, your user folder and npm (asks first)

--tools claude,cursor,kiro,codex,antigravity   Only these editors (default: all five)
--force                      Overwrite agent files that devcrew did not create
--port <n>                   Dashboard port (default 4747, or DEVCREW_PORT)
--open                       Open the dashboard in the browser
--yes                        uninstall: do not ask
--keep-package               uninstall: keep the npm package installed
```

O painel acompanha todo projeto onde você rodou `devcrew init`. Um projeto que já tem os hooks do devcrew também entra sozinho quando uma sessão começa nele.

## Desinstalar

Um comando tira o devcrew de tudo:

```bash
devcrew uninstall
```

Primeiro ele lista o que vai remover e pergunta `Remove devcrew from everything listed above? [y/N]`. Nada muda se você não responder `y`. Depois ele:

- para o painel;
- limpa todo projeto que o painel conhece, a pasta atual se ela tiver um `.devcrew/`, e qualquer pasta que você indicar (`devcrew uninstall ../outro-repo`): apaga os agentes, regras, steering e hooks do Kiro que têm a marca `generated by devcrew`, tira os hooks do devcrew do `.claude/settings.json`, o servidor `devcrew` dos arquivos `mcp.json` e o bloco dele do `CLAUDE.md` e do `AGENTS.md`, e remove as pastas `.claude`, `.cursor`, `.kiro`, `.codex` e `.agents` só quando elas ficam vazias;
- apaga a pasta `.devcrew/` de cada projeto, **incluindo o quadro (`board.json`), os seus papéis e o `TEAM.md`**. Faça commit ou copie antes se quiser guardar;
- tira os hooks e a status line do devcrew do `~/.claude/settings.json` (a sua status line anterior volta) os hooks dele do `~/.cursor/hooks.json`, do `~/.codex/hooks.json` e do `~/.gemini/config/hooks.json`, e a entrada `devcrew` do `~/.gemini/config/mcp_config.json` global do Antigravity (a partir do WSL, também dos seus perfis do Windows);
- apaga o `~/.devcrew` (o log do painel, os eventos e a lista de projetos);
- roda `npm uninstall -g @bytecode.std/devcrew`. Se isso falhar, ele mostra o comando para você rodar.

Os seus arquivos ficam: agentes, regras, comandos, specs, configurações, hooks, servidores MCP e o seu texto no `CLAUDE.md`. Um JSON que ele não consegue ler fica intocado e é marcado com `!`; aí a última linha diz o que falta remover à mão e o comando sai com código 1. `--yes` (ou `-y`) pula a pergunta, para scripts. `--keep-package` mantém o pacote do npm instalado. Depois, reinicie o Claude Code, o Grok Build, o Kiro, o Codex e o Antigravity para eles largarem os hooks e o servidor MCP.

## Privacidade

Os eventos dos hooks (prompts, nomes de ferramentas, comandos, caminhos de arquivo e resumos curtos) de projetos devcrew (ou de todos os projetos, com `devcrew watch`), nos cinco editores, vão só para o servidor na sua máquina e ficam em `~/.devcrew/events.jsonl`. O log é rotacionado em 10 MB. No dia a dia tudo fica local: o devcrew não chama modelos. O único uso de rede embutido é opcional — `devcrew update` (e `devcrew update --check`) falam com o registry npm, ou com o GitHub se você definir `DEVCREW_UPDATE_URL`.

## Usar o devcrew como biblioteca

O mesmo pacote npm expõe APIs programáticas (ES modules). Exemplo:

```js
import { init, readBoard, VERSION } from '@bytecode.std/devcrew';

console.log('devcrew', VERSION);
init('/caminho/do/seu-projeto');
console.log(readBoard('/caminho/do/seu-projeto').cards.length);
```

Exportações úteis: `init`, `sync`, funções do quadro (`readBoard`, `createCard`, `updateCard`, …), `listProjects` e `VERSION`. Tipos TypeScript ainda não vêm no pacote; importe do `.js` compilado ou declare tipos locais se precisar.

## Atualizar o devcrew

```bash
npm install -g @bytecode.std/devcrew@latest
```

ou:

```bash
devcrew update
```

## Releases (mantenedores)

Publicar uma versão atualiza **npm e GitHub juntos**. Envie uma tag git igual ao `version` do `package.json`:

1. Suba o `version` no `package.json`.
2. Escreva as notas dessa versão no [CHANGELOG.md](CHANGELOG.md).
3. Commit na `main` e push.
4. Crie e envie a tag:

```bash
git tag v0.12.6
git push origin v0.12.6
```

O [workflow Release](.github/workflows/release.yml) então:

- roda as mesmas checagens da CI (typecheck, `dist/` atualizado, testes, smoke da CLI);
- publica **`@bytecode.std/devcrew`** no [registry npm](https://www.npmjs.com/package/@bytecode.std/devcrew) (pula se essa versão já existir);
- cria ou atualiza a **release no GitHub** da tag com o trecho do CHANGELOG e o **`devcrew.tgz`**.

Quem usa npm atualiza com `devcrew update` ou `npm install -g @bytecode.std/devcrew@latest` depois da release.

### Configuração única no npm (publicação automática)

Configure uma vez em https://www.npmjs.com/package/@bytecode.std/devcrew → **Settings** → **Trusted publishers** → **GitHub Actions**:

| Campo | Valor |
| --- | --- |
| Organization or user | `wesleyribeirobarbosa` |
| Repository | `devcrew` |
| Workflow filename | `release.yml` |

Permita **publish direto** (`npm publish`) nesse workflow. Com trusted publishing, o workflow usa OIDC (sem token de longa duração). O job instala npm CLI 11+ no runner.

**Plano B:** crie o secret `NPM_TOKEN` no repositório (token granular com publish + bypass 2FA em `@bytecode.std/devcrew`) se o trusted publisher ainda não estiver configurado.

Publicação manual da sua máquina só em emergência:

```bash
npm ci && npm test && npm run build && npm publish --access public
```

## Desenvolvimento

```bash
git clone https://github.com/wesleyribeirobarbosa/devcrew && cd devcrew
npm install
npm test
```

```bash
npm run build && node dist/cli.js serve
```

O repositório guarda o `dist/` compilado, então commite ele junto com as suas mudanças; a CI falha quando ele está desatualizado. O painel é HTML, CSS e JS puros em `web/`, sem etapa de build. O servidor, a CLI e o servidor MCP são TypeScript em `src/`, com um adaptador por editor em `src/adapters/`. Os modelos para novos projetos estão em `templates/`.

Uma GitHub Action agendada ([monitor de documentação das IDEs](ide-doc-watch.md)) busca uma vez por semana a documentação oficial de hooks dos cinco editores; se termos críticos sumirem ou a doc mencionar breaking changes, abre uma issue rotulada automaticamente.

## Licença

[MIT](LICENSE) © Wesley Ribeiro Barbosa
