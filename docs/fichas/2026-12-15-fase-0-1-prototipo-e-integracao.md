# Fases 0 e 1 — protótipo Tauri e integração com os hooks do Claude Code
Tipo: nova funcionalidade      Tamanho: G      Cartão: não

## Situação atual
Repositório vazio. Existe só o planejamento em PDF (resumido em `docs/CONTEXTO.md`).

## Comportamento esperado
- Ao abrir o `ClaudePet.exe`, aparece um mascote em pixel art (arte provisória gerada por código), sem borda nem barra de título,
  com fundo transparente, sempre no topo, fora da barra de tarefas, no canto inferior direito da área de trabalho (margem de 16 px).
  Todos os cliques atravessam a janela. Ícone na bandeja com "Ocultar/Mostrar mascote" e "Sair".
- O app escuta `POST http://127.0.0.1:47823/event`. Cada hook do Claude Code muda a animação e o balão de fala, seguindo a máquina de estados abaixo.
- `ClaudePet.exe --install-hooks` mescla os hooks no `~/.claude/settings.json` com backup; `--uninstall-hooks` remove só os do mascote.
- `tools/send-event.ps1` simula qualquer evento sem precisar do Claude Code.

## Máquina de estados (src/stateMachine.ts, pura, relógio injetado)
Estados e prioridade: lampada 7 > erro 6 > trabalhando 5 > pensando 4 > comemorando 3 > ocioso 2 > sonolento 1 > dormindo 0.
Guarda o último estado por `sessionId` (vazio vira "default"). Mostra o de maior prioridade; empate → o mais recente.
Cada saída tem `{ state, anim, message }` mais `intro` (animação de uma vez só, tocada antes de `anim`, ou null).

| Evento (campo `event`) | Efeito na sessão | anim | intro | balão |
|---|---|---|---|---|
| SessionStart | ocioso | ocioso | acenar | "Olá! Nova sessão em <pasta?>" (use detail se houver, senão "Olá!") |
| UserPromptSubmit | pensando | pensando | — | "Lendo seu pedido..." |
| PreToolUse Bash | trabalhando | martelando | — | "Rodando <detail>" |
| PreToolUse Edit/Write/MultiEdit/NotebookEdit | trabalhando | escrevendo | — | "Editando <detail>" |
| PreToolUse Read/Grep/Glob/LS | trabalhando | investigando | — | "Procurando <detail>" |
| PreToolUse WebSearch/WebFetch | trabalhando | internet | — | "Pesquisando <detail>" |
| PreToolUse Task/Agent | trabalhando | ajudantes | — | "Chamando ajudantes" |
| PreToolUse outra ferramenta | trabalhando | trabalhando | — | "Usando <toolName>" |
| SubagentStart | trabalhando | ajudantes | — | "Chamando ajudantes" |
| SubagentStop | trabalhando | trabalhando | — | mantém |
| PostToolUse, PermissionDenied | se lampada → trabalhando/trabalhando; senão nada muda | | | |
| PostToolUseFailure | trabalhando (mantém anim) | — | tropeco | "Ops: <detail>" ; soma 1 em errosSeguidos |
| PermissionRequest | lampada | alerta | — | "Preciso da sua aprovação para " + (Bash: "rodar <detail>"; Edit/Write/MultiEdit/NotebookEdit: "editar <detail>"; WebFetch/WebSearch: "acessar <detail>"; outras ou sem detail: "usar <toolName>"; sem nome: "continuar") |
| Notification com notificationType null ou em {permission_prompt, idle_prompt, agent_needs_input, elicitation_dialog} | lampada | alerta | — | frase fixa: permission_prompt "Preciso da sua aprovação"; idle_prompt "Estou esperando sua resposta"; agent_needs_input "Preciso de uma informação sua"; elicitation_dialog "Tenho uma pergunta para você"; null "Estou esperando você" (o detail não entra no balão) |
| Notification com outro tipo | ignorado | | | |
| PreCompact | trabalhando | organizando | — | "Organizando a memória..." |
| Stop | comemorando (expira em 3 s → ocioso) | feliz | — | "Pronto!" ; zera errosSeguidos |
| StopFailure | erro (expira em 5 s → ocioso) | erro | — | "Deu erro: <detail>" |
| Interrupt | ocioso | ocioso | susto | "Opa!" |
| SessionEnd | remove a sessão; se não sobrar nenhuma, vai para sonolento | sonolento | tchau | "Tchau!" |
| desconhecido | ignorado, sem erro | | | |

