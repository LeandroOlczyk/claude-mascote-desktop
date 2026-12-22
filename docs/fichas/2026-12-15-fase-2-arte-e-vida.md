# Fase 2 — Arte e vida
Tipo: nova funcionalidade      Tamanho: G      Cartão: não
Commit inicial: 9a8e27daa5fba4af0774bf0ee5f1256a30561a14

## Situação atual (o que acontece / o que falta)
- O mascote reage aos 15 eventos, mas a skin "claude" só tem 8 tags (idle, work, think, alert, happy, error, drowsy, sleep);
  as outras animações do catálogo caem no fallback. Os objetos (martelo, lâmpada, Zzz) estão desenhados dentro do corpo.
- A skin vem do `publicDir` do Vite (`/claude/`); não há como trocar de personagem nem ler skins de `%APPDATA%`.
- A janela deixa todos os cliques passarem; não há clique, duplo clique, botão direito, arrastar nem olhos seguindo o cursor.
- A bandeja só tem "Ocultar/Mostrar" e "Sair". O tamanho, o canto, o tempo para dormir e o balão são fixos.
- O mascote fica visível sobre jogos e vídeos em tela cheia e não se reposiciona quando a resolução ou o monitor mudam.

## Comportamento esperado (PDF: "Fase 2 · Arte e vida — catálogo completo, balão de fala, cliques e arrastar"; critério: "todas as tags tocam")
Fora desta fase: iniciar com o Windows, copiar skins na instalação e atualização automática (Fase 3); sons, easter eggs
(bandeirinha, foguete, café, suando), mascote por sessão, skins do Pikachu e do Agumon (Fase 4).

### Catálogo de animações (animação lógica → tag do Aseprite na skin "claude")
| Lógica | Tag | Quando | Repete |
|---|---|---|---|
| ocioso | idle | estado padrão (respira, pisca) | sim |
| olhar_esquerda / olhar_direita | look_left / look_right | ocioso com o cursor perto, de um lado | sim |
| acenar | wave | SessionStart (intro) | não |
| pensando | think | UserPromptSubmit | sim |
| trabalhando | work | ferramenta sem regra própria, SubagentStop | sim |
| martelando | work_bash | PreToolUse Bash | sim |
| escrevendo | work_write | PreToolUse Edit/Write/MultiEdit/NotebookEdit | sim |
| investigando | work_search | PreToolUse Read/Grep/Glob/LS | sim |
| internet | work_web | PreToolUse WebSearch/WebFetch | sim |
| ajudantes | helpers | SubagentStart, Task/Agent | sim |
| organizando | compact | PreCompact | sim |
| alerta | alert | lâmpada (PermissionRequest, Notification) | sim |
| feliz | happy | Stop (pulinho) | sim |
| tropeco | stumble | PostToolUseFailure (intro) | não |
| erro | error | StopFailure | sim |
| susto | startle | Interrupt (intro) | não |
| sonolento | drowsy | 5 min sem eventos (configurável) | sim |
| dormindo | sleep | +1 min sonolento | sim |
| espreguicar | stretch | qualquer evento ou duplo clique durante o sono (intro) | não |
| tchau | bye | SessionEnd da última sessão (intro) | não |
| pendurado | dangle | enquanto o usuário arrasta | sim |
| pulo | jump | clique simples no corpo (intro) | não |
Cada tag tem de 4 a 8 quadros de 48×48. Fallbacks novos: olhar_* → ocioso, pendurado → susto, pulo → feliz.

