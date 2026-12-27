<#
.SYNOPSIS
Envia um evento de hook do Claude Code ao ClaudePet, para testar o mascote sem abrir o Claude.

.DESCRIPTION
Monta o mesmo JSON que o Claude Code manda aos hooks e faz POST em http://127.0.0.1:<porta>/event.
Com -Demo, percorre todos os estados do mascote com pausa de 3 segundos entre eles.
Se o app não estiver aberto, avisa e sai com código 1.

.PARAMETER Event
Nome do evento do hook (SessionStart, PreToolUse, Stop...). Obrigatório, a menos que use -Demo.

.PARAMETER Tool
Ferramenta usada nos eventos de ferramenta e de permissão. Padrão: Bash.

.PARAMETER Detail
Texto principal do evento: comando (Bash), arquivo (Edit/Write/Read), padrão (Grep/Glob), consulta (WebSearch),
URL (WebFetch), descrição (Task), mensagem (Notification) ou erro (PostToolUseFailure/StopFailure; por exemplo rate_limit).
O balão só mostra o nome de arquivos; o resto vira uma frase simples.

.PARAMETER Session
Identificador da sessão (uma conversa). Padrão: teste. Use outro para simular uma segunda conversa.

.PARAMETER Agent
Identificador do agente que causou o evento. Vazio (padrão): a conversa principal. Um SubagentStart com -Agent traz
um ajudante para a tela; os eventos com o mesmo -Agent dizem o que ele faz, e o SubagentStop o leva embora.

.PARAMETER Cwd
Pasta do projeto enviada no campo cwd. O mascote mostra o nome da última pasta no balão e procura a janela
por ele; vale o primeiro nome que chegar em cada -Session, até o SessionEnd. Padrão: a pasta atual.

.PARAMETER Steps
Andamento da tarefa: "2/5" manda uma lista de 5 passos com 2 feitos e o terceiro em andamento (vale por um
PreToolUse da lista do Claude; -Tool e -Detail são ignorados). Um UserPromptSubmit esconde a lista.

.PARAMETER NotificationType
Tipo da notificação, usado só no evento Notification (por exemplo permission_prompt ou idle_prompt).

.PARAMETER Port
Porta do ClaudePet (1024 a 65535). Padrão: o campo "porta" de %APPDATA%\ClaudePet\config.json; sem ele, 47823.

.PARAMETER Demo
Percorre uma sequência com todos os eventos e as ferramentas que têm animação própria, com pausas
de 3 segundos.

.EXAMPLE
powershell -File tools/send-event.ps1 -Event PreToolUse -Tool Bash -Detail "npm test"

.EXAMPLE
powershell -File tools/send-event.ps1 -Event Notification -NotificationType permission_prompt
# O balão mostra uma frase fixa do tipo da notificação; o -Detail não vira o texto do balão.

.EXAMPLE
powershell -File tools/send-event.ps1 -Event PermissionRequest -Tool Bash -Detail "rm -rf build" -Cwd C:\projetos\meu-app
# A lâmpada acende com "meu-app" no balão; clicar nela traz a janela cujo título contém esse nome.

.EXAMPLE
powershell -File tools/send-event.ps1 -Event PermissionRequest -Session outra -Cwd C:\projetos\loja
# Com a lâmpada anterior ainda acesa: "E mais 1 conversa esperando".

.EXAMPLE
powershell -File tools/send-event.ps1 -Event Stop
# 5 minutos ou mais depois de um -Event UserPromptSubmit, deixa a bandeirinha de tarefa pronta ao lado do mascote.
# Para vê-la sem esperar: menu do mascote > Ver todas as animações.

.EXAMPLE
powershell -File tools/send-event.ps1 -Event SubagentStart -Agent a1
# Um pet pequeno sai de trás do mascote. Depois: -Event PreToolUse -Tool Read -Agent a1 (pega a lupa).

.EXAMPLE
powershell -File tools/send-event.ps1 -Event PreToolUse -Steps 1/3
# A barra embaixo dos pés dele mostra o segundo de três passos. Depois: -Steps 2/3 e -Event Stop (enche e some).

.EXAMPLE
powershell -File tools/send-event.ps1 -Demo -Port 47823
#>
[CmdletBinding()]
param(
    [ValidateSet(
        'SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PostToolUseFailure',
        'PermissionRequest', 'PermissionDenied', 'Notification', 'SubagentStart', 'SubagentStop',
        'PreCompact', 'Stop', 'StopFailure', 'SessionEnd', 'Interrupt')]
    [string]$Event,
    [string]$Tool = 'Bash',
    [string]$Detail = '',
    [string]$Session = 'teste',
    [string]$Agent = '',
    [string]$Cwd = (Get-Location).Path,
    [string]$NotificationType = '',
    [ValidatePattern('^\d{1,2}/\d{1,2}$')]
    [string]$Steps,
    [ValidateRange(1024, 65535)]
    [int]$Port,
    [switch]$Demo
)