Timers (via `tick()` chamado a cada 1 s):
- Sessão sem eventos há `sleepAfterMs` (padrão 5 min) e não lampada → ocioso. Lampada sem eventos há 30 min → ocioso.
- Se o estado exibido é ocioso e o último evento (de qualquer sessão) tem mais de `sleepAfterMs` → sonolento; mais de `sleepAfterMs + 60 s` → dormindo.
- Qualquer evento que chegue com o exibido em sonolento/dormindo vira intro "espreguicar" (vence a intro do próprio evento).
- `tick()` só devolve saída quando o que é exibido muda (estado, anim ou mensagem).

## Animações lógicas e fallback (src/skin.ts)
Obrigatórias: ocioso, trabalhando, alerta, dormindo, feliz.
Fallback: pensando, martelando, escrevendo, investigando, internet, ajudantes, organizando → trabalhando;
tropeco, erro, susto → alerta; sonolento → dormindo; acenar, tchau → feliz; espreguicar → ocioso.

## Critérios de aceite
- [x] CA-1 `npm run typecheck`, `npm test`, `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings` e `cargo test` passam sem erros.
- [x] CA-2 `npm run tauri build` gera o instalador NSIS em modo por usuário (`installMode: currentUser`) com WebView2 `embedBootstrapper` e CRT estático.
- [x] CA-3 Janela transparente, sem borda, sempre no topo, fora da barra de tarefas, sem roubar o foco, com cliques atravessando, posicionada a 16 px do canto inferior direito da área de trabalho. A posição é calculada por uma função pura com teste.
- [x] CA-4 O servidor aceita só `POST /event` com `Host` 127.0.0.1/localhost na porta certa, `Content-Type: application/json` e cabeçalho `X-ClaudePet`. Corpo de até 2 MB. Responde 204 e emite `claude-event`. `GET /health` responde 200. Nos demais casos devolve 4xx sem derrubar o app. Porta ocupada vira `server-error`, e o mascote mostra o motivo no balão.
- [x] CA-5 A máquina de estados segue a tabela e os timers acima, com testes Vitest que cobrem cada linha da tabela, a prioridade entre duas sessões, a expiração de comemorando/erro, sonolento/dormindo e espreguiçar.
- [x] CA-6 O sprite toca as tags do JSON do Aseprite (frames em array ou em objeto, `duration` por quadro, direção forward/pingpong) com `image-rendering: pixelated` na escala da skin. Animação ausente cai no fallback.
- [x] CA-7 Texto do Claude Code nunca entra no DOM como HTML. O balão some quando a mensagem é null.
- [x] CA-8 `--install-hooks` faz backup, mescla sem apagar hooks existentes, é idempotente (rodar 2 vezes não duplica), troca a porta ao reinstalar e aborta sem escrever nada se o JSON for inválido. `--uninstall-hooks` remove só os hooks com o marcador `X-ClaudePet` e limpa grupos, arrays e o objeto `hooks` que ficarem vazios. Há testes para cada caso.
- [x] CA-9 O comando gerado funciona no shell que o Claude Code vai usar: no Git Bash (`curl`), ou no PowerShell (com `"shell": "powershell"`) quando o Git Bash não existe.
- [x] CA-10 `tools/send-event.ps1` envia qualquer evento da tabela, com `-Tool`, `-Detail`, `-Session` e `-Port`, e avisa de forma clara se o app não estiver aberto.

## Tarefas
- T-0 Esqueleto: package.json, vite, tsconfig, index.html, Cargo.toml, tauri.conf.json, capabilities, build.rs, main.rs, lib.rs vazio — orquestrador
- T-1 Frontend: stateMachine.ts + testes, skin.ts + testes, sprite.ts, bubble.ts, main.ts, style.css — código médio (sonnet, medium) — `src/`
- T-2 Nativo: lib.rs (CLI, janela, bandeja), server.rs + testes, window_pos.rs + testes — código médio (sonnet, medium) — `src-tauri/src/`
- T-3 hooks_installer.rs + testes — código complexo, mexe em dado do usuário (opus, high) — `src-tauri/src/hooks_installer.rs`
- T-4 Arte provisória e ferramentas: tools/gen-sprite.mjs (sheet.png + sheet.json do Aseprite + skin.json + tools/icon.png), tools/send-event.ps1 — código médio (sonnet, medium) — `tools/`, `skins/`
- T-5 Verificação: instalar dependências, gerar sprite e ícones, typecheck, testes, clippy, build — executor (haiku, low)
- T-6 Teste real: instalar os hooks no settings.json do usuário (com backup, autorizado) e ver o mascote reagir — orquestrador