### Objetos compartilhados (`skins/_comum/`)
`sheet.png` + `sheet.json` (Aseprite, uma tag por objeto) + `objetos.json`, que diz, por animação lógica, quais objetos
desenhar e onde: `{ "<animação lógica>": [ { "tag": "martelo", "ponto": "mao" | "cabeca", "deslocamento": [dx, dy] } ] }`.
Objetos: lampada (alerta), zzz (dormindo, sonolento), confete (feliz), fumaca (tropeco), nuvem (erro), martelo + faiscas
(martelando), lapis (escrevendo), lupa (investigando), antena (internet), papeis (organizando), exclamacao (susto),
reticencias (pensando). Ajudantes: 1 a 3 cópias do próprio corpo (tag `work`) em metade da escala, ao lado do mascote.
Os objetos são desenhados uma vez e posicionados pelos pontos `cabeca` e `mao` do skin.json de cada personagem
(a lâmpada acende sobre a cabeça de qualquer skin). O corpo das tags da skin "claude" não contém mais objetos.

### Interações (só sobre os pixels não transparentes do corpo; no resto, inclusive o balão, o clique atravessa)
- Clique simples: toca `pulo` e mostra no balão a última mensagem (ex.: "Editando src/app.ts"). Dormindo ou sonolento,
  o clique simples é ignorado (só o duplo clique acorda).
- Clique com a lâmpada acesa: traz para a frente a janela que está esperando (título contém o nome da pasta do projeto
  da sessão; senão, a janela mais recente de terminal, VS Code ou Claude) e mantém a lâmpada, sem tocar `pulo`.
- Duplo clique dormindo ou sonolento: acorda com `espreguicar` e volta a ocioso.
- Arrastar (botão esquerdo pressionado e movimento > 4 px): a janela segue o cursor tocando `pendurado`; ao soltar a até
  48 px lógicos de um canto da área de trabalho, gruda no canto (margem de 16 px) e salva `canto`; senão, fica onde
  foi solta (sempre dentro da área de trabalho) e salva `posicao`.
- Passar o mouse: em ocioso, com o cursor a até 400 px lógicos, olha para o lado do cursor (zona morta de ±24 px).
- Botão direito: abre o mesmo menu da bandeja.
- Clique, duplo clique e arrastar não tiram o foco do terminal (exceto o clique na lâmpada, que traz o terminal).

### Menu da bandeja (e do botão direito)
Personagem ▸ (skins encontradas) · Tamanho ▸ 2× / 3× / 4× · Canto ▸ inferior direito / inferior esquerdo / superior direito /
superior esquerdo · Minutos até dormir ▸ 1 / 2 / 5 / 10 / 15 / 30 · Balão de fala (liga/desliga) · Não perturbe (liga/desliga) ·
Ver todas as animações · Reinstalar hooks do Claude Code · Ocultar/Mostrar mascote · Sair.
Cada opção vale na hora, sem reiniciar, e é salva no config.json.
- Não perturbe: sem balão, sem anúncio do leitor de tela e sem intros; a animação de estado (inclusive a lâmpada) continua.
- Ver todas as animações: toca cada animação lógica do catálogo por ~2 s, com o nome no balão (serve para quem desenha skins).
  Um evento real do Claude Code encerra a demonstração.
- Reinstalar hooks: roda a mesma lógica de `--install-hooks` (porta atual, shell auto) no settings.json real e mostra o resultado no balão.

### Tela cheia e monitores
- Com um app em tela cheia em primeiro plano no monitor do mascote (jogo, vídeo, apresentação), o mascote se esconde e
  volta depois; isso não desfaz um "Ocultar" feito pelo usuário ("Ocultar" é uma flag do usuário, não `is_visible()`).
  Detecção: `SHQueryUserNotificationState` (QUNS_BUSY, QUNS_RUNNING_D3D_FULL_SCREEN, QUNS_PRESENTATION_MODE; nunca
  QUNS_QUIET_TIME) somada à checagem geométrica (janela em primeiro plano cobre o `rcMonitor` do monitor do mascote,
  exceto as classes Progman, WorkerW e Shell_TrayWnd). Ao voltar: `show()` e `set_always_on_top(true)` de novo.
- Quando a resolução, a área de trabalho (barra de tarefas) ou os monitores mudam, a janela é reposicionada
  (canto salvo, ou a posição livre trazida para dentro da área de trabalho).