$ErrorActionPreference = 'Stop'

$PortaPadrao = 47823

$EventosComFerramenta = 'PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'PermissionRequest', 'PermissionDenied'
$EventosComErro = 'PostToolUseFailure', 'StopFailure'

# Campo de tool_input que cada ferramenta usa.
$CampoDaFerramenta = @{
    Bash      = 'command'
    Edit      = 'file_path'
    Write     = 'file_path'
    MultiEdit = 'file_path'
    NotebookEdit = 'notebook_path'
    Read      = 'file_path'
    Grep      = 'pattern'
    Glob      = 'pattern'
    WebSearch = 'query'
    WebFetch  = 'url'
    Task      = 'description'
    Agent     = 'description'
}

# Porta gravada pelo ClaudePet em %APPDATA%\ClaudePet\config.json. Ausente ou inválida: porta padrão.
function Get-PortaConfigurada {
    if (-not $env:APPDATA) { return $PortaPadrao }
    $arquivo = Join-Path $env:APPDATA 'ClaudePet\config.json'
    if (-not (Test-Path -LiteralPath $arquivo -PathType Leaf)) { return $PortaPadrao }
    try {
        $porta = [int](Get-Content -LiteralPath $arquivo -Raw -Encoding UTF8 | ConvertFrom-Json).porta
    }
    catch {
        return $PortaPadrao
    }
    if ($porta -lt 1024 -or $porta -gt 65535) { return $PortaPadrao }
    return $porta
}

function New-ToolInput([string]$Ferramenta, [string]$Texto) {
    $campo = $CampoDaFerramenta[$Ferramenta]
    if (-not $campo) { $campo = 'command' }
    return @{ $campo = $Texto }
}

# "2/5" vira a lista de passos que o Claude manda.
function New-ListaDePassos([string]$Andamento) {
    [int]$feitos, [int]$total = $Andamento -split '/'
    $itens = for ($i = 0; $i -lt $total; $i++) {
        $estado = if ($i -lt $feitos) { 'completed' } elseif ($i -eq $feitos) { 'in_progress' } else { 'pending' }
        @{ content = "Passo $($i + 1)"; status = $estado }
    }
    return @{ todos = @($itens) }
}

function New-Payload([string]$NomeEvento, [string]$Ferramenta, [string]$Texto, [string]$Sessao, [string]$TipoNotificacao, [string]$Pasta, [string]$Agente, [string]$Andamento) {
    $payload = [ordered]@{
        session_id      = $Sessao
        hook_event_name = $NomeEvento
        cwd             = $Pasta
    }
    if ($Agente) {
        $payload.agent_id = $Agente
        $payload.agent_type = 'general-purpose'
    }
    if ($EventosComFerramenta -contains $NomeEvento) {
        $payload.tool_name = $Ferramenta
        $payload.tool_input = New-ToolInput $Ferramenta $Texto
    }
    if ($Andamento -and $NomeEvento -eq 'PreToolUse') {
        $payload.tool_name = 'TodoWrite'
        $payload.tool_input = New-ListaDePassos $Andamento
    }
    if ($NomeEvento -eq 'Notification') {
        $payload.message = $Texto
        $payload.notification_type = $TipoNotificacao
    }
    if ($EventosComErro -contains $NomeEvento) {
        $payload.error = $Texto
    }
    return $payload
}

function Write-FalhaEExit([string]$Mensagem) {
    [Console]::Error.WriteLine($Mensagem)
    exit 1
}

