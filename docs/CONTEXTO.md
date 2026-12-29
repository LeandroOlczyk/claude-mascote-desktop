# CONTEXTO — ClaudePet (mascote do Claude Code para desktop)

Planejamento original: PDF "Planejamento Bichinho virtual do Claude para desktop" (15/12/2026). Fichas em `docs/fichas/`.
Mascote em pixel art no canto da tela que reage aos hooks do Claude Code. Uso pessoal (2 PCs), só Windows na v1. Fases: 0 protótipo, 1 integração, 2 arte e vida (catálogo, objetos, skins, cliques, bandeja) e 3 instalador (prontas); 4 pós-v1.

## Stack
- Tauri 2 (Rust) + TypeScript puro com Vite (sem framework de UI). Testes TS: Vitest; teste da skin: `node --test`. Rust: `cargo test`.
- Servidor HTTP local em 127.0.0.1 (porta do config.json, padrão 47823). Uma conexão por vez; 1 s para os cabeçalhos, 1,5 s no total;
  exige `X-ClaudePet`, `Content-Type: application/json`, Host local e Content-Length ≤ 2 MB. Porta ocupada → desconectado (o motivo técnico vai para o log).
- JSON em Rust: `serde_json` com `preserve_order`. Gravação atômica (`fs_atomic.rs`) no config.json e no settings.json.
- Runtime C++ estático (`src-tauri/.cargo/config.toml`); o NSIS embute o instalador do WebView2. Node e Rust só servem para compilar.

## Comandos (rodar na raiz)
- `npm install` · tipos: `npm run typecheck` · testes TS + skin: `npm test` (`vitest run && node --test tools/skin-claude.test.mjs`)
- Rust (em `src-tauri/`): `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test` (3 testes de link simbólico real são `#[ignore]`).
- Desenvolvimento: `npm run tauri dev` · Instalador: `npm run tauri build` → `src-tauri/target/release/bundle/nsis/ClaudePet_<versão>_x64-setup.exe`
- GitHub: `.github/workflows/instalador.yml` (tag `vX.Y.Z` = `version` do tauri.conf.json → Release em rascunho; manual → artefato). Guia: `docs/INSTALAR.md`. O botão do `README.md` baixa o `ClaudePet-instalador.exe` da última Release publicada; as imagens de `docs/img` foram montadas com a arte da skin `claude`.
- Arte provisória: `npm run gen:sprite` (gera `skins/claude`, `skins/_comum`, `tools/icon.png` e, a partir dele, os ícones do app em `src-tauri/icons`).
- Simular eventos: `powershell -File tools/send-event.ps1 -Event PreToolUse -Tool Bash -Detail "npm test" [-Cwd C:\proj\app]` · `-Agent a1` faz dele o evento de um ajudante · `-Demo` passa por 30 eventos · `-Steps 2/5` mostra o andamento.
- Hooks: `ClaudePet.exe --install-hooks [--port N] [--settings CAMINHO] [--shell auto|bash|powershell]` / `--uninstall-hooks` / `--help`.

## Pastas
- `src/` — `main.ts` (partida), `controller.ts` (liga máquina, sprite, balão, cliques, olhar, arrasto), `stateMachine.ts` (evento → estado; pura), `messages.ts` (frases do balão),
  `presentation.ts` (saída da máquina + preferências → animação/balão), `settingsApplier.ts`, `interaction.ts` (regras de clique/arrasto/olhar; puras),
  `pointerBinding.ts` (DOM + evento `pointer`), `hitmask.ts` (máscara alfa por quadro), `bubbleSpot.ts` (onde o balão encosta), `skin.ts`, `overlays.ts` (objetos e lugares dos ajudantes), `helpers.ts` (que agentes estão trabalhando), `readyTasks.ts` (tarefas longas prontas que o usuário não viu), `helperCrew.ts` (os pets pequenos: andar, trabalhar, acenar), `hoverDetail.ts` (detalhes com o cursor parado em cima), `idleLife.ts` (manias, aniversário e virada do ano), `quips.ts` (as frases que ele solta e quando) e `quipStore.ts` (as já ditas), `calendar.ts` (o que cada data traz), `costume.ts` (gorro, chapéu e touca),
  `taskSteps.ts` (a lista de passos de cada conversa), `progressBar.ts` (o desenho do andamento), `propTransition.ts` (notebook abrindo e fechando), `palette.ts` (os três tons de cada cor), `layout.ts` (tamanho do canvas e da janela), `sprite.ts`, `catalog.ts` ("Ver todas as animações"), `bubble.ts`, `backend.ts` (invoke/eventos validados),
  `contracts.ts` + `json.ts` (validação do que vem do Rust).