## Contratos (Rust ↔ TypeScript)
### config.json (`%APPDATA%\ClaudePet\config.json`, dono: `config.rs`; gravação mescla e preserva chaves desconhecidas)
| Chave | Valores | Padrão |
|---|---|---|
| porta | 1024–65535 | 47823 |
| personagem | nome de pasta `^[a-z0-9_-]{1,40}$` | "claude" |
| escala | 2, 3, 4 (substitui a `escala` do skin.json) | 3 |
| canto | "inferior-direito", "inferior-esquerdo", "superior-direito", "superior-esquerdo" ou null (posição livre) | "inferior-direito" |
| posicao | `{ "x": int, "y": int }` (pixels físicos, canto superior esquerdo da janela) ou null | null |
Com `canto` preenchido, a janela vai para esse canto do monitor que contém `posicao` (sem `posicao`, o primário).
Com `canto` null, fica em `posicao`, trazida para dentro da área de trabalho. Ao grudar num canto, salva `canto` e `posicao`;
ao soltar longe dos cantos, salva `canto: null` e `posicao`. Trocar o canto pela bandeja salva só `canto`.
| minutosParaDormir | 1–30 | 5 |
| balao | bool | true |
| naoPerturbe | bool | false |
Valor inválido → padrão só daquela chave, com log; o arquivo não é reescrito até o usuário mudar algo.

### Comandos (TS → Rust, `invoke`)
- `server_status()` → `{ ok, port, message }` (já existe)
- `get_settings()` → `Settings` `{ personagem, escala, canto, minutosParaDormir, balao, naoPerturbe }`
- `load_skin({ nome })` → `{ nome, manifesto: unknown, atlas: unknown, imagem: "data:image/png;base64,…",
  comum: { atlas: unknown, objetos: unknown, imagem: string } | null }`. Nome fora da lista de skins → erro.
- `set_click_through({ ignore: boolean })` → o Rust aplica só quando o valor muda (AtomicBool) e ignora `ignore: true`
  durante o arrasto. O frontend refaz o teste de pixel a cada quadro desenhado, com a última posição conhecida do cursor.
- `start_drag()` → uma thread a ~60 Hz move a janela (`set_position(PhysicalPosition)`) seguindo `GetCursorPos` até o botão
  ser solto (`GetAsyncKeyState`, respeitando `GetSystemMetrics(SM_SWAPBUTTON)`), faz o "grudar", salva e emite
  `drag: false` seguido de um `pointer`. O frontend descarta o `click` que o WebView dispara depois de um arrasto.
- `open_menu()` → assíncrono; guarda `GetForegroundWindow()`, abre o menu da bandeja no cursor (`popup_menu`, que ativa
  a nossa janela para o menu fechar ao clicar fora) e, ao fechar, devolve o primeiro plano à janela anterior (salvo se a
  opção escolhida trouxe outra janela). O frontend chama `preventDefault` no `contextmenu`. Um único handler de menu
  (`TrayIconBuilder::on_menu_event`) atende a bandeja e o botão direito.
- `focus_waiting_window({ project: string | null })` → `boolean` (achou e trouxe para a frente).
- `set_content_size({ width, height })` (pixels lógicos, limitado a 96–640) → redimensiona mantendo o canto ancorado.

### Eventos (Rust → TS)
- `claude-event` ganha `project: string | null` (nome da última pasta do `cwd`, higienizado e truncado; payload antigo sem o campo é aceito como null).
- `server-error` (já existe)
- `settings-changed` → `Settings` (depois de qualquer mudança pela bandeja)
- `pointer` → `{ x, y, near: boolean }` em pixels lógicos relativos à janela; amostragem a 20 Hz que emite a posição atual
  sempre que ela mudou (o último evento é a posição de repouso), só com o cursor a até 400 px da janela; um último com
  `near: false` ao sair desse raio. Pausa com a janela oculta. Sem `outer_position()` no laço (HWND guardado como `isize`).
- `drag` → `{ dragging: boolean }`
- `menu-action` → `{ action: "catalogo" }` (Ver todas as animações)
- `hooks-reinstalled` → `{ ok: boolean, message: string }`