function Send-Evento([hashtable]$Parametros) {
    $payload = New-Payload $Parametros.Event $Parametros.Tool $Parametros.Detail $Parametros.Session $Parametros.NotificationType $Parametros.Cwd $Parametros.Agent $Parametros.Steps
    $corpo = [System.Text.Encoding]::UTF8.GetBytes(($payload | ConvertTo-Json -Depth 5 -Compress))
    $uri = "http://127.0.0.1:$($Parametros.Port)/event"
    try {
        Invoke-RestMethod -Uri $uri -Method Post -Body $corpo `
            -ContentType 'application/json; charset=utf-8' -TimeoutSec 3 -Headers @{ 'X-ClaudePet' = '1' } | Out-Null
    }
    catch {
        if ($_.Exception.Response) {
            Write-FalhaEExit "O ClaudePet respondeu com erro ao evento $($Parametros.Event): $($_.Exception.Message)"
        }
        Write-FalhaEExit "O ClaudePet não está aberto na porta $($Parametros.Port). Abra o app e tente de novo."
    }
}

function Get-SequenciaDemo {
    return @(
        @{ Event = 'SessionStart' },
        @{ Event = 'UserPromptSubmit'; Detail = 'Corrija o bug do login' },
        @{ Event = 'PreToolUse'; Steps = '0/3' },
        @{ Event = 'PreToolUse'; Tool = 'Read'; Detail = 'src/login.ts' },
        @{ Event = 'PreToolUse'; Tool = 'Grep'; Detail = 'function login' },
        @{ Event = 'PreToolUse'; Tool = 'WebSearch'; Detail = 'erro 401 no login' },
        @{ Event = 'PreToolUse'; Tool = 'Bash'; Detail = 'npm test' },
        # Só a terceira falha seguida faz tropeçar.
        @{ Event = 'PostToolUseFailure'; Tool = 'Bash'; Detail = 'npm test falhou com código 1' },
        @{ Event = 'PostToolUseFailure'; Tool = 'Bash'; Detail = 'npm test falhou com código 1' },
        @{ Event = 'PostToolUseFailure'; Tool = 'Bash'; Detail = 'npm test falhou com código 1' },
        @{ Event = 'PermissionRequest'; Tool = 'Bash'; Detail = 'rm -rf build' },
        @{ Event = 'Notification'; NotificationType = 'permission_prompt'; Detail = 'Claude precisa da sua permissão' },
        # Outra conversa também pede: o balão troca de projeto e conta a primeira.
        @{ Event = 'PermissionRequest'; Tool = 'Bash'; Detail = 'npm install'; Session = 'outra'; Cwd = 'C:\projetos\outro-projeto' },
        @{ Event = 'SessionEnd'; Session = 'outra'; Cwd = 'C:\projetos\outro-projeto' },
        @{ Event = 'PreToolUse'; Steps = '1/3' },
        @{ Event = 'PreToolUse'; Tool = 'Edit'; Detail = 'src/login.ts' },
        @{ Event = 'PostToolUse'; Tool = 'Edit'; Detail = 'src/login.ts' },
        @{ Event = 'PreToolUse'; Tool = 'Task'; Detail = 'Revisar os testes' },
        @{ Event = 'SubagentStart'; Agent = 'a1' },
        @{ Event = 'SubagentStart'; Agent = 'a2' },
        @{ Event = 'PreToolUse'; Tool = 'Read'; Detail = 'src/login.ts'; Agent = 'a1' },
        @{ Event = 'PreToolUse'; Tool = 'Bash'; Detail = 'npm test'; Agent = 'a2' },
        @{ Event = 'SubagentStop'; Agent = 'a1' },
        @{ Event = 'SubagentStop'; Agent = 'a2' },
        @{ Event = 'PreToolUse'; Steps = '2/3' },
        @{ Event = 'PreCompact' },
        @{ Event = 'Interrupt' },
        @{ Event = 'StopFailure'; Detail = 'rate_limit' },
        @{ Event = 'Stop' },
        @{ Event = 'SessionEnd' }
    )
}

function Invoke-Demo([hashtable]$Base) {
    $passos = Get-SequenciaDemo
    for ($i = 0; $i -lt $passos.Count; $i++) {
        $parametros = $Base.Clone()
        foreach ($chave in $passos[$i].Keys) { $parametros[$chave] = $passos[$i][$chave] }
        Write-Host ("[{0}/{1}] {2} {3}" -f ($i + 1), $passos.Count, $parametros.Event, $parametros.Detail)
        Send-Evento $parametros
        if ($i -lt $passos.Count - 1) { Start-Sleep -Seconds 3 }
    }
}

if (-not $PSBoundParameters.ContainsKey('Port')) { $Port = Get-PortaConfigurada }

$base = @{
    Event            = $Event
    Tool             = $Tool
    Detail           = $Detail
    Session          = $Session
    Agent            = $Agent
    NotificationType = $NotificationType
    Steps            = $Steps
    Cwd              = $Cwd
    Port             = $Port
}

if ($Demo) {
    Invoke-Demo $base
}
elseif ($Event) {
    Send-Evento $base
    Write-Host "Evento $Event enviado."
}
else {
    Write-FalhaEExit 'Informe -Event com o nome do evento (ou use -Demo). Veja os exemplos com: Get-Help .\tools\send-event.ps1 -Examples'
}
