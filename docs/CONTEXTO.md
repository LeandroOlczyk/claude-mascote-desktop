# CONTEXTO — ClaudePet (mascote do Claude Code para desktop)

Planejamento original: PDF "Planejamento Bichinho virtual do Claude para desktop" (15/12/2026).
Mascote em pixel art no canto da tela que reage aos hooks do Claude Code. Uso pessoal (2 PCs), só Windows na v1.

## Stack
- Tauri 2 (Rust) + TypeScript puro com Vite (sem framework de UI). Testes TS: Vitest. Testes Rust: `cargo test`.
- Servidor HTTP local em 127.0.0.1:47823 (porta padrão). A porta vem de `%APPDATA%\ClaudePet\config.json` (`{ "porta": N }`, faixa 1024–65535);
  arquivo ausente ou inválido → 47823, com log. `--install-hooks --port N` grava N nesse arquivo (mesclando, sem apagar outras chaves;
  com JSON inválido não sobrescreve e avisa). Sem `--port`, o instalador usa a porta do config.json (47823 se não houver config válido).
  Se a porta nova difere da porta em que o app abre hoje (config.json, senão 47823), a mensagem manda fechar o ClaudePet pela bandeja (Sair) e abrir de novo.
- Servidor: atende uma conexão por vez; 1 s para os cabeçalhos, 1,5 s no total por conexão, 200 ms de drenagem ao fechar (o curl dos hooks usa `-m 1`).
  O JSON do hook é lido direto para uma struct só com os campos usados; cada texto sai higienizado e truncado do desserializador.
- Porta ocupada: o balão mostra `Porta N em uso. Feche o outro ClaudePet ou rode ClaudePet.exe --install-hooks --port N+1 e reabra o app.` (110 caracteres no máximo, testado; sugere N-1 se N é 65535).
  O nome nos comandos das mensagens é sempre `ClaudePet.exe`.
- JSON em Rust: `serde_json` com `preserve_order` (para não bagunçar o settings.json do usuário).
- Runtime C++ ligado estaticamente (`src-tauri/.cargo/config.toml`), então o instalador não precisa do VC++ Redistributable.
  O PC de destino só precisa do WebView2, que o NSIS instala se faltar (`embedBootstrapper`). Node e Rust só são necessários para compilar.

## Comandos (rodar na raiz)
- Instalar dependências: `npm install`
- Tipos TS: `npm run typecheck`   · Testes TS: `npm test`
- Rust: `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings` e `cargo test` dentro de `src-tauri/`.
  Os 2 testes de link simbólico real ficam `#[ignore]` (no Windows exigem modo desenvolvedor ou administrador): `cargo test -- --ignored`. A lógica de seguir o link é testada sem criar links.
- Rodar em desenvolvimento: `npm run tauri dev`
- Build e instalador: `npm run tauri build` → `src-tauri/target/release/bundle/nsis/ClaudePet_<versão>_x64-setup.exe`
- Gerar a arte provisória e o ícone: `npm run gen:sprite`, depois `npm run tauri icon tools/icon.png`
- Simular eventos sem o Claude: `powershell -File tools/send-event.ps1 -Event PreToolUse -Tool Bash -Detail "npm test"`
- Hooks: `ClaudePet.exe --install-hooks [--port N] [--settings CAMINHO] [--shell auto|bash|powershell]` / `--uninstall-hooks [--settings CAMINHO]` / `--help`.
  Se o settings.json for link simbólico, o instalador altera o arquivo real (backup ao lado dele).

## Pastas
- `src/` — parte visual: `main.ts` (liga tudo), `stateMachine.ts` (evento → estado, prioridade e timers; pura, sem DOM),
  `skin.ts` (lê skin.json e resolve fallback de animações), `sprite.ts` (toca tags do Aseprite num canvas), `bubble.ts`, `style.css`
- `src-tauri/src/` — `main.rs` (só chama `lib::run`), `lib.rs` (CLI, janela, bandeja), `server.rs` (HTTP → evento Tauri),
  `config.rs` (porta em `%APPDATA%\ClaudePet\config.json`: leitura e gravação com mesclagem), `hooks_installer.rs`, `window_pos.rs` (cálculo puro da posição + leitura da área de trabalho)
- `skins/` — servida como `publicDir` do Vite (ex.: `/claude/skin.json`). Na Fase 2, `skins.rs` passa a ler de `%APPDATA%\ClaudePet\skins`.
- `tools/` — `gen-sprite.mjs` (arte provisória gerada por código), `send-event.ps1`
- `docs/fichas/` — uma ficha por solicitação

## Contratos entre as partes
- Evento Tauri `claude-event` (Rust → TS), JSON em camelCase:
  `{ sessionId: string, event: string, toolName: string|null, detail: string|null, notificationType: string|null, receivedAt: number }`
  Strings já truncadas e sem caracteres de controle no Rust. `detail` = o que vai no balão (comando, nome do arquivo, padrão, consulta, URL, mensagem).
- Evento Tauri `server-error` (Rust → TS): `{ message: string }` (ex.: porta ocupada).
- Hooks gerados (Git Bash): `curl -s -m 1 --noproxy '*' -X POST -H "Content-Type: application/json" -H "X-ClaudePet: 1" --data-binary @- http://127.0.0.1:<porta>/event || true`,
  `"async": true`. `--noproxy '*'` impede que o JSON vá para o proxy de HTTP_PROXY. No PowerShell (`"shell": "powershell"`), o equivalente usa
  `[System.Net.WebRequest]::DefaultWebProxy = $null` antes do `Invoke-RestMethod` (o `-NoProxy` não existe no 5.1); no pwsh 6+ usa `-NoProxy` (o HttpClient ignora o DefaultWebProxy), escolhido em tempo de execução por `$PSVersionTable`. Sempre sai com 0 sem escrever nada. O texto `X-ClaudePet` no comando é o marcador que identifica as entradas do mascote. O servidor exige esse cabeçalho.
- skin.json: `{ nome, quadro:[w,h], escala, fps, cabeca:[x,y], mao:[x,y], tags:{ <animação lógica>: <tag do Aseprite> } }`.
  Animações lógicas obrigatórias: ocioso, trabalhando, alerta, dormindo, feliz. As demais caem na mais próxima (ver `skin.ts`).

## Padrões e decisões
- TypeScript `strict`; texto vindo do Claude Code só entra no DOM por `textContent` (nunca `innerHTML`).
- Máquina de estados recebe o relógio por injeção (`now()`), para testar timers sem esperar.
- Prioridade: lampada > erro > trabalhando > pensando > comemorando > ocioso > sonolento > dormindo.
- Eventos e campos desconhecidos são ignorados sem erro.
- A janela nunca recebe foco: `"focusable": false` em tauri.conf.json (o tao põe `WS_EX_NOACTIVATE`; só `focus: false` não basta, porque o tao o desfaz logo após criar a janela e o `show()` ativaria a janela).
- Capabilities mínimas (`src-tauri/capabilities/default.json`): só `core:event:allow-listen` e `allow-unlisten`. O `invoke` de `server_status` não precisa de permissão:
  no Tauri 2.13 comando do próprio app só passa pelo ACL se o build.rs declarar um `AppManifest` (o nosso não declara). Se declarar um dia, crie a permissão do comando.
- Fase 1: a janela deixa todos os cliques passarem (`set_ignore_cursor_events(true)`). Clique no corpo e arrastar ficam para a Fase 2.
- Sem commit inicial antes desta fase: as auditorias comparam o diretório inteiro.