### Skins (dono: `skins.rs`)
- Raízes: `%APPDATA%\ClaudePet\skins\<nome>\` (do usuário) e `<recursos do app>\skins\<nome>\` (empacotadas no instalador,
  via `bundle.resources`); a do usuário vence quando o nome se repete. `_comum` vem da mesma busca.
- Uma pasta é skin se tem `skin.json`, `sheet.json` e `sheet.png`; nome válido `^[a-z0-9][a-z0-9_-]{0,39}$` (pastas
  iniciadas por `_` são reservadas, como `_comum`, e não aparecem como personagem); links simbólicos e junções (reparse
  point, `file_attributes() & 0x400`) e caminhos fora da raiz são recusados; limites lidos com `Read::take(limite + 1)`:
  JSON até 1 MB, PNG até 8 MB com assinatura PNG. A imagem é sempre `sheet.png` (o `meta.image` do Aseprite é ignorado).
- `bundle.resources` em forma de mapa: `{ "../skins/": "skins/" }`. Em `cfg(debug_assertions)`, a raiz empacotada é
  `CARGO_MANIFEST_DIR/../skins` (a cópia em `target/debug` não apaga arquivos removidos).
- Skin configurada ausente ou inválida → usa "claude" e o balão avisa: "Não consegui abrir o personagem <nome>. Voltei para o Claude."
- O Vite deixa de servir `skins/` (`publicDir` sai); o frontend recebe tudo por `load_skin`.

## Telas e partes afetadas
`src/` (stateMachine, skin, sprite, bubble, main, style.css, novos overlays.ts e interaction.ts), `index.html`, `vite.config.ts`,
`src-tauri/src/` (config, server, window_pos, lib, hooks_installer, novos skins.rs, tray.rs, pointer.rs, focus.rs, watcher.rs),
`src-tauri/tauri.conf.json`, `src-tauri/capabilities/default.json`, `src-tauri/Cargo.toml`, `tools/gen-sprite.mjs`,
`tools/send-event.ps1`, `skins/claude/`, `skins/_comum/`, `skins/LEIAME.md`, `docs/CONTEXTO.md`.

## Critérios de aceite
- [x] CA-1 Catálogo: a skin "claude" tem as 23 tags da tabela, cada uma com 4 a 8 quadros dentro da imagem; um teste
  automatizado confirma que toda animação lógica resolve para a própria tag (sem fallback) e que as tags de `_comum`
  citadas em `objetos.json` existem. "Ver todas as animações" toca as 23, com o nome no balão (verificado no app).
- [x] CA-2 Objetos compartilhados: os objetos vêm de `_comum` e são posicionados pelos pontos `cabeca`/`mao` da skin ativa
  (cálculo puro testado); ajudantes desenha 1 a 3 cópias do corpo em metade da escala sem sair da janela.
- [x] CA-3 Skins: `skins.rs` lista skins das duas raízes (a do usuário vence), recusa nomes inválidos, caminhos fora da
  raiz e arquivos acima do limite (testes); trocar o personagem pela bandeja troca na hora e salva `personagem`;
  skin ausente ou inválida volta para "claude" com o aviso no balão.
- [x] CA-4 Bandeja: todas as opções do menu existem, valem sem reiniciar e são salvas no config.json mesclando
  (porta e chaves desconhecidas preservadas; testes de config.rs com valores válidos, inválidos e ausentes).
- [x] CA-5 Clique atravessando por pixel: o clique atravessa o espaço vazio e o balão e é capturado sobre o corpo
  (verificado no app: um clique ao lado do corpo chega à janela de baixo; um clique no corpo faz o mascote pular).
- [x] CA-6 Interações: clique simples (pulo + última mensagem), clique com lâmpada (traz a janela; regra de escolha
  pura e testada), duplo clique dormindo (espreguiçar), botão direito (menu, que devolve o primeiro plano ao fechar).
  Clique, duplo clique e arrastar não mudam a janela em primeiro plano (verificado com GetForegroundWindow; se o WebView
  ativar a janela, subclasse respondendo `MA_NOACTIVATE` a `WM_MOUSEACTIVATE`).
- [x] CA-7 Arrastar: a janela segue o cursor com `pendurado`; solta perto de um canto, gruda e salva `canto`;
  solta longe, fica dentro da área de trabalho e salva `posicao` (cálculo de "grudar" e de limitar puro e testado).
- [x] CA-8 Olhos seguem o cursor (olhar_esquerda/direita só em ocioso, zona morta testada); evento `pointer` limitado
  a 20/s e só com o cursor por perto; parado e com o cursor longe, o app fica abaixo de 1% de CPU em média por 30 s.
- [x] CA-9 Tela cheia e monitores: esconde com app em tela cheia em primeiro plano e volta depois, sem desfazer o
  "Ocultar" do usuário; reposiciona quando a área de trabalho ou os monitores mudam (decisões puras testadas).
- [x] CA-10 Tamanho 2×/3×/4×: sprite, objetos e balão cabem na janela em todas as escalas (verificado no app),
  e o canto ancorado é mantido.
- [x] CA-11 Balão desligado e "Não perturbe": nenhum balão nem anúncio; no "Não perturbe" sem intros; a lâmpada
  continua acendendo (testes da máquina de estados/aplicação das configurações).
- [x] CA-12 Sem regressões: typecheck, testes TS, `npm audit`, `cargo fmt --check`, clippy `-D warnings`, `cargo test`
  e build de release passam; eventos não tiram o foco; o comportamento da Fase 1 continua (send-event.ps1 -Demo).
- [x] CA-13 Documentação: `docs/CONTEXTO.md` com os contratos novos e `skins/LEIAME.md` explicando como fazer uma skin
  (tags obrigatórias e opcionais, `cabeca`/`mao`, onde pôr a pasta, como testar com "Ver todas as animações").

### Assinaturas Rust (para as partes conversarem)
- `config::Settings` (serde camelCase; `posicao` não vai para o frontend), `config::load_settings(&Path) -> Settings`,
  `config::save_patch(&Path, &[(&str, serde_json::Value)]) -> Result<(), ConfigError>`
- `skins::Roots { user: Option<PathBuf>, bundled: Vec<PathBuf> }`, `skins::list(&Roots) -> Vec<String>`,
  `skins::load(&Roots, &str) -> Result<SkinPayload, SkinError>`
- `hooks_installer::reinstall(port: u16) -> Result<String, String>`
- windows-sys 0.59 com as features `Win32_Foundation`, `Win32_UI_WindowsAndMessaging`, `Win32_UI_Input_KeyboardAndMouse`,
  `Win32_UI_Shell`, `Win32_System_Threading`, `Win32_Graphics_Gdi`, `Win32_Graphics_Dwm`, `Win32_System_Console`;
  `base64 = "0.22"`. O `hwnd()` do Tauri é do crate `windows`: converter com `.0 as _`. Win32 isolado em funções pequenas
  com `// SAFETY:`; as decisões (grudar, limitar, tela cheia, escolha da janela, limite de 20/s) ficam em funções puras.