- `src-tauri/src/` — `lib.rs` (CLI, comandos `#[tauri::command]`, partida), `config.rs`, `color.rs`, `birthday.rs`, `progress_style.rs`, `steps.rs` (passos da tarefa, lidos do hook), `skins.rs`, `server.rs`, `connection.rs` (há ligação com o Claude Code?), `usage.rs` (tokens, lidos da conversa gravada), `hooks_installer.rs`, `tray.rs` (menu único
  da bandeja e do botão direito), `pointer.rs` (amostragem do cursor, click-through, arrasto), `focus.rs` (achar/trazer a janela do projeto),
  `watcher.rs` (tela cheia e monitores), `window_pos.rs` (cálculo puro de posição), `placement.rs` (cálculo → janela), `state.rs`, `win32.rs` (todo o `unsafe`),
  `app_log.rs` (`log_error!`/`log_info!`), `single_instance.rs`, `autostart.rs` (entrada Run), `backups.rs` (poda dos backups do settings.json).
- `skins/` — `claude/` (skin.json, sheet.json, sheet.png), `_comum/` (objetos: sheet + `objetos.json`), `LEIAME.md` (como fazer uma skin). Empacotada como recurso.
- `tools/` — `gen-sprite.mjs`, `skin-claude.test.mjs`, `send-event.ps1`. `src-tauri/windows/hooks.nsh`: ganchos do instalador NSIS (`bundle.windows.nsis.installerHooks`).

