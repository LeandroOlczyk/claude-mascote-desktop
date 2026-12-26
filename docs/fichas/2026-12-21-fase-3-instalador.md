# Fase 3 — Instalador
Tipo: nova funcionalidade      Tamanho: M      Cartão: não
Commit inicial: 9a8e27d (Fase 2 ainda não commitada); cópia do estado do fim da Fase 2 em C:\Users\leand\AppData\Local\Temp\claude\s\447589679616\scratchpad\snap-fim-fase2 (src, tauri.conf.json, Cargo.toml, capabilities, CONTEXTO.md)

## Situação atual (o que acontece / o que falta)
- `npm run tauri build` já gera `ClaudePet_<versão>_x64-setup.exe` (NSIS, por usuário, WebView2 embutido como bootstrapper, CRT estático).
- Mas o instalador só copia o app: não configura os hooks do Claude Code, não liga "Iniciar com o Windows" e a desinstalação deixa
  os hooks no `~/.claude/settings.json` (o curl falha em silêncio, mas fica lixo).
- O dono vai manter o projeto num repositório privado no GitHub e quer reinstalar fácil pelo `.exe` se perder ou formatar o PC.

## Comportamento esperado (PDF: "Fase 3 · Instalador — Setup.exe com NSIS, instala os hooks"; critério: "instala num PC limpo")
1. Instalar: copia o app (por usuário, sem administrador), garante o WebView2, cria o atalho no menu Iniciar, roda
   `ClaudePet.exe --install-hooks` (porta do config.json, senão 47823; shell auto, que cai para PowerShell sem Git Bash), liga
   "Iniciar com o Windows" e oferece abrir o mascote no fim.
2. Se a configuração dos hooks falhar, o instalador não falha: avisa em pt-BR "Não consegui ligar o mascote ao Claude Code.
   Abra o ClaudePet e use 'Reinstalar hooks do Claude Code' no menu." e segue.
3. Atualizar = instalar por cima: config.json, skins do usuário e hooks continuam valendo (sem duplicar entradas).
4. Desinstalar: fecha o app se estiver aberto, roda `--uninstall-hooks` (remove só as entradas marcadas), apaga a entrada de
   "Iniciar com o Windows" e mantém `%APPDATA%\ClaudePet` (config e skins do usuário).
5. Bandeja: item marcável "Iniciar com o Windows" (padrão ligado), que liga/desliga a entrada `HKCU\Software\Microsoft\Windows\
   CurrentVersion\Run\ClaudePet` com o caminho atual do exe entre aspas; a marca reflete o registro (fonte da verdade).
6. Backups do settings.json: o instalador de hooks mantém só os 5 backups `settings.json.claudepet-backup-*` mais recentes.
7. GitHub (com OK do dono para publicar): workflow `.github/workflows/instalador.yml` que, num push de tag `v*` ou manual, gera o
   instalador no `windows-latest` e o anexa a uma Release (rascunho) do repositório privado. `docs/INSTALAR.md` explica: baixar o
   `.exe` da Release, aviso do SmartScreen ("Mais informações → Executar assim mesmo"), o que o instalador faz e como desinstalar.

## Telas e partes afetadas
`src-tauri/tauri.conf.json` (`bundle.windows.nsis.installerHooks`), `src-tauri/windows/hooks.nsh` (novo), `src-tauri/src/`
(autostart, tray, hooks_installer: poda de backups), `.github/workflows/instalador.yml` (novo), `docs/INSTALAR.md` (novo), `docs/CONTEXTO.md`.

## Critérios de aceite
- [x] CA-1 O setup instala sem administrador em `%LOCALAPPDATA%`, cria o atalho e, no fim, os hooks estão no settings.json
  (entradas marcadas, sem duplicar ao instalar de novo) e a entrada Run aponta para o exe instalado.
- [ ] CA-2 Falha no `--install-hooks` (ex.: settings.json com JSON inválido) não derruba a instalação e mostra o aviso da ficha.
- [x] CA-3 Desinstalar remove só as entradas marcadas dos hooks e a entrada Run, e mantém `%APPDATA%\ClaudePet`.
- [x] CA-4 O item "Iniciar com o Windows" da bandeja liga e desliga a entrada Run (lógica testada com chave/caminho injetados).
- [x] CA-5 Só os 5 backups mais recentes ficam (teste com pasta temporária).
- [x] CA-6 O exe não depende do VC++ Redistributable; o WebView2 é instalado se faltar (bootstrapper embutido).
- [x] CA-7 Workflow do GitHub válido (sintaxe, passos de build, artefato) e `docs/INSTALAR.md` claro para quem não programa.
- [x] CA-8 Sem regressões: typecheck, testes TS, `npm audit`, fmt, clippy, cargo test e build de release.