## Tarefas (revisadas pelo Plan; arquivos disjuntos, rodam em paralelo)
- T-1 Arte por código — sonnet, high — `tools/gen-sprite.mjs`, `skins/claude/*`, `skins/_comum/*`, `skins/LEIAME.md`,
  `tools/skin-claude.test.mjs` (autocontido: 4–8 quadros por tag, quadros dentro do PNG lido do IHDR, cada animação
  apontando para a própria tag, tags de `objetos.json` existentes, `cabeca`/`mao` dentro do quadro). Quadros parados com
  `duration` longa (economia de CPU).
- T-2 Frontend — sonnet, high — `src/**`, `index.html`, `vite.config.ts` (sai `publicDir`; `include` ganha
  `tools/**/*.test.mjs`), `package.json`. Máquina de estados (project, olhar, pulo, pendurado, sono configurável, não
  perturbe, wake/poke), skin por `load_skin`, `overlays.ts` e `interaction.ts` com lógica pura, teste de pixel por
  máscara alfa, catálogo, aplicação das configurações, tamanho da janela por `set_content_size`.
- T-3 Rust — opus, high — todo `src-tauri/` e `tools/send-event.ps1`: primeiro dados (config.rs, skins.rs, server.rs com
  `project`, hooks_installer::reinstall), depois janela (lib.rs, tray.rs, pointer.rs, focus.rs, watcher.rs, window_pos.rs,
  tauri.conf.json, capabilities, Cargo.toml). Os `#[tauri::command]` ficam em lib.rs.

