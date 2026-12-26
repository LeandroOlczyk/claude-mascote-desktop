; Ganchos do instalador NSIS do ClaudePet (tauri.conf.json → bundle.windows.nsis.installerHooks).
;
; O installer.nsi do Tauri inclui este arquivo no topo, antes dos !define do produto
; (PRODUCTNAME, MAINBINARYNAME...). Por isso o que é compilado na hora da inclusão (Var, Function)
; usa só as constantes daqui; as macros NSIS_HOOK_* são expandidas depois, dentro das seções, e lá
; os !define e as variáveis do template ($PassiveMode, $UpdateMode) já existem.
;
; O nome do valor Run é o mesmo de src/autostart.rs (RUN_VALUE).
;
; Fluxo (instalação por usuário, sem administrador):
; - Instalar: roda "ClaudePet.exe --install-hooks" (porta do config.json, senão 47823; shell auto;
;   não duplica entradas). Falhou → avisa e segue. NÃO liga "Iniciar com o Windows": quem pergunta
;   é o próprio app, na primeira abertura (src/autostart.rs).
; - Atualizar (instalar por cima): hooks de novo (idempotente) e a escolha de "Iniciar com o
;   Windows" é respeitada: se o valor existia, é regravado com o caminho atual; se não, fica sem.
;   Na atualização pela tela, a opção padrão roda o desinstalador antigo ANTES da seção Install,
;   e ele apaga a entrada Run; por isso o estado anterior é lido já no .onGUIInit, antes de
;   qualquer página. No modo silencioso não há essa página (nada é desinstalado antes) e a
;   leitura acontece no NSIS_HOOK_PREINSTALL.
; - Desinstalar: fecha o app, roda "--uninstall-hooks" (falha não bloqueia) e apaga a entrada Run.
;   %APPDATA%\ClaudePet (config.json, skins e claudepet.log) fica: a caixa "Remover dados do
;   programa" do template só apaga %APPDATA%\<identifier> e %LOCALAPPDATA%\<identifier> (dados do
;   WebView2). Com /UPDATE (atualização automática) nada disso roda.
; - O "Executar ClaudePet" da página final é do próprio template (MUI_FINISHPAGE_RUN).

!define CLAUDEPET_RUN_KEY "Software\Microsoft\Windows\CurrentVersion\Run"
!define CLAUDEPET_RUN_VALUE "ClaudePet"
!define CLAUDEPET_HOOKS_FAILED "Não consegui ligar o mascote ao Claude Code. Abra o ClaudePet e use 'Reinstalar hooks do Claude Code' no menu."
!define CLAUDEPET_UNHOOK_FAILED "Não consegui desligar o mascote do Claude Code. Isso não atrapalha o Claude Code; o motivo está em %APPDATA%\ClaudePet\claudepet.log."

Var ClaudePetStateRead     ; 1 depois de ler o estado anterior
Var ClaudePetHadRunEntry   ; 1 se a entrada "Iniciar com o Windows" existia
Var ClaudePetRegValue      ; valor lido do registro (só para saber se existe)
Var ClaudePetExitCode      ; código de saída do ClaudePet.exe chamado pelo instalador

; Roda antes de qualquer página (o template não usa este gancho do MUI).
!define MUI_CUSTOMFUNCTION_GUIINIT ClaudePetRememberPreviousInstall

; Lê, uma vez, se a entrada Run existia.
Function ClaudePetRememberPreviousInstall
  ${If} $ClaudePetStateRead == 1
    Return
  ${EndIf}
  StrCpy $ClaudePetStateRead 1

  ; ReadRegStr marca erro quando o valor não existe (um valor vazio existe).
  ClearErrors
  ReadRegStr $ClaudePetRegValue HKCU "${CLAUDEPET_RUN_KEY}" "${CLAUDEPET_RUN_VALUE}"
  ${If} ${Errors}
    StrCpy $ClaudePetHadRunEntry 0
  ${Else}
    StrCpy $ClaudePetHadRunEntry 1
  ${EndIf}
FunctionEnd

!macro NSIS_HOOK_PREINSTALL
  Call ClaudePetRememberPreviousInstall
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ; O Windows guarda os ícones em cache: sem este aviso (SHCNE_ASSOCCHANGED), o atalho pode continuar
  ; com o desenho da versão anterior.
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'

  ; Hooks do Claude Code. Sem --port: o exe usa a porta do config.json, ou 47823.
  DetailPrint "Ligando o mascote ao Claude Code..."
  ClearErrors
  ExecWait '"$INSTDIR\${MAINBINARYNAME}.exe" --install-hooks' $ClaudePetExitCode
  ${If} ${Errors}
  ${OrIf} $ClaudePetExitCode != 0
    DetailPrint "${CLAUDEPET_HOOKS_FAILED}"
    ${If} $PassiveMode != 1
      MessageBox MB_OK|MB_ICONEXCLAMATION "${CLAUDEPET_HOOKS_FAILED}" /SD IDOK
    ${EndIf}
  ${EndIf}

  ; "Iniciar com o Windows": só mantém a escolha que o usuário já tinha feito.
  ${If} $ClaudePetHadRunEntry == 1
    WriteRegStr HKCU "${CLAUDEPET_RUN_KEY}" "${CLAUDEPET_RUN_VALUE}" '"$INSTDIR\${MAINBINARYNAME}.exe"'
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  ${If} $UpdateMode != 1
    ; Fecha o app primeiro: se o usuário cancelar, os hooks continuam no lugar.
    !insertmacro CheckIfAppIsRunning "$INSTDIR\${MAINBINARYNAME}.exe" "${PRODUCTNAME}"
    DetailPrint "Desligando o mascote do Claude Code..."
    ClearErrors
    ExecWait '"$INSTDIR\${MAINBINARYNAME}.exe" --uninstall-hooks' $ClaudePetExitCode
    ${If} ${Errors}
    ${OrIf} $ClaudePetExitCode != 0
      DetailPrint "${CLAUDEPET_UNHOOK_FAILED}"
      ${If} $PassiveMode != 1
        MessageBox MB_OK|MB_ICONINFORMATION "${CLAUDEPET_UNHOOK_FAILED}" /SD IDOK
      ${EndIf}
    ${EndIf}
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ; O template também apaga este valor fora do /UPDATE; repetido aqui porque a entrada é nossa
  ; (criada pelo app) e não pode depender de um detalhe do template.
  ${If} $UpdateMode != 1
    DeleteRegValue HKCU "${CLAUDEPET_RUN_KEY}" "${CLAUDEPET_RUN_VALUE}"
  ${EndIf}
!macroend