## Tarefas
- T-1 Instalador e autostart — opus, high — `src-tauri/**` (hooks.nsh, tauri.conf.json, autostart em Rust, tray, poda de backups).
- T-2 GitHub e documentação — sonnet, medium — `.github/workflows/instalador.yml`, `docs/INSTALAR.md`.
- T-1 também: log de erros em `%APPDATA%\ClaudePet\claudepet.log` (no release o `eprintln!` não vai para lugar nenhum),
  com tamanho limitado (ex.: troca para `.old` acima de 256 KB), sem dados sensíveis.

## Critério extra
- [x] CA-9 Erros do app em release vão para `%APPDATA%\ClaudePet\claudepet.log`, com tamanho limitado (teste com pasta temporária).

## Resultado (21/12/2026)
Auditoria (opus, high): aprovada. CA-1, CA-2 e CA-3 aprovados por leitura do hooks.nsh e do script NSIS gerado; o teste real
(rodar o setup neste PC) muda o settings.json e o registro de verdade e espera o OK do dono. Achados corrigidos pelo orquestrador:
[médio] workflow com `contents: write` no job todo → token só de leitura no build, `persist-credentials: false` e Release num job
separado (`release`, ubuntu, `contents: write`, baixa o artefato); [baixo] marca do "Iniciar com o Windows" invertia na partida se
o registro não pudesse ser lido → agora só desfaz a inversão depois de um clique; [baixo] conferência tag × versão movida para logo
depois do checkout; [baixo] INSTALAR.md explica a tela "Já instalado", a caixa "Remover dados do programa" (não apaga
`%APPDATA%\ClaudePet`), o atalho na área de trabalho e o "Desativar" dos aplicativos de inicialização do Windows.
Também: os 3 achados baixos da auditoria do arrasto (H-25) — uma constante só (`MAX_CONTENT`), log quando o ponto de pega é
inválido, sem escala volta à posição do cursor — e o `??` inútil do pointerBinding.ts.
Verificação: typecheck; vitest 357; node --test 46; npm audit 0; fmt; clippy -D warnings; cargo test 190 (+3 ignorados); build com
setup de 3,06 MiB. Exe sem VCRUNTIME/MSVCP (só api-ms-win-crt-*, do Windows 10/11); bootstrapper do WebView2 embutido.

## Pendências
- O Defender pode voltar a alertar (exe sem assinatura): não houve alerta no 2º teste, mas falta testar o "Sim" da pergunta,
  que grava a entrada Run, e o outro PC. Se voltar: enviar à Microsoft como falso positivo ou assinar o app.
- Não testados: telas do instalador e o aviso de falha dos hooks (CA-2, só por leitura).
- Workflow: repositório privado enviado em 26/12 com a tag `v0.1.0`; falta conferir o resultado no GitHub Actions.
- [baixo] No modo passivo (/P) o aviso de falha dos hooks vai só para o log do instalador (hoje nenhum fluxo usa /P).
- [baixo] O "Desativar" dos aplicativos de inicialização do Windows (StartupApproved) não desmarca o item (documentado).

## Teste real do setup (22/12/2026, com OK do dono, modo silencioso /S)
- OK: instalar (exe, atalho, desinstalador, Run com aspas); por cima (hooks não duplicam, Run mantido); por cima com o início
  automático desligado (escolha respeitada); desinstalar (app, atalho, hooks e Run removidos; config.json e resto do settings.json intactos).
- FALHOU: instalar de novo depois de desinstalar. O Defender detectou `Behavior:Win32/Persistence.A!ml` (1ª vez às 05:53:59) e pôs
  o exe em quarentena; os hooks não foram gravados, e o setup saiu com 0 (numa repetição, com 2). CA-1 continua aberto.
- Não provado: criar os hooks a partir do zero pelo setup (nas etapas que passaram eles já existiam); telas do instalador e o aviso do CA-2.
- Causa provável (hipótese): exe novo, sem assinatura, que grava a entrada Run e mexe em outro programa. As instalações
  seguidas do teste podem ter contribuído.

## Mudança pedida pelo dono (22/12/2026)
O instalador não liga mais "Iniciar com o Windows": o app pergunta uma vez, na primeira abertura, e só liga com "Sim". Na atualização
a escolha anterior é mantida. Substitui a parte da entrada Run no item 1 do comportamento esperado, no "padrão ligado" do item 5 e no CA-1.
Auditoria (opus, medium): aprovada; 3 achados médios corrigidos (marca gravada mesmo com a entrada já ligada, aviso se o "Sim" falhar,
caixa sempre à frente). Verificação: fmt, clippy, cargo test 195, build.
2º teste real (22/12/2026, /S, partindo sem hooks): os 15 hooks foram criados do zero, nenhuma entrada Run, resto do settings.json intacto,
app aberto, exe no lugar 40 s depois e nenhum alerta novo do Defender. Instalar por cima e desinstalar não foram repetidos nesta versão.