## Ciclo de correção 1 (auditoria: segurança aprovada, UX aprovada, código reprovado)
Rust (T-3):
- H-1 [alto] Ao soltar o arrasto, o Rust grava `canto`/`posicao` mas não emite `settings-changed`; o frontend fica com o layout do canto antigo. Emitir com o Settings salvo.
- H-2 [médio] "Ocultar"/"Mostrar" com o mascote escondido pela tela cheia o mostra sobre o jogo; corrida entre ler `user_hidden` e `show()`. Flag `hidden_by_fullscreen` no estado; reavaliar a tela cheia antes de mostrar.
- H-3 [baixo] `QUNS_QUIET_TIME` não conta como tela cheia (ficha).
- H-4 [médio, seg.] skins.rs lê o IHDR e recusa PNG acima de 4096×4096.
- H-5 [baixo, seg.] Abrir os arquivos da skin sem seguir reparse point (validar pelo handle aberto) e recusar nomes reservados do Windows (con, nul, com1…).
- H-6 [baixo, seg.] config.json lido com limite de 64 KiB.
- H-7 [baixo, seg.] state.rs grava o arquivo com o mutex preso (menu e arrasto ao mesmo tempo).
- H-8 [baixo, seg.] focus.rs usa a classe da janela só quando o executável não pôde ser lido.
- H-9 [baixo, seg./médio UX] "Reinstalar hooks": um por vez (AtomicBool); balão sem caminho nem jargão
  ("Pronto! Reabra o Claude Code para o mascote voltar a reagir." / "Não consegui reinstalar. Feche o Claude Code e tente de novo."); detalhe no log.
- H-10 [médio UX] Menu Personagem mostra o `nome` do skin.json (higienizado), não a pasta.
- H-11 [baixo UX] Itens de "Minutos até dormir": "1 minuto", "2 minutos", "5 minutos"…
- H-12 [baixo] Trocar de personagem pelo menu valida com `skins::load` antes de salvar (a marca não fica numa skin que falha).
- H-13 [baixo, seg.] `focus_waiting_window` limitado a 1 chamada a cada 500 ms.
Frontend (T-2):
- H-14 [médio UX] Clique dormindo: balão curto "Zzz… dê dois cliques para me acordar" (fora do "Não perturbe").
- H-15 [médio UX] Com o balão desligado, o clique ainda mostra a última mensagem (pedido do usuário); no "Não perturbe", não.
- H-16 [médio UX] Balões de trabalho (trabalhando/pensando) somem em 3 s e aparecem no máximo um a cada 10 s; lâmpada, erro e comemorando não mudam.
- H-17 [médio, seg.] Limites para skins de terceiros: quadro ≤ 256, quadros dentro da imagem carregada, `duration` ≥ 16 ms, fps 1–60, `cabeca`/`mao` dentro do quadro, `deslocamento` em ±256; a mensagem de fallback traz o motivo curto.
- H-18 [baixo] No "Não perturbe", avisos do app aparecem no balão mas não vão para o leitor de tela; mudar uma configuração não reanuncia a lâmpada.
- H-19 [baixo] `escala` do skin.json opcional; remover `sessionCount`/`errosSeguidos` se só os testes usam.
- H-20 [baixo UX] "Ver todas as animações": clique no corpo encerra; o balão mostra o nome lógico e a tag (ex.: "martelando (work_bash)").
Orquestrador:
- H-21 [médio UX] LEIAME: exportar sem Trim/Border/Spacing, reabrir o ClaudePet para a skin nova aparecer no menu, onde ver os erros.
Fora deste ciclo (registrado): AppManifest com permissão por comando (baixo; CSP + textContent tornam injeção improvável); fonte do balão acompanhar a escala; acesso por teclado.