## Correções — ciclo 1 (auditorias de segurança e de código reprovadas; UX aprovada com ressalvas)
Grupo A — servidor (src-tauri/src/server.rs, Cargo.toml):
- F-1 [alto] Trocar o tiny_http por um laço próprio com `std::net::TcpListener` em 127.0.0.1: `set_read_timeout`/`set_write_timeout` de 2 s; linha de requisição + cabeçalhos ≤ 8 KB; `Content-Length` obrigatório em POST e ≤ 2 MB, recusado ANTES de ler o corpo; `Transfer-Encoding` → 411 ou 400; `Expect: 100-continue` → enviar `HTTP/1.1 100 Continue` só depois de validar (o curl usa isso em corpos > 1 MB); toda resposta com `Connection: close` e `Content-Length`. Um cliente lento ou mentiroso nunca trava nem derruba o app. Manter `validate_request` e `parse_hook_event` puros. Testes com socket real: Content-Length gigante, corpo que nunca chega, cabeçalho enorme, 100-continue, caminho feliz.
- F-2 [baixo] A higiene também remove caracteres invisíveis e de direção (categoria Cf: U+200B–U+200F, U+202A–U+202E, U+2066–U+2069, U+FEFF).
- F-3 [médio] Mensagem de porta ocupada: "A porta N já está em uso. Feche o outro ClaudePet aberto. Se não houver outro, reinstale os hooks com outra porta: ClaudePet.exe --install-hooks --port 47900".
Grupo B — nativo e instalador (lib.rs, config.rs novo, hooks_installer.rs, tauri.conf.json, capabilities):
- F-4 [alto] Janela nunca recebe foco: `"focusable": false` em tauri.conf.json (Tauri 2.13 tem a opção) e confirmar que `show()` não ativa a janela.
- F-5 [médio] Porta configurável de verdade: `%APPDATA%\ClaudePet\config.json` com `{ "porta": N }` (módulo config.rs, leitura pura + testes; ausente ou inválido → 47823 com log). `--install-hooks` grava a porta usada nesse arquivo (mesclando, sem apagar outras chaves); o app lê na inicialização.
- F-6 [médio] Comando bash com `--noproxy '*'` (senão o JSON vai para o proxy de HTTP_PROXY). No PowerShell, `-NoProxy` não existe no 5.1: usar `[System.Net.WebRequest]::DefaultWebProxy = $null` antes do Invoke-RestMethod. Atualizar CONTEXTO.md e o teste CONTRACT_CURL.
- F-7 [baixo] settings.json que é symlink: resolver com `fs::canonicalize` antes de ler e gravar (o backup e o rename agem no arquivo real).
- F-8 [médio/UX] `--help` e `-h` mostram o uso e saem com 0. Mensagem de sucesso acrescenta: "Reabra as sessões do Claude Code e deixe o ClaudePet aberto."
- F-9 [baixo] capabilities: só `core:event:allow-listen` e `core:event:allow-unlisten` (mais o que o `invoke` do comando próprio exigir).
Grupo C — frontend e ferramentas (src/, index.html, tools/send-event.ps1):
- F-10 [médio] `handle()` devolve null quando a saída seria igual à exibida e não há intro (PostToolUse fora da lâmpada, SubagentStop...). O balão não reaparece sem mudança.
- F-11 [médio] sprite.ts agenda cada quadro com `setTimeout(proximo - agora)` em vez de requestAnimationFrame contínuo; animação de 1 quadro não agenda nada. Testes do sprite com agendador e relógio falsos (intro seguida do loop, troca no meio da intro, parada).
- F-12 [baixo] Relógio monotônico (`performance.now`) na máquina de estados.
- F-13 [médio/UX] Notification com frases fixas em português por tipo: permission_prompt → "Preciso da sua aprovação", idle_prompt → "Estou esperando sua resposta", agent_needs_input → "Preciso de uma informação sua", elicitation_dialog → "Tenho uma pergunta para você", null → "Estou esperando você". O texto em inglês do Claude Code não vai para o balão.
- F-14 [UX] PermissionRequest por ferramenta: Bash → "Preciso da sua aprovação para rodar <detail>"; Edit/Write/MultiEdit/NotebookEdit → "...para editar <detail>"; WebFetch/WebSearch → "...para acessar <detail>"; outras → "...para usar <toolName>".
- F-15 [médio/UX] prefers-reduced-motion: loops mostram só o primeiro quadro (intros continuam, são curtas).
- F-16 [baixo/UX] Skin ausente: balão "Não encontrei o personagem. Reinstale o ClaudePet." e o detalhe técnico só no console.
- F-17 [baixo/UX] canvas com role="img"; o balão só é anunciado (aria-live) na lâmpada e no erro.
- F-18 [baixo] Testes: timers com duas sessões; SessionEnd com o mascote dormindo.
- F-19 [baixo] send-event.ps1: `[ValidateRange(1024,65535)]` em -Port e `-TimeoutSec 3`.