## Contratos (detalhes na ficha da Fase 2)
- config.json (`%APPDATA%\ClaudePet\config.json`, dono `config.rs`, gravação mescla e preserva chaves desconhecidas): `porta` (1024–65535, 47823),
  `personagem` ("claude"), `cor` (terracota|azul|verde|lilas|rosa; troca os tons #D97757, #B5573A e #E4A089 da arte), `escala` (2|3|4, 3; substitui a do skin.json), `canto` (inferior-direito|inferior-esquerdo|superior-direito|superior-esquerdo|null),
  `posicao` ({x,y} físicos ou null), `minutosParaDormir` (1–30, 5), `andamento` (blocos|contagem|porcentagem|nenhum, blocos), `balao` (true), `naoPerturbe` (false), `aniversario` ({dia, mes} ou null). Valor inválido → padrão daquela chave.
- Comandos: `connection_status` → `{message: motivo|null}` (null = há ligação), `get_settings`, `load_skin({nome})` → `{nome, manifesto, atlas, imagem: data URL, comum|null}`, `set_click_through({ignore})`,
  `start_drag({grabX, grabY})` (ponto de pega, lógico), `open_menu`, `focus_waiting_window({project})` → bool, `set_content_size({width,height})` (lógicos, 96–640), `task_tokens({sessionId, agoMs})` e `conversation_tokens({sessionId})` → número|null (não deu para contar).
- Eventos: `claude-event` `{sessionId, agentId, event, toolName, detail, notificationType, trigger, project, steps, receivedAt}` (steps = o que mudou na lista de passos, `StepChange` em `taskSteps.ts`; agentId = `agent_id`, só nos eventos de um agente; project = pasta em que a conversa começou, tirada do cwd e do transcript_path; trigger = "manual"|"auto" no PreCompact), `connection {message}` (só quando muda),
  `settings-changed` (Settings), `pointer {x, y, near, pressed}` (≤20/s, só com o cursor a ≤400 px), `drag {dragging}`, `menu-action {action:"catalogo"}`,
  `hooks-reinstalled {ok, message}`.
- Hooks gerados (Git Bash): `curl -s -m 1 --noproxy '*' -X POST -H "Content-Type: application/json" -H "X-ClaudePet: 1" --data-binary @- http://127.0.0.1:<porta>/event || true`,
  `"async": true`, `"timeout": 5`; variante PowerShell sem proxy. O texto `X-ClaudePet` no comando marca as entradas do mascote.
- Skins: raízes `%APPDATA%\ClaudePet\skins\<nome>` (vence) e recursos do app (em debug, `skins/` do repositório). Nome `^[a-z0-9][a-z0-9_-]{0,39}$`;
  `_` reservado; links/junções recusados; JSON ≤ 1 MB, PNG ≤ 8 MB. skin.json: `{nome, quadro, escala, fps, cabeca, mao, tags:{<animação lógica>: <tag>}}`.
  Obrigatórias: ocioso, trabalhando, alerta, dormindo, feliz; as outras caem num fallback (`skin.ts`, `skins/LEIAME.md`). Catálogo: 34 animações lógicas e 3 enfeites.
- Objetos (`_comum/objetos.json`): `{ <animação lógica>: [{tag, ponto: "cabeca"|"mao", deslocamento:[dx,dy], abertura?: tag}] }`; âncora = centro da base do quadro do objeto. O das cenas (`CENAS` no gen-sprite) tem 48×48 e anda quadro a quadro com o corpo.
  Enfeites (`costume.ts`; prévia aprovada): camada entre o corpo e os objetos, que segue o slice "cabeca" do sheet.json; saem se a cabeça está ocupada (lâmpada, antena, nuvem…). Gorro 1–25/12, chapéu 31/12 e 1º/1, touca 22 h–6 h.

## Padrões e decisões
- TypeScript `strict`; texto do Claude Code só por `textContent`. Tudo que vem do Rust é validado (`contracts.ts`). Máquina de estados com relógio injetado.
- Desconectado (corpo cinza na própria arte, tomada solta): o servidor não subiu ou o settings.json não tem os hooks na porta do app (`connection.rs` só lê,
  a cada 10 s; a perda precisa de duas leituras seguidas; arquivo ilegível mantém a última resposta). Ficar sem eventos não conta. Um evento que chegue comprova a ligação enquanto a sessão durar.
- Balão perto do pet (pedido do dono): encosta no topo do que a animação desenha (todos os quadros dela, para não balançar) e aponta para o meio do corpo; com os detalhes do mouse abertos, só se afasta, para não ir e voltar enquanto é lido. O `Sprite` calcula, o `bubble.ts` decide e o `style.css` posiciona. Sem jargão: nada de comando, busca, endereço, nome de ferramenta ou erro em inglês; o único detalhe é o nome do arquivo ou da pasta.
- Prioridade: lampada > erro > trabalhando > pensando > comemorando > ocioso > dormindo. Eventos e campos desconhecidos são ignorados.
  Trabalho sem eventos só expira em 15 min (`staleWorkMs`; não depende dos minutos até dormir). Os hooks são assíncronos: eventos que fecham algo
  (PostToolUse, PostToolUseFailure, PermissionDenied, SubagentStop) até 3 s depois do fim do turno são atrasados e não reativam o trabalho; depois
  disso, reativam (menos o SubagentStop). Compactar no meio do trabalho volta a "pensando"; `/compact` ou compactação com o Claude parado, a ocioso.
- Aviso discreto (pedido do dono): a lâmpada se acende uma vez (`acender`) e fica acesa, com o corpo parado. O clique a apaga (`acknowledge`) e traz a janela; só um pedido novo a reacende (a Notification repetida do mesmo pedido é ignorada e, com a lâmpada acesa, não troca a frase).
- Ajudantes (prévia aprovada pelo dono): um pet pequeno por agente, do `SubagentStart` ao `SubagentStop` (ou interrupção, fim da sessão, desconexão, 10 min sem sinal nem pedido aberto); três lugares e "+N"; ≥ 3 s por atividade.
  Agente interno do Claude Code, que não avisa o começo, não aparece. O mascote ignora as ferramentas deles; cada pedido (do Claude ou de um ajudante) tem a própria lâmpada, que só quem pediu ou o usuário apaga (a de um lembrete sem pedido conhecido, o próximo evento de qualquer um).
- Quem chama e tarefa pronta (prévia aprovada pelo dono): o balão da lâmpada diz o projeto (o primeiro nome vale até o SessionEnd) e quantas conversas mais esperam; um clique por conversa. Tarefa de 5 min ou mais (`readyTurnMs`; soma o trabalho entre dois pedidos do usuário, sem o tempo parado) deixa a bandeirinha até o clique ou a conversa voltar a andar; o `idle_prompt` dela é ignorado.
- Andamento (prévia aprovada): vem do PreToolUse de `mcp__ccd_turn__update_plan` (app do Claude), `TaskCreate`/`TaskUpdate` e `TodoWrite` (terminal; os modelos novos vêm sem elas). Só na tarefa em que o Claude mexeu na lista, com 2 passos ou mais; mostra a conversa do pedido mais recente; no Stop, enche se não há passo por começar. Mexer na lista não troca a animação. A faixa de 9 px embaixo do corpo só existe se for para mostrar.
- Tokens (`usage.rs`; prévia aprovada): só os novos (entrada + cache gravado + saída, por id de resposta, com os ajudantes), do pedido ao fim da tarefa. O `transcript_path` só vale se for um `.jsonl` dentro de `projects` do Claude Code (conferido antes de tocar no disco) e não sai do Rust; leitura do fim para o começo, com limite; compactou → sem tamanho até a próxima resposta.
- Cursor em cima: parado 450 ms abre os detalhes (`detail()`), que vencem os balões de trabalho e perdem para lâmpada, erro e desconectado; clique, arrasto e carinho os fecham até o cursor sair. Carinho: 3 voltas em 2,5 s. Dormindo, sorri sem acordar. Manias (`IdleLife`): após 1 min parado, até 20 s, em rodízio, uma a cada 30 min, fora do "Não perturbe"; aniversário (meio minuto parado) e virada do ano (primeira hora, até dormindo) são uma vez no dia, na memória (reabrir pode repetir). A cena que começou vai até o fim, mesmo se ele adormecer; um aviso no balão a adia.
- Frases do pet (43, aprovadas pelo dono; raras de propósito; `QuipMemory` no `localStorage`): incentivo no máximo a cada 3 h, com ele parado há 45 s; na tarefa de mais de 15 min ou com 3 ajudantes ao mesmo tempo (`hardTasks`), uma reclamação por tarefa e duas por dia (1 h entre elas), que os balões de trabalho esperam. Uma frase só volta depois de todas as outras do grupo. Perdem para qualquer aviso, resposta ou detalhe.
- Reações na medida: turno de 1 min ou mais (`longTurnMs`) termina em confete, os outros em sorriso (`sorrir`); o tropeço só vem a cada 3 falhas de ferramenta seguidas (`FAILURES_TO_STUMBLE`), e as outras não mudam nada na tela.
- Uma instância por usuário (`single_instance.rs`, evento nomeado do Windows; nome próprio em debug): abrir de novo só traz de volta o mascote oculto.
- Foco: `"focusable": false` (WS_EX_NOACTIVATE) + subclasse que responde `MA_NOACTIVATE` a `WM_MOUSEACTIVATE`. Só o clique na lâmpada ou na bandeirinha muda o primeiro plano (traz a janela); o menu do botão direito ativa a janela e devolve o primeiro plano ao fechar.
- Clique atravessa tudo, exceto os pixels não transparentes do corpo e da bandeirinha: o Rust amostra o cursor (20 Hz) e o frontend decide pela máscara alfa.
- Balão desligado / "Não perturbe" silenciam as mensagens de estado do Claude; avisos do próprio app (ligação, skin, hooks, catálogo) aparecem sempre
  no balão (no "Não perturbe", sem ir para o leitor de tela). Com o balão desligado, o clique ainda mostra a última mensagem; no "Não perturbe", não. No "Não perturbe" as intros automáticas não tocam; as causadas por clique sim. Balões de trabalho somem em 3 s, no máximo um a cada 10 s.
- "Ocultar" é uma flag do usuário; o esconder por tela cheia não a altera. Capabilities mínimas: só `core:event:allow-listen`/`allow-unlisten`. Comandos do app não passam pelo ACL (o build.rs não declara AppManifest).
- Instalador (por usuário, sem administrador): instala os hooks (`--install-hooks`; falha só avisa) e não liga "Iniciar com o Windows"
  (na atualização mantém a escolha; estado anterior lido no `.onGUIInit`, porque o desinstalador antigo roda antes) e oferece abrir.
  Desinstalar fecha o app, roda `--uninstall-hooks`, apaga a entrada Run e mantém `%APPDATA%\ClaudePet`; nada disso roda com `/UPDATE`.
- "Iniciar com o Windows": `HKCU\...\Run\ClaudePet` = exe entre aspas; o registro é a fonte da verdade (item marcável da bandeja). O app pergunta uma vez, na primeira abertura (`perguntouIniciarComWindows` no config.json; não em debug).
- Log: `%APPDATA%\ClaudePet\claudepet.log` (troca para `.old` acima de 256 KB); nunca settings.json, payloads de eventos nem a pasta do usuário. Backups do settings.json: ficam só os 5 mais recentes (`settings.json.claudepet-backup-*`).