## Mudança pedida pelo dono (21/12/2026), junto do ciclo 1
- H-22 Corpo da skin "claude" no formato do mascote do Claude Code (tela de novo projeto): bloco laranja chapado sem contorno,
  dois olhos retangulares verticais, um bracinho de cada lado, 4 perninhas.
- H-23 Trabalho discreto (não distrair): quadros de 250–500 ms, corpo quase parado. Objetos novos: `engrenagens` (trabalhando,
  pensando, ajudantes), `terminal` (Bash) e `editor` (Edit/Write); lupa e antena mais lentas; martelo, faíscas e lápis saem.
- H-24 Lâmpada/alerta bem mais animado para chamar atenção (pulos, acenos, lâmpada piscando forte); erro e susto visíveis.
- Critério extra: CA-1 vale com o catálogo novo (23 tags) e o teste da skin atualizado.

## Resultado (21/12/2026)
Auditorias: segurança aprovada, UX aprovada, código reprovado no 1º ciclo (H-1) e aprovado na confirmação.
Achados da confirmação corrigidos pelo orquestrador: duplo clique na lâmpada gerava aviso falso (cooldown de 600 ms no
frontend, com teste) e textos que ainda citavam martelo/lápis. Teste no app achou e corrigiu H-25: o arrasto guardava a
distância cursor–janela do momento em que passava do limiar de 4 px, e a janela ficava defasada; agora o frontend manda o
ponto de pega (`start_drag({grabX, grabY})`, validado no Rust) — com passos de 56 px a diferença caiu para 1 px.
Verificação final: typecheck; vitest 357; node --test 46; npm audit 0; fmt; clippy -D warnings; cargo test 170 (+2 ignorados);
build de release com instalador de 3,05 MiB.
Teste no app (release, 1920×1080 a 125%): estados com engrenagens, terminal, editor, lupa e lâmpada; o clique atravessa o vazio
e é capturado no corpo (WindowFromPoint); clique → pulo + última mensagem; clique na lâmpada trouxe a janela do Claude para a
frente de um Bloco de Notas; arrastar para o meio salva `posicao` (canto null), perto do canto superior esquerdo gruda com 16 px
e realinha o desenho, e volta a grudar no inferior direito; botão direito abre o menu e o Esc devolve o primeiro plano; 4× e 3×
redimensionam ancorados; "Ver todas as animações" mostra nome e tag e para no clique; tela cheia esconde e volta; CPU 0,30% da
CPU total (8 núcleos) com as engrenagens girando. Clique, duplo clique, arrasto e eventos não mudaram o primeiro plano.

## Pendências
- Não visto no app (cobertos por testes): olhos seguindo o cursor e duplo clique dormindo (a própria sessão do Claude mantinha
  o mascote trabalhando), troca de personagem (só existe a skin "claude") e reposicionar ao mudar de monitor.
- [baixo] tray.rs valida a skin com `skins::load` (lê o PNG e gera base64 na thread principal); trocar por `skins::check`.
- [baixo] Em posição livre, o Rust ancora o redimensionamento no canto mais próximo e o layout desenha como inferior direito.
- [baixo] No release o `eprintln!` não vai para lugar nenhum: gravar log em `%APPDATA%\ClaudePet` (Fase 3).
- [baixo] Balão de trabalho barrado pelo limite apaga também um aviso fixo do app que estivesse na tela.
- [baixo] AppManifest com permissão por comando; fonte do balão acompanhar a escala; acesso por teclado.
- A lista do menu Personagem é montada ao abrir o app (LEIAME manda reabrir depois de copiar uma skin).