## Correções — ciclo 2 (segurança e código aprovados; UX reprovada por texto cortado)
Grupo D — Rust (server.rs, hooks_installer.rs, config.rs, lib.rs):
- G-1 [alto/UX] Mensagem de porta ocupada com no máximo 110 caracteres (o balão mostra 4 linhas de ~32), sugerindo porta+1 e o nome `ClaudePet.exe` (padronizar o nome em todas as mensagens). Ex.: "A porta 47823 está em uso. Feche o outro ClaudePet ou rode ClaudePet.exe --install-hooks --port 47824 e reabra o app." Conferir de verdade abrindo dois .exe.
- G-2 [médio] Mensagem de sucesso do instalador: se a porta mudou em relação à anterior (config.json ou hooks antigos), dizer "Feche o ClaudePet pela bandeja (Sair) e abra de novo para usar a porta N."; senão, a frase atual.
- G-3 [médio] `--install-hooks` sem `--port` usa a porta do config.json; o padrão 47823 só quando não há config válido.
- G-4 [baixo] Servidor: 1 s para os cabeçalhos chegarem e prazo total de 1,5 s por conexão (drenagem ≤ 0,2 s), para um cliente parado não calar os hooks (curl -m 1).
- G-5 [baixo] Desserializar o corpo numa struct só com os campos usados (campos desconhecidos e `tool_input.content` ignorados sem alocar) e truncar antes de higienizar.
- G-6 [baixo] Comando PowerShell: no pwsh 6+ usar `-NoProxy` (o HttpClient ignora DefaultWebProxy); manter o 5.1 como está.
- G-7 [baixo] Testes de symlink que não rodam sem o modo desenvolvedor: injetar a resolução do link para testar a lógica sem criar links, ou marcar `#[ignore = "motivo"]`; nunca "ok" sem testar.
Grupo E — frontend e ferramentas (src/, index.html, tools/send-event.ps1):
- G-8 [baixo/UX] Região aria-live fixa e sempre presente no DOM, separada do balão visual; só recebe texto na lâmpada e no erro.
- G-9 [baixo/UX] send-event.ps1: porta padrão lida de `%APPDATA%\ClaudePet\config.json` (`porta`), senão 47823; ajuda e exemplo de Notification sem prometer que o Detail vira o texto do balão.
- G-10 [baixo] stateMachine.test.ts: nome do teste de SessionEnd dormindo diz o que ele prova.
- G-11 [baixo] Máquina de estados: descarta sessões sem eventos há mais de 30 min e guarda no máximo 32 (sai a mais antiga), com testes.

## Resultado
Auditoria do ciclo 2 aprovada (segurança, código e UX). Verificação: typecheck ok, Vitest 127/127, npm audit 0, cargo fmt/clippy ok,
cargo test 89 ok + 2 ignorados (links reais exigem modo desenvolvedor), instalador NSIS de 3,0 MB sem dependência de VCRUNTIME140.
Teste real: hooks instalados no ~/.claude/settings.json (backup settings.json.claudepet-backup-1797343934, chaves originais intactas);
o mascote reagiu ao PreToolUse desta própria sessão do Claude Code ("Usando PowerShell") sem reiniciar a sessão.

## Pendências (não bloqueantes, da auditoria final)
- [médio] hooks_installer: se o config.json não puder ser gravado e a porta mudar, a mensagem se contradiz e os hooks ficam numa porta diferente da do app. Validar o config antes e abortar com "Nada foi alterado".
- [baixo] config.rs grava sem temporário+rename; aviso de porta ocupada some na primeira troca de estado; bind recusado por permissão (Hyper-V/WSL) aparece como "em uso"; `tool_input` que não é objeto derruba o evento (400); send-event.ps1 aceita porta não inteira no config; falta teste de 2 MB com 100-continue dentro de 1,5 s; ramo `-NoProxy` do pwsh 7 não executado (pwsh ausente); `curl` imprime o corpo de respostas 4xx (só com entrada malformada).
- [baixo/UX] quebra de linha no meio de "--install-hooks" no balão de porta ocupada.
- Critério de passagem da Fase 1 do PDF ("um dia de uso real") depende do uso do usuário.
