//! Servidor HTTP local (127.0.0.1) que recebe os hooks do Claude Code e os repassa ao frontend.
//!
//! Atende uma conexão por vez, com prazos curtos e limites de tamanho: nenhum cliente lento ou
//! mentiroso trava ou derruba o app, e nada aloca mais que o limite. Etapas de cada conexão:
//! cabeçalhos com limite (`read_head`) -> parse puro (`parse_head`) -> validação pura
//! (`validate_request`) -> corpo com limite (`read_body`) -> parse puro (`parse_hook_event`) -> emissão.
//! O JSON é lido direto para uma struct só com os campos usados e cada texto já sai higienizado e
//! truncado do desserializador: nada é alocado em proporção ao que o app ignora.
//! Os logs nunca incluem o conteúdo dos payloads.

use std::io::{self, Read, Write};
use std::net::{Ipv4Addr, Shutdown, TcpListener, TcpStream};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::de::{self, IgnoredAny, MapAccess, SeqAccess, Visitor};
use serde::{Deserialize, Deserializer, Serialize};
use tauri::{AppHandle, Emitter, Manager};

use crate::steps::{self, StepChange};
use crate::usage::Transcripts;

/// Linha de requisição + cabeçalhos.
const MAX_HEAD_BYTES: usize = 8 * 1024;
const MAX_BODY_BYTES: usize = 2 * 1024 * 1024;
/// Prazo de cada escrita no socket.
const WRITE_TIMEOUT: Duration = Duration::from_secs(1);
/// Prazo para os cabeçalhos chegarem. O curl dos hooks desiste em 1 s (`-m 1`): um cliente parado
/// não pode calar os hooks seguintes por mais tempo que isso.
const HEAD_DEADLINE: Duration = Duration::from_secs(1);
/// Prazo total para receber a requisição inteira (contra quem manda um byte de cada vez).
const REQUEST_DEADLINE: Duration = Duration::from_millis(1500);
/// Depois de responder: quanto tempo e quantos bytes descartar antes de fechar.
const LINGER_DEADLINE: Duration = Duration::from_millis(200);
const MAX_LINGER_BYTES: u64 = 64 * 1024;

const HEAD_END: &[u8] = b"\r\n\r\n";
const CONTINUE: &[u8] = b"HTTP/1.1 100 Continue\r\n\r\n";
const MARKER_HEADER: &str = "X-ClaudePet";

const MAX_SESSION_ID: usize = 64;
const MAX_AGENT_ID: usize = 128;
const MAX_EVENT: usize = 40;
const MAX_TOOL_NAME: usize = 64;
const MAX_NOTIFICATION_TYPE: usize = 40;
const MAX_TRIGGER: usize = 40;
const MAX_DETAIL: usize = 120;
const MAX_PROJECT: usize = 120;
/// Caminhos do hook (`cwd`, `transcript_path`).
const MAX_PATH: usize = 4096;

/// Como ficou a subida do servidor.
#[derive(Debug, Clone, Copy)]
pub struct ServerStatus {
    pub ok: bool,
    pub port: u16,
}

/// Evento enviado ao frontend (`claude-event`).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PetEvent {
    pub session_id: String,
    /// O agente (ajudante) que causou o evento; `None` na conversa principal.
    pub agent_id: Option<String>,
    pub event: String,
    pub tool_name: Option<String>,
    pub detail: Option<String>,
    pub notification_type: Option<String>,
    /// O que causou a compactação da memória ("manual" ou "auto"), só no PreCompact.
    pub trigger: Option<String>,
    /// Nome da pasta em que a conversa começou, para o balão e para achar a janela que espera.
    pub project: Option<String>,
    /// O que mudou na lista de passos da tarefa; `None`: nada.
    pub steps: Option<StepChange>,
    pub received_at: u64,
    /// O arquivo da conversa, só na conversa principal. Fica no Rust: não vai para o frontend.
    #[serde(skip)]
    pub transcript: Option<String>,
}

/// Motivo de rejeição de uma requisição.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Status {
    BadRequest,
    Forbidden,
    NotFound,
    MethodNotAllowed,
    RequestTimeout,
    LengthRequired,
    PayloadTooLarge,
    UnsupportedMediaType,
    HeaderTooLarge,
}

impl Status {
    /// Resposta HTTP, com um texto em português que diz o que corrigir.
    fn response(self) -> Response {
        let (code, reason, body) = match self {
            Status::BadRequest => (
                400,
                "Bad Request",
                "Requisição inválida. Envie um POST com o JSON do hook do Claude Code.",
            ),
            Status::Forbidden => (
                403,
                "Forbidden",
                "Acesso negado. Envie para 127.0.0.1 com o cabeçalho X-ClaudePet.",
            ),
            Status::NotFound => (
                404,
                "Not Found",
                "Endereço desconhecido. Use POST /event ou GET /health.",
            ),
            Status::MethodNotAllowed => (
                405,
                "Method Not Allowed",
                "Método não permitido. Use POST em /event.",
            ),
            Status::RequestTimeout => (
                408,
                "Request Timeout",
                "A requisição demorou demais. Envie cabeçalhos e corpo juntos, em até 1,5 segundo.",
            ),
            Status::LengthRequired => (
                411,
                "Length Required",
                "Informe o tamanho do corpo em Content-Length (Transfer-Encoding não é aceito).",
            ),
            Status::PayloadTooLarge => (
                413,
                "Payload Too Large",
                "O corpo passa de 2 MB. Envie um evento menor.",
            ),
            Status::UnsupportedMediaType => (
                415,
                "Unsupported Media Type",
                "Use Content-Type: application/json.",
            ),
            Status::HeaderTooLarge => (
                431,
                "Request Header Fields Too Large",
                "Os cabeçalhos passam de 8 KB. Envie menos cabeçalhos.",
            ),
        };
        Response { code, reason, body }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Response {
    code: u16,
    reason: &'static str,
    body: &'static str,
}

impl Response {
    const HEALTHY: Response = Response {
        code: 200,
        reason: "OK",
        body: "ok",
    };
    const NO_CONTENT: Response = Response {
        code: 204,
        reason: "No Content",
        body: "",
    };

    /// Resposta completa, sempre com `Connection: close`. A 204 não leva corpo nem
    /// `Content-Length` (RFC 9110, 8.6); as demais levam os dois.
    fn to_bytes(self) -> Vec<u8> {
        let mut head = format!(
            "HTTP/1.1 {} {}\r\nConnection: close\r\n",
            self.code, self.reason
        );
        if self.code != 204 {
            head.push_str(&format!(
                "Content-Type: text/plain; charset=utf-8\r\nContent-Length: {}\r\n",
                self.body.len()
            ));
        }
        head.push_str("\r\n");
        let mut bytes = head.into_bytes();
        bytes.extend_from_slice(self.body.as_bytes());
        bytes
    }
}

/// Linha de requisição e cabeçalhos já interpretados.
#[derive(Debug, PartialEq, Eq)]
struct RequestHead {
    method: String,
    /// Caminho sem a query string.
    path: String,
    headers: Vec<(String, String)>,
}

impl RequestHead {
    /// Valor do primeiro cabeçalho com esse nome (sem diferenciar maiúsculas).
    fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .find(|(n, _)| n.eq_ignore_ascii_case(name))
            .map(|(_, v)| v.as_str())
    }

    fn header_count(&self, name: &str) -> usize {
        self.headers
            .iter()
            .filter(|(n, _)| n.eq_ignore_ascii_case(name))
            .count()
    }

    fn is_health_check(&self) -> bool {
        self.method.eq_ignore_ascii_case("GET") && self.path == "/health"
    }

    fn expects_continue(&self) -> bool {
        self.header("Expect")
            .is_some_and(|v| v.eq_ignore_ascii_case("100-continue"))
    }
}

#[derive(Debug, PartialEq, Eq)]
enum ParseError {
    InvalidJson,
    MissingEventName,
}

/// Interpreta linha de requisição e cabeçalhos (sem a linha vazia final). Só aceita HTTP/1.x com CRLF.
fn parse_head(bytes: &[u8]) -> Result<RequestHead, Status> {
    let text = std::str::from_utf8(bytes).map_err(|_| Status::BadRequest)?;
    let mut lines = text.split("\r\n");
    let (method, target) = lines
        .next()
        .and_then(parse_request_line)
        .ok_or(Status::BadRequest)?;
    let headers = lines
        .map(parse_header_line)
        .collect::<Option<Vec<_>>>()
        .ok_or(Status::BadRequest)?;
    let path = target.split_once('?').map_or(target, |(path, _)| path);
    Ok(RequestHead {
        method: method.to_owned(),
        path: path.to_owned(),
        headers,
    })
}

fn parse_request_line(line: &str) -> Option<(&str, &str)> {
    let mut parts = line.split(' ');
    match (parts.next(), parts.next(), parts.next(), parts.next()) {
        (Some(method), Some(target), Some(version), None)
            if !method.is_empty() && target.starts_with('/') && version.starts_with("HTTP/1.") =>
        {
            Some((method, target))
        }
        _ => None,
    }
}

fn parse_header_line(line: &str) -> Option<(String, String)> {
    let (name, value) = line.split_once(':')?;
    let valid_name = !name.is_empty() && name.bytes().all(|b| b.is_ascii_graphic());
    valid_name.then(|| (name.to_owned(), value.trim().to_owned()))
}

/// Valida um `POST /event` e devolve o tamanho do corpo, antes de ler qualquer byte dele.
/// A ordem das regras define o status devolvido.
fn validate_request(head: &RequestHead, port: u16) -> Result<usize, Status> {
    if head.path != "/event" {
        return Err(Status::NotFound);
    }
    if !head.method.eq_ignore_ascii_case("POST") {
        return Err(Status::MethodNotAllowed);
    }
    if !is_allowed_host(head.header("Host"), port) || head.header(MARKER_HEADER).is_none() {
        return Err(Status::Forbidden);
    }
    if !is_json_content_type(head.header("Content-Type")) {
        return Err(Status::UnsupportedMediaType);
    }
    body_length(head)
}

/// Aceita só `127.0.0.1:<porta>` ou `localhost:<porta>` (defesa contra DNS rebinding).
fn is_allowed_host(host: Option<&str>, port: u16) -> bool {
    host.is_some_and(|h| h == format!("127.0.0.1:{port}") || h == format!("localhost:{port}"))
}

fn is_json_content_type(content_type: Option<&str>) -> bool {
    content_type.is_some_and(|ct| {
        ct.trim()
            .to_ascii_lowercase()
            .starts_with("application/json")
    })
}

/// Exige um único `Content-Length` decimal de até `MAX_BODY_BYTES` e recusa `Transfer-Encoding`.
fn body_length(head: &RequestHead) -> Result<usize, Status> {
    if head.header("Transfer-Encoding").is_some() {
        return Err(Status::LengthRequired);
    }
    let value = head
        .header("Content-Length")
        .ok_or(Status::LengthRequired)?;
    let single = head.header_count("Content-Length") == 1;
    if !single || value.is_empty() || !value.bytes().all(|b| b.is_ascii_digit()) {
        return Err(Status::BadRequest);
    }
    // Só dígitos: se o parse falhar, é porque o número não cabe em usize.
    let len: usize = value.parse().map_err(|_| Status::PayloadTooLarge)?;
    if len > MAX_BODY_BYTES {
        return Err(Status::PayloadTooLarge);
    }
    Ok(len)
}

/// Converte o JSON do hook em `PetEvent`. Os textos já saem higienizados e truncados.
fn parse_hook_event(body: &[u8], received_at_ms: u64) -> Result<PetEvent, ParseError> {
    let mut payload: HookPayload =
        serde_json::from_slice(body).map_err(|_| ParseError::InvalidJson)?;
    let event = payload
        .hook_event_name
        .0
        .take()
        .ok_or(ParseError::MissingEventName)?;
    let project = payload.project();
    let detail = match event.as_str() {
        "SessionStart" => project.clone(),
        _ => payload.detail(&event),
    };
    let steps = match payload.tool_name.0.as_deref() {
        Some(tool) if event == "PreToolUse" => steps::change(tool, body),
        _ => None,
    };
    let agent_id = payload.agent_id.0;
    Ok(PetEvent {
        transcript: payload.transcript_path.0.filter(|_| agent_id.is_none()),
        session_id: payload.session_id.0.unwrap_or_default(),
        agent_id,
        tool_name: payload.tool_name.0,
        notification_type: payload.notification_type.0,
        trigger: payload.trigger.0,
        detail,
        project,
        steps,
        event,
        received_at: received_at_ms,
    })
}

/// Só os campos do hook que o app usa. Os demais (inclusive `tool_input.content`, que pode ser
/// enorme) são pulados pelo serde sem alocar.
#[derive(Deserialize, Default)]
#[serde(default)]
struct HookPayload {
    hook_event_name: Text<MAX_EVENT>,
    session_id: Text<MAX_SESSION_ID>,
    agent_id: Text<MAX_AGENT_ID>,
    tool_name: Text<MAX_TOOL_NAME>,
    notification_type: Text<MAX_NOTIFICATION_TYPE>,
    trigger: Text<MAX_TRIGGER>,
    cwd: Text<MAX_PATH>,
    transcript_path: Text<MAX_PATH>,
    error: Text<MAX_DETAIL>,
    message: Text<MAX_DETAIL>,
    tool_input: Option<ToolInput>,
}

impl HookPayload {
    /// Texto do balão, conforme o tipo de evento.
    fn detail(&mut self, event: &str) -> Option<String> {
        match event {
            "PostToolUseFailure" | "StopFailure" => self.error.0.take(),
            "Notification" => self.message.0.take(),
            _ => self.tool_input.take()?.into_detail(),
        }
    }

    fn project(&self) -> Option<String> {
        let cwd = self.cwd.0.as_deref()?;
        let folder = starting_folder(cwd, self.transcript_path.0.as_deref());
        project_name(folder).and_then(|name| sanitize(name, MAX_PROJECT))
    }
}

/// Campos de `tool_input` que viram o detalhe do balão.
#[derive(Deserialize, Default)]
#[serde(default)]
struct ToolInput {
    command: Text<MAX_DETAIL>,
    file_path: PathText<MAX_DETAIL>,
    notebook_path: PathText<MAX_DETAIL>,
    pattern: Text<MAX_DETAIL>,
    query: Text<MAX_DETAIL>,
    url: Text<MAX_DETAIL>,
    description: Text<MAX_DETAIL>,
}

impl ToolInput {
    /// O primeiro campo que tem texto, na ordem de preferência.
    fn into_detail(self) -> Option<String> {
        [
            self.command.0,
            self.file_path.0,
            self.notebook_path.0,
            self.pattern.0,
            self.query.0,
            self.url.0,
            self.description.0,
        ]
        .into_iter()
        .flatten()
        .next()
    }
}

/// Texto higienizado e truncado em `MAX` caracteres já na leitura. Valor que não é texto vira `None`.
#[derive(Default)]
struct Text<const MAX: usize>(Option<String>);

impl<'de, const MAX: usize> Deserialize<'de> for Text<MAX> {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let clean = |raw: &str| sanitize(raw, MAX);
        deserializer.deserialize_any(Cleaner(clean)).map(Self)
    }
}

/// Como `Text`, mas guarda só o último trecho do caminho (nome do arquivo ou da pasta).
#[derive(Default)]
struct PathText<const MAX: usize>(Option<String>);

impl<'de, const MAX: usize> Deserialize<'de> for PathText<MAX> {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let clean = |raw: &str| last_segment(raw).and_then(|name| sanitize(name, MAX));
        deserializer.deserialize_any(Cleaner(clean)).map(Self)
    }
}

/// Aplica `clean` a textos e descarta os outros tipos de valor, sem guardá-los.
struct Cleaner(fn(&str) -> Option<String>);

impl<'de> Visitor<'de> for Cleaner {
    type Value = Option<String>;

    fn expecting(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str("qualquer valor JSON")
    }

    fn visit_str<E: de::Error>(self, text: &str) -> Result<Self::Value, E> {
        Ok((self.0)(text))
    }

    fn visit_bool<E: de::Error>(self, _: bool) -> Result<Self::Value, E> {
        Ok(None)
    }

    fn visit_i64<E: de::Error>(self, _: i64) -> Result<Self::Value, E> {
        Ok(None)
    }

    fn visit_u64<E: de::Error>(self, _: u64) -> Result<Self::Value, E> {
        Ok(None)
    }

    fn visit_f64<E: de::Error>(self, _: f64) -> Result<Self::Value, E> {
        Ok(None)
    }

    fn visit_unit<E: de::Error>(self) -> Result<Self::Value, E> {
        Ok(None)
    }

    fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<Self::Value, A::Error> {
        while seq.next_element::<IgnoredAny>()?.is_some() {}
        Ok(None)
    }

    fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Self::Value, A::Error> {
        while map.next_entry::<IgnoredAny, IgnoredAny>()?.is_some() {}
        Ok(None)
    }
}

const SEPARATORS: [char; 2] = ['/', '\\'];

/// Último trecho de um caminho (aceita `/` e `\`), ignorando separadores no fim.
fn last_segment(path: &str) -> Option<&str> {
    path.split(SEPARATORS).rfind(|s| !s.is_empty())
}

/// A pasta em que a conversa começou. O `cwd` muda quando o Claude entra numa subpasta, mas a conversa
/// é gravada em `projects/<pasta inicial>/<sessão>.jsonl`, com "-" no lugar do que não é letra nem número:
/// a parte do `cwd` que dá esse nome é a pasta inicial. Se nenhuma der, vale o `cwd` inteiro.
fn starting_folder<'a>(cwd: &'a str, transcript: Option<&str>) -> &'a str {
    let recorded = transcript.and_then(|path| path.split(SEPARATORS).rev().nth(1));
    let Some(recorded) = recorded.filter(|name| !name.is_empty()) else {
        return cwd;
    };
    let mut recorded = recorded.chars();
    for (index, c) in cwd.char_indices() {
        if recorded.as_str().is_empty() {
            let is_inside = SEPARATORS.contains(&c);
            return if is_inside { &cwd[..index] } else { cwd };
        }
        let encoded = if c.is_ascii_alphanumeric() { c } else { '-' };
        // O Claude Code troca cada unidade UTF-16: um emoji vira "--".
        let matches = (0..c.len_utf16()).all(|_| {
            recorded
                .next()
                .is_some_and(|r| r.eq_ignore_ascii_case(&encoded))
        });
        if !matches {
            return cwd;
        }
    }
    cwd
}

/// Nome do projeto de uma pasta: o último trecho. Numa cópia de trabalho do Claude Code
/// (`<projeto>/.claude/worktrees/<nome>`), o do projeto: o nome da cópia não diz nada ao usuário.
fn project_name(folder: &str) -> Option<&str> {
    let mut before = None;
    let mut last = None;
    for segment in folder.split(SEPARATORS).filter(|s| !s.is_empty()) {
        if segment == "worktrees" && last == Some(".claude") && before.is_some() {
            return before;
        }
        before = last;
        last = Some(segment);
    }
    last
}

/// Remove caracteres de controle e invisíveis, troca quebras por espaço, junta espaços repetidos
/// e trunca por caracteres com "…". Devolve `None` se sobrar texto vazio. Para de ler assim que
/// passa do limite: o resultado nunca guarda mais que `max_chars` caracteres.
pub(crate) fn sanitize(raw: &str, max_chars: usize) -> Option<String> {
    let mut out = String::new();
    let mut count = 0;
    let mut pending_space = false;
    for c in raw.chars().filter_map(visible_or_space) {
        if c == ' ' {
            pending_space = count > 0;
            continue;
        }
        let needed = if pending_space { 2 } else { 1 };
        if count + needed > max_chars {
            if count == max_chars {
                out.pop();
            }
            out.push('…');
            return Some(out);
        }
        if pending_space {
            out.push(' ');
            pending_space = false;
        }
        out.push(c);
        count += needed;
    }
    (count > 0).then_some(out)
}

/// `Some(' ')` para espaços e quebras, `None` para o que deve sumir, o próprio caractere nos demais.
fn visible_or_space(c: char) -> Option<char> {
    match c {
        '\n' | '\r' | '\t' => Some(' '),
        c if c.is_control() || is_invisible_format(c) => None,
        c if c.is_whitespace() => Some(' '),
        c => Some(c),
    }
}

/// Caracteres invisíveis e de direção do texto (categoria Unicode Cf) que poderiam esconder ou
/// embaralhar o que aparece no balão.
fn is_invisible_format(c: char) -> bool {
    matches!(
        c,
        '\u{061C}'
            | '\u{200B}'..='\u{200F}'
            | '\u{202A}'..='\u{202E}'
            | '\u{2060}'..='\u{2064}'
            | '\u{2066}'..='\u{2069}'
            | '\u{FEFF}'
    )
}

/// Porta vizinha para sugerir no log (a anterior, se esta já é a última).
fn suggested_port(port: u16) -> u16 {
    port.checked_add(1)
        .unwrap_or_else(|| port.saturating_sub(1))
}

/// Sobe o servidor numa thread. O motivo de uma falha vai para o log.
pub fn start(app: AppHandle, port: u16) -> ServerStatus {
    let listener = match TcpListener::bind((Ipv4Addr::LOCALHOST, port)) {
        Ok(listener) => listener,
        Err(err) => {
            log_error!(
                "server",
                "não consegui escutar na porta {port}: {err}. Se outro programa a usa, rode \
                 ClaudePet.exe --install-hooks --port {} e reabra o app.",
                suggested_port(port)
            );
            return ServerStatus { ok: false, port };
        }
    };
    let spawned = thread::Builder::new()
        .name("claudepet-server".into())
        .spawn(move || serve(&listener, port, |event| deliver(&app, &event)));
    match spawned {
        Ok(_) => {
            log_info!("server", "escutando em 127.0.0.1:{port}");
            ServerStatus { ok: true, port }
        }
        Err(err) => {
            log_error!("server", "falha ao criar a thread do servidor: {err}");
            ServerStatus { ok: false, port }
        }
    }
}

/// Guarda onde a conversa é gravada (para contar os tokens) e passa o evento ao frontend.
fn deliver(app: &AppHandle, event: &PetEvent) {
    if let Some(path) = &event.transcript {
        app.state::<Transcripts>().remember(&event.session_id, path);
    }
    if let Err(err) = app.emit("claude-event", event) {
        log_error!("server", "falha ao emitir claude-event: {err}");
    }
}

/// Atende as conexões em sequência. Sem conexão, a thread fica bloqueada no `accept`.
fn serve(listener: &TcpListener, port: u16, on_event: impl Fn(PetEvent)) {
    for connection in listener.incoming() {
        match connection {
            Ok(stream) => handle_connection(&stream, port, &on_event),
            Err(err) => log_error!("server", "falha ao aceitar conexão: {err}"),
        }
    }
}

fn handle_connection(stream: &TcpStream, port: u16, on_event: &impl Fn(PetEvent)) {
    if let Err(err) = stream.set_write_timeout(Some(WRITE_TIMEOUT)) {
        log_error!("server", "falha ao configurar a conexão: {err}");
        return;
    }
    let mut reader = DeadlineReader::new(stream, REQUEST_DEADLINE);
    let mut writer = stream;
    let response = answer(&mut reader, &mut writer, port, on_event).unwrap_or_else(|status| {
        let response = status.response();
        log_error!(
            "server",
            "requisição recusada: {} {}",
            response.code,
            response.reason
        );
        response
    });
    if let Err(err) = writer.write_all(&response.to_bytes()) {
        log_error!("server", "falha ao responder: {err}");
    }
    close_gracefully(stream);
}

/// Lê uma requisição e decide a resposta. Só o corpo de um `POST /event` válido é lido.
fn answer(
    reader: &mut DeadlineReader,
    writer: &mut impl Write,
    port: u16,
    on_event: &impl Fn(PetEvent),
) -> Result<Response, Status> {
    reader.limit_phase_to(HEAD_DEADLINE);
    let (head_bytes, body_start) = read_head(reader)?;
    reader.end_phase();
    let head = parse_head(&head_bytes)?;
    if head.is_health_check() {
        return Ok(Response::HEALTHY);
    }
    let body_len = validate_request(&head, port)?;
    if head.expects_continue() {
        writer.write_all(CONTINUE).map_err(|err| {
            log_error!("server", "falha ao enviar 100 Continue: {err}");
            Status::BadRequest
        })?;
    }
    let body = read_body(reader, body_start, body_len)?;
    let event = parse_hook_event(&body, now_ms()).map_err(|err| {
        log_error!("server", "evento inválido: {err:?}");
        Status::BadRequest
    })?;
    on_event(event);
    Ok(Response::NO_CONTENT)
}

/// Lê até a linha vazia que fecha os cabeçalhos, sem passar de `MAX_HEAD_BYTES`. Devolve os
/// cabeçalhos (sem a linha vazia) e o começo do corpo que tenha vindo na mesma leitura.
fn read_head(reader: &mut impl Read) -> Result<(Vec<u8>, Vec<u8>), Status> {
    let mut head = Vec::with_capacity(1024);
    let mut chunk = [0u8; 1024];
    loop {
        if let Some(end) = find_head_end(&head) {
            let body_start = head.split_off(end + HEAD_END.len());
            head.truncate(end);
            return Ok((head, body_start));
        }
        let room = MAX_HEAD_BYTES - head.len();
        if room == 0 {
            return Err(Status::HeaderTooLarge);
        }
        let wanted = room.min(chunk.len());
        let read = reader.read(&mut chunk[..wanted]).map_err(read_failure)?;
        if read == 0 {
            return Err(Status::BadRequest);
        }
        head.extend_from_slice(&chunk[..read]);
    }
}

fn find_head_end(bytes: &[u8]) -> Option<usize> {
    bytes
        .windows(HEAD_END.len())
        .position(|window| window == HEAD_END)
}

/// Completa o corpo até `len` bytes (já validado contra `MAX_BODY_BYTES`).
fn read_body(reader: &mut impl Read, mut body: Vec<u8>, len: usize) -> Result<Vec<u8>, Status> {
    body.truncate(len);
    body.reserve_exact(len - body.len());
    let missing = (len - body.len()) as u64;
    reader
        .by_ref()
        .take(missing)
        .read_to_end(&mut body)
        .map_err(read_failure)?;
    if body.len() < len {
        return Err(Status::BadRequest);
    }
    Ok(body)
}

fn read_failure(err: io::Error) -> Status {
    match err.kind() {
        io::ErrorKind::TimedOut | io::ErrorKind::WouldBlock => Status::RequestTimeout,
        _ => {
            log_error!("server", "falha ao ler a requisição: {err}");
            Status::BadRequest
        }
    }
}

/// Fecha o envio e descarta o que o cliente ainda mandar, com limite de tempo e de bytes.
/// Fechar o socket com dados não lidos faria o Windows mandar RST, e o cliente perderia a resposta.
fn close_gracefully(stream: &TcpStream) {
    if let Err(err) = stream.shutdown(Shutdown::Write) {
        log_error!("server", "falha ao encerrar a conexão: {err}");
        return;
    }
    let mut leftover = DeadlineReader::new(stream, LINGER_DEADLINE).take(MAX_LINGER_BYTES);
    // Erro aqui (prazo esgotado, conexão já fechada) só quer dizer que não há mais o que descartar.
    let _discarded = io::copy(&mut leftover, &mut io::sink());
}

/// Leitor com prazo total: cada leitura espera só o que falta até o prazo, então um cliente que
/// manda um byte de cada vez não segura a thread do servidor por mais que isso. Uma etapa pode ter
/// um prazo menor (`limit_phase_to`), sempre dentro do total.
struct DeadlineReader<'a> {
    stream: &'a TcpStream,
    /// Fim do prazo total.
    total: Instant,
    /// Fim do prazo da etapa atual (igual ao total fora de uma etapa).
    deadline: Instant,
}

impl<'a> DeadlineReader<'a> {
    fn new(stream: &'a TcpStream, budget: Duration) -> Self {
        let total = Instant::now() + budget;
        Self {
            stream,
            total,
            deadline: total,
        }
    }

    fn limit_phase_to(&mut self, budget: Duration) {
        self.deadline = (Instant::now() + budget).min(self.total);
    }

    fn end_phase(&mut self) {
        self.deadline = self.total;
    }
}

impl Read for DeadlineReader<'_> {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        let remaining = self.deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            return Err(io::ErrorKind::TimedOut.into());
        }
        self.stream.set_read_timeout(Some(remaining))?;
        let mut stream = self.stream;
        stream.read(buf)
    }
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;

    const PORT: u16 = 47823;

    // ---- validação pura ----

    fn valid_headers() -> Vec<(String, String)> {
        [
            ("Host", "127.0.0.1:47823"),
            ("Content-Type", "application/json"),
            ("X-ClaudePet", "1"),
            ("Content-Length", "10"),
        ]
        .iter()
        .map(|(n, v)| (n.to_string(), v.to_string()))
        .collect()
    }

    fn head(method: &str, path: &str, headers: Vec<(String, String)>) -> RequestHead {
        RequestHead {
            method: method.into(),
            path: path.into(),
            headers,
        }
    }

    /// Requisição válida com um cabeçalho trocado (`Some`) ou removido (`None`).
    fn check_with(name: &str, value: Option<&str>) -> Result<usize, Status> {
        let mut headers: Vec<_> = valid_headers()
            .into_iter()
            .filter(|(n, _)| !n.eq_ignore_ascii_case(name))
            .collect();
        if let Some(value) = value {
            headers.push((name.into(), value.into()));
        }
        validate_request(&head("POST", "/event", headers), PORT)
    }

    #[test]
    fn accepts_valid_request_and_returns_body_length() {
        assert_eq!(check_with("X-Nada", None), Ok(10));
        assert_eq!(check_with("Host", Some("localhost:47823")), Ok(10));
        assert_eq!(
            check_with("Content-Type", Some("Application/JSON; charset=utf-8")),
            Ok(10)
        );
    }

    #[test]
    fn unknown_path_is_404_and_other_methods_405() {
        let r = validate_request(&head("POST", "/outro", valid_headers()), PORT);
        assert_eq!(r, Err(Status::NotFound));
        for method in ["GET", "PUT", "DELETE", "OPTIONS"] {
            let r = validate_request(&head(method, "/event", valid_headers()), PORT);
            assert_eq!(r, Err(Status::MethodNotAllowed), "{method}");
        }
    }

    #[test]
    fn wrong_or_missing_host_or_marker_is_403() {
        for host in [
            None,
            Some("evil.com:47823"),
            Some("127.0.0.1"),
            Some("127.0.0.1:1234"),
            Some("localhost"),
            Some("127.0.0.1:47823.evil.com"),
        ] {
            assert_eq!(check_with("Host", host), Err(Status::Forbidden), "{host:?}");
        }
        assert_eq!(check_with("X-ClaudePet", None), Err(Status::Forbidden));
    }

    #[test]
    fn wrong_content_type_is_415() {
        for ct in [
            None,
            Some("text/plain"),
            Some("application/x-www-form-urlencoded"),
        ] {
            assert_eq!(
                check_with("Content-Type", ct),
                Err(Status::UnsupportedMediaType),
                "{ct:?}"
            );
        }
    }

    #[test]
    fn body_framing_rules() {
        assert_eq!(
            check_with("Content-Length", None),
            Err(Status::LengthRequired)
        );
        assert_eq!(
            check_with("Transfer-Encoding", Some("chunked")),
            Err(Status::LengthRequired)
        );
        for bad in ["", "-1", "+5", "1e3", "10 "] {
            let mut headers = valid_headers();
            headers.retain(|(n, _)| n != "Content-Length");
            headers.push(("Content-Length".into(), bad.into()));
            let r = validate_request(&head("POST", "/event", headers), PORT);
            assert_eq!(r, Err(Status::BadRequest), "{bad:?}");
        }
        let mut duplicated = valid_headers();
        duplicated.push(("content-length".into(), "10".into()));
        let r = validate_request(&head("POST", "/event", duplicated), PORT);
        assert_eq!(r, Err(Status::BadRequest));
        assert_eq!(
            check_with("Content-Length", Some("2097152")),
            Ok(MAX_BODY_BYTES)
        );
        for huge in ["2097153", "1099511627776", "99999999999999999999999999"] {
            assert_eq!(
                check_with("Content-Length", Some(huge)),
                Err(Status::PayloadTooLarge),
                "{huge}"
            );
        }
    }

    // ---- parse puro dos cabeçalhos ----

    #[test]
    fn parse_head_reads_request_line_and_headers() {
        let h =
            parse_head(b"POST /event?x=1 HTTP/1.1\r\nHost: 127.0.0.1:1\r\nexpect:  100-continue ")
                .unwrap();
        assert_eq!(h.method, "POST");
        assert_eq!(h.path, "/event");
        assert_eq!(h.header("HOST"), Some("127.0.0.1:1"));
        assert!(h.expects_continue());
        assert!(!h.is_health_check());
        assert!(parse_head(b"GET /health HTTP/1.0")
            .unwrap()
            .is_health_check());
    }

    #[test]
    fn parse_head_rejects_malformed_input() {
        for raw in [
            &b""[..],
            b"GET",
            b"GET /health",
            b"GET /health HTTP/2",
            b"GET  /health HTTP/1.1",
            b"GET health HTTP/1.1",
            b"GET /health HTTP/1.1 extra",
            b"GET /health HTTP/1.1\r\nsem-dois-pontos",
            b"GET /health HTTP/1.1\r\nNome com espaco: x",
            b"GET /health HTTP/1.1\r\n: vazio",
            b"GET /\xff HTTP/1.1",
        ] {
            assert_eq!(parse_head(raw), Err(Status::BadRequest), "{raw:?}");
        }
    }

    #[test]
    fn responses_carry_connection_close_and_length() {
        let text = String::from_utf8(Status::PayloadTooLarge.response().to_bytes()).unwrap();
        assert!(text.starts_with("HTTP/1.1 413 Payload Too Large\r\n"));
        assert!(text.contains("Connection: close\r\n"));
        let body = "O corpo passa de 2 MB. Envie um evento menor.";
        assert!(text.contains(&format!("Content-Length: {}\r\n", body.len())));
        assert!(text.ends_with(&format!("\r\n\r\n{body}")));
        assert_eq!(
            Response::NO_CONTENT.to_bytes(),
            b"HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n"
        );
        assert_eq!(Status::HeaderTooLarge.response().code, 431);
        assert_eq!(Status::LengthRequired.response().code, 411);
        assert_eq!(Status::RequestTimeout.response().code, 408);
    }

    // ---- parse puro do evento ----

    fn parse(json: &str) -> Result<PetEvent, ParseError> {
        parse_hook_event(json.as_bytes(), 42)
    }

    #[test]
    fn invalid_json_or_missing_event_name_is_error() {
        assert_eq!(parse("{nope"), Err(ParseError::InvalidJson));
        assert_eq!(parse("{}"), Err(ParseError::MissingEventName));
        assert_eq!(
            parse(r#"{"hook_event_name": 5}"#),
            Err(ParseError::MissingEventName)
        );
        assert_eq!(
            parse(r#"{"hook_event_name": "  "}"#),
            Err(ParseError::MissingEventName)
        );
    }

    #[test]
    fn basic_fields_and_serialization() {
        let e = parse(
            r#"{"hook_event_name":"PreToolUse","session_id":"abc","tool_name":"Bash","tool_input":{"command":"npm test"}}"#,
        )
        .unwrap();
        assert_eq!(e.session_id, "abc");
        assert_eq!(e.agent_id, None);
        assert_eq!(e.event, "PreToolUse");
        assert_eq!(e.tool_name.as_deref(), Some("Bash"));
        assert_eq!(e.detail.as_deref(), Some("npm test"));
        assert_eq!(e.notification_type, None);
        assert_eq!(e.received_at, 42);
        let v = serde_json::to_value(&e).unwrap();
        assert_eq!(v["sessionId"], "abc");
        assert_eq!(v["toolName"], "Bash");
        assert_eq!(v["receivedAt"], 42);
        assert!(v["notificationType"].is_null());
        assert!(v["agentId"].is_null());
    }

    #[test]
    fn agent_id_goes_to_the_frontend() {
        let e = parse(
            r#"{"hook_event_name":"SubagentStart","session_id":"abc","agent_id":"a1\nb","agent_type":"Explore"}"#,
        )
        .unwrap();
        // Sem quebra de linha: o frontend a usa para separar a sessão do agente.
        assert_eq!(e.agent_id.as_deref(), Some("a1 b"));
        assert_eq!(serde_json::to_value(&e).unwrap()["agentId"], "a1 b");
        let e = parse(r#"{"hook_event_name":"SubagentStart","agent_id":7}"#).unwrap();
        assert_eq!(e.agent_id, None);
    }

    #[test]
    fn a_step_list_goes_to_the_frontend_before_the_tool_runs() {
        let body = |event: &str| {
            format!(
                r#"{{"hook_event_name":"{event}","tool_name":"mcp__ccd_turn__update_plan","tool_input":{{"advance":true}}}}"#
            )
        };
        let e = parse(&body("PreToolUse")).unwrap();
        assert_eq!(e.steps, Some(StepChange::Advance));
        assert_eq!(
            serde_json::to_value(&e).unwrap()["steps"]["kind"],
            "advance"
        );
        // O fim da mesma ferramenta não pode avançar outra vez.
        assert_eq!(parse(&body("PostToolUse")).unwrap().steps, None);
        // Um formato desconhecido não derruba o evento.
        let odd = body("PreToolUse").replace("true", "[]");
        assert_eq!(parse(&odd).unwrap().steps, None);
    }

    #[test]
    fn missing_session_id_becomes_empty() {
        let e = parse(r#"{"hook_event_name":"Stop"}"#).unwrap();
        assert_eq!(e.session_id, "");
        assert_eq!(e.detail, None);
        assert_eq!(e.tool_name, None);
    }

    #[test]
    fn session_start_detail_is_last_folder() {
        let e = parse(
            r#"{"hook_event_name":"SessionStart","cwd":"C:\\Users\\leand\\projetos\\meu-app\\"}"#,
        )
        .unwrap();
        assert_eq!(e.detail.as_deref(), Some("meu-app"));
        assert_eq!(e.project.as_deref(), Some("meu-app"));
        let e = parse(r#"{"hook_event_name":"SessionStart","cwd":"/home/x/app"}"#).unwrap();
        assert_eq!(e.detail.as_deref(), Some("app"));
    }

    #[test]
    fn every_event_carries_the_project_folder() {
        let e = parse(
            r#"{"hook_event_name":"PermissionRequest","cwd":"C:\\dev\\meu\u0007-app\\","tool_input":{"command":"ls"}}"#,
        )
        .unwrap();
        assert_eq!(e.project.as_deref(), Some("meu-app"));
        assert_eq!(e.detail.as_deref(), Some("ls"));
        let v = serde_json::to_value(&e).unwrap();
        assert_eq!(v["project"], "meu-app");

        let e = parse(r#"{"hook_event_name":"Stop","cwd":5}"#).unwrap();
        assert_eq!(e.project, None);
        let e = parse(r#"{"hook_event_name":"Stop","cwd":"\\\\"}"#).unwrap();
        assert_eq!(e.project, None);
        let long = format!(
            r#"{{"hook_event_name":"Stop","cwd":"C:\\{}"}}"#,
            "p".repeat(500)
        );
        let e = parse(&long).unwrap();
        assert_eq!(
            e.project.as_ref().map(|p| p.chars().count()),
            Some(MAX_PROJECT)
        );
    }

    #[test]
    fn o_arquivo_da_conversa_fica_no_rust_e_so_vem_da_conversa_principal() {
        let body =
            r#"{"hook_event_name":"Stop","session_id":"s1","transcript_path":"C:\\x\\s1.jsonl"}"#;
        let event = parse_hook_event(body.as_bytes(), 0).unwrap();
        assert_eq!(event.transcript.as_deref(), Some(r"C:\x\s1.jsonl"));
        let sent = serde_json::to_string(&event).unwrap();
        assert!(
            !sent.contains("jsonl") && !sent.contains("transcript"),
            "{sent}"
        );

        let helper = body.replace("\"session_id\"", "\"agent_id\":\"a1\",\"session_id\"");
        assert_eq!(
            parse_hook_event(helper.as_bytes(), 0).unwrap().transcript,
            None
        );
    }

    fn project_of(cwd: &str, transcript: Option<&str>) -> Option<String> {
        let mut body = serde_json::json!({ "hook_event_name": "Stop", "cwd": cwd });
        if let Some(path) = transcript {
            body["transcript_path"] = path.into();
        }
        parse(&body.to_string()).unwrap().project
    }

    #[test]
    fn project_is_the_folder_where_the_conversation_started() {
        let transcript = Some(r"C:\Users\ana\.claude\projects\C--dev-meu-app\0a1b.jsonl");
        for cwd in [
            r"C:\dev\meu-app",
            r"C:\dev\meu-app\",
            r"c:\dev\meu-app\src-tauri\src",
            "C:/dev/meu-app/docs",
        ] {
            assert_eq!(
                project_of(cwd, transcript).as_deref(),
                Some("meu-app"),
                "{cwd}"
            );
        }
        // Outra pasta, um vizinho com nome parecido e gravações sem uma pasta reconhecível: vale o cwd.
        for (cwd, transcript, expected) in [
            (r"C:\dev\outro\src", transcript, "src"),
            (r"C:\dev\meu-app2", transcript, "meu-app2"),
            (r"C:\dev\meu-app\src", None, "src"),
            (r"C:\dev\meu-app\src", Some(""), "src"),
            (r"C:\dev\meu-app\src", Some("0a1b.jsonl"), "src"),
            (r"C:\dev\meu-app\src", Some(r"\\0a1b.jsonl"), "src"),
        ] {
            assert_eq!(
                project_of(cwd, transcript).as_deref(),
                Some(expected),
                "{cwd} {transcript:?}"
            );
        }
        // Acento e espaço também viram "-" no nome da gravação.
        let accented = Some("/home/ana/.claude/projects/-home-ana-Loja-do-Jo-o/0a1b.jsonl");
        assert_eq!(
            project_of("/home/ana/Loja do João/api", accented).as_deref(),
            Some("Loja do João")
        );
        let emoji = Some("/home/ana/.claude/projects/-home-ana---loja/0a1b.jsonl");
        assert_eq!(
            project_of("/home/ana/🐙loja/api", emoji).as_deref(),
            Some("🐙loja")
        );
    }

    #[test]
    fn a_working_copy_shows_the_project_name() {
        for (cwd, expected) in [
            (
                r"C:\dev\meu-app\.claude\worktrees\calm-river-12ab",
                "meu-app",
            ),
            ("/home/ana/api/.claude/worktrees/x/src", "api"),
            ("/.claude/worktrees/x", "x"),
            (r"C:\dev\worktrees\x", "x"),
        ] {
            assert_eq!(project_of(cwd, None).as_deref(), Some(expected), "{cwd}");
        }
    }

    #[test]
    fn session_start_greets_the_project_and_not_the_subfolder() {
        let e = parse(
            r#"{"hook_event_name":"SessionStart","cwd":"C:\\dev\\meu-app\\src","transcript_path":"C:\\x\\C--dev-meu-app\\1.jsonl"}"#,
        )
        .unwrap();
        assert_eq!(e.detail.as_deref(), Some("meu-app"));
    }

    #[test]
    fn failure_events_use_error() {
        for name in ["PostToolUseFailure", "StopFailure"] {
            let json = format!(
                r#"{{"hook_event_name":"{name}","error":"deu ruim","tool_input":{{"command":"ls"}}}}"#
            );
            assert_eq!(
                parse(&json).unwrap().detail.as_deref(),
                Some("deu ruim"),
                "{name}"
            );
        }
        let e = parse(r#"{"hook_event_name":"StopFailure"}"#).unwrap();
        assert_eq!(e.detail, None);
    }

    #[test]
    fn notification_uses_message_and_type() {
        let e = parse(
            r#"{"hook_event_name":"Notification","message":"Preciso de permissão","notification_type":"permission_prompt"}"#,
        )
        .unwrap();
        assert_eq!(e.detail.as_deref(), Some("Preciso de permissão"));
        assert_eq!(e.notification_type.as_deref(), Some("permission_prompt"));
    }

    #[test]
    fn tool_input_priority_and_file_names() {
        let detail = |input: &str| {
            parse(&format!(
                r#"{{"hook_event_name":"PreToolUse","tool_input":{input}}}"#
            ))
            .unwrap()
            .detail
        };
        assert_eq!(
            detail(r#"{"url":"http://a","command":"ls"}"#).as_deref(),
            Some("ls")
        );
        assert_eq!(
            detail(r#"{"file_path":"C:\\a\\b\\arquivo.rs","pattern":"x"}"#).as_deref(),
            Some("arquivo.rs")
        );
        assert_eq!(
            detail(r#"{"notebook_path":"/a/nb.ipynb"}"#).as_deref(),
            Some("nb.ipynb")
        );
        assert_eq!(detail(r#"{"pattern":"foo.*"}"#).as_deref(), Some("foo.*"));
        assert_eq!(
            detail(r#"{"query":"rust tauri"}"#).as_deref(),
            Some("rust tauri")
        );
        assert_eq!(
            detail(r#"{"description":"faz x"}"#).as_deref(),
            Some("faz x")
        );
        assert_eq!(detail(r#"{"url":"http://a"}"#).as_deref(), Some("http://a"));
        assert_eq!(detail(r#"{}"#), None);
    }

    #[test]
    fn sanitize_removes_controls_and_collapses_whitespace() {
        let e = parse("{\"hook_event_name\":\"Notification\",\"message\":\"a\\u0000b\\n\\n  c\\r\\td\\u001b\"}")
            .unwrap();
        assert_eq!(e.detail.as_deref(), Some("ab c d"));
    }

    #[test]
    fn sanitize_removes_invisible_and_direction_characters() {
        let raw = "\u{FEFF}r\u{200B}m\u{200F} \u{202E}-rf\u{202A}\u{2066}x\u{2069}\u{061C}\u{2060}";
        assert_eq!(sanitize(raw, MAX_DETAIL).as_deref(), Some("rm -rfx"));
        assert_eq!(sanitize("\u{200B}\u{FEFF}", MAX_DETAIL), None);
        assert_eq!(sanitize("ação 🙂", MAX_DETAIL).as_deref(), Some("ação 🙂"));
    }

    #[test]
    fn sanitize_truncates_by_characters_not_bytes() {
        let long = "é".repeat(200);
        let out = sanitize(&long, MAX_DETAIL).unwrap();
        assert_eq!(out.chars().count(), MAX_DETAIL);
        assert!(out.ends_with('…'));
        assert_eq!(sanitize("curto", 10).as_deref(), Some("curto"));
        assert_eq!(sanitize("1234567890", 10).as_deref(), Some("1234567890"));
    }

    #[test]
    fn every_field_respects_its_limit() {
        let big = "x".repeat(500);
        let json = format!(
            r#"{{"hook_event_name":"{big}","session_id":"{big}","agent_id":"{big}","tool_name":"{big}","notification_type":"{big}","tool_input":{{"command":"{big}"}}}}"#
        );
        let e = parse(&json).unwrap();
        assert_eq!(e.event.chars().count(), MAX_EVENT);
        assert_eq!(e.session_id.chars().count(), MAX_SESSION_ID);
        assert_eq!(e.agent_id.unwrap().chars().count(), MAX_AGENT_ID);
        assert_eq!(e.tool_name.unwrap().chars().count(), MAX_TOOL_NAME);
        assert_eq!(
            e.notification_type.unwrap().chars().count(),
            MAX_NOTIFICATION_TYPE
        );
        assert_eq!(e.detail.unwrap().chars().count(), MAX_DETAIL);
    }

    #[test]
    fn suggested_port_is_a_valid_neighbor() {
        assert_eq!(suggested_port(47823), 47824);
        assert_eq!(suggested_port(u16::MAX), u16::MAX - 1);
    }

    #[test]
    fn compaction_trigger_goes_to_the_frontend() {
        let e = parse(r#"{"hook_event_name":"PreCompact","trigger":"manual"}"#).unwrap();
        assert_eq!(e.trigger.as_deref(), Some("manual"));
        assert_eq!(
            parse(r#"{"hook_event_name":"Stop"}"#).unwrap().trigger,
            None
        );
    }

    #[test]
    fn suggested_port_is_the_next_or_the_previous_at_the_end() {
        assert_eq!(suggested_port(47823), 47824);
        assert_eq!(suggested_port(1024), 1025);
        assert_eq!(suggested_port(u16::MAX), 65534);
    }

    #[test]
    fn unknown_fields_and_wrong_types_are_ignored() {
        let e = parse(
            r#"{"hook_event_name":"PreToolUse","session_id":7,"tool_name":["x",{"a":1}],
                "notification_type":null,"extra":{"a":[1,2,{"b":true}]},"cwd":1.5,
                "tool_input":{"command":false,"file_path":{"x":1},"content":"conteúdo ignorado",
                "description":"faz x","novo":[1,2,3]}}"#,
        )
        .unwrap();
        assert_eq!(e.session_id, "");
        assert_eq!(e.tool_name, None);
        assert_eq!(e.notification_type, None);
        assert_eq!(e.detail.as_deref(), Some("faz x"));
        assert!(parse(r#"{"hook_event_name":"Stop","tool_input":null}"#).is_ok());
    }

    #[test]
    fn huge_ignored_field_does_not_affect_the_event() {
        let content = "x".repeat(1_000_000);
        let json = format!(
            r#"{{"hook_event_name":"PreToolUse","tool_name":"Write","tool_input":{{"content":"{content}","file_path":"C:\\a\\b.rs"}}}}"#
        );
        let e = parse(&json).unwrap();
        assert_eq!(e.detail.as_deref(), Some("b.rs"));
    }

    #[test]
    fn blank_preferred_field_falls_through_to_the_next() {
        let e = parse(
            r#"{"hook_event_name":"PreToolUse","tool_input":{"command":"  \n ","pattern":"foo"}}"#,
        )
        .unwrap();
        assert_eq!(e.detail.as_deref(), Some("foo"));
    }

    #[test]
    fn sanitize_stops_at_the_limit_even_for_giant_input() {
        let giant = format!("{}fim", "ab ".repeat(2_000_000));
        let out = sanitize(&giant, 10).unwrap();
        assert_eq!(out, "ab ab ab …");
        assert_eq!(sanitize("ab cd ef", 7).as_deref(), Some("ab cd …"));
        assert_eq!(sanitize("ab cd ef", 8).as_deref(), Some("ab cd ef"));
        assert_eq!(sanitize("  \n ", 8), None);
    }

    // ---- servidor com socket real ----

    const STOP_EVENT: &str = r#"{"hook_event_name":"Stop","session_id":"s1"}"#;

    /// Sobe o servidor numa porta livre e devolve a porta e os eventos emitidos.
    fn spawn_server() -> (u16, mpsc::Receiver<PetEvent>) {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let (sender, events) = mpsc::channel();
        thread::spawn(move || {
            serve(&listener, port, move |event| {
                sender.send(event).unwrap();
            })
        });
        (port, events)
    }

    fn connect(port: u16) -> TcpStream {
        let stream = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(15)))
            .unwrap();
        stream
    }

    fn read_all(stream: &mut TcpStream) -> String {
        let mut response = Vec::new();
        stream.read_to_end(&mut response).unwrap();
        String::from_utf8_lossy(&response).into_owned()
    }

    /// Manda `raw` e lê a resposta até o servidor fechar a conexão.
    fn exchange(port: u16, raw: &[u8]) -> String {
        let mut stream = connect(port);
        stream.write_all(raw).unwrap();
        read_all(&mut stream)
    }

    fn event_head(port: u16, content_length: &str, extra: &str) -> String {
        format!(
            "POST /event HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Type: application/json\r\n\
             X-ClaudePet: 1\r\nContent-Length: {content_length}\r\n{extra}\r\n"
        )
    }

    fn assert_still_healthy(port: u16) {
        let response = exchange(
            port,
            format!("GET /health HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n\r\n").as_bytes(),
        );
        assert!(response.starts_with("HTTP/1.1 200 OK\r\n"), "{response}");
        assert!(response.ends_with("\r\n\r\nok"), "{response}");
    }

    #[test]
    fn socket_happy_path_emits_event_and_answers_204() {
        let (port, events) = spawn_server();
        let request = event_head(port, &STOP_EVENT.len().to_string(), "") + STOP_EVENT;
        let response = exchange(port, request.as_bytes());
        assert_eq!(
            response,
            "HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n"
        );
        let event = events.recv_timeout(Duration::from_secs(5)).unwrap();
        assert_eq!(event.event, "Stop");
        assert_eq!(event.session_id, "s1");
        assert_still_healthy(port);
    }

    #[test]
    fn socket_rejection_reaches_client_even_with_unread_body() {
        let (port, events) = spawn_server();
        let request = format!(
            "POST /event HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Type: application/json\r\n\
             Content-Length: {}\r\n\r\n{STOP_EVENT}",
            STOP_EVENT.len()
        );
        let response = exchange(port, request.as_bytes());
        assert!(
            response.starts_with("HTTP/1.1 403 Forbidden\r\n"),
            "{response}"
        );
        assert!(events.try_recv().is_err());
    }

    #[test]
    fn socket_giant_content_length_is_refused_before_reading() {
        let (port, events) = spawn_server();
        let start = Instant::now();
        let response = exchange(port, event_head(port, "1099511627776", "").as_bytes());
        assert!(response.starts_with("HTTP/1.1 413 "), "{response}");
        assert!(start.elapsed() < Duration::from_secs(2));
        assert!(events.try_recv().is_err());
        assert_still_healthy(port);
    }

    #[test]
    fn socket_body_that_never_arrives_times_out() {
        let (port, events) = spawn_server();
        let start = Instant::now();
        // O cliente fica com a conexão aberta e não manda o corpo prometido.
        let response = exchange(port, event_head(port, "5000", "").as_bytes());
        assert!(response.starts_with("HTTP/1.1 408 "), "{response}");
        assert!(start.elapsed() < REQUEST_DEADLINE + Duration::from_millis(500));
        assert!(events.try_recv().is_err());
        assert_still_healthy(port);
    }

    /// Manda `bytes` um a um, com `pause` entre eles, até o servidor fechar a conexão.
    fn trickle(stream: &TcpStream, bytes: Vec<u8>, pause: Duration) {
        let mut writer = stream.try_clone().unwrap();
        thread::spawn(move || {
            for byte in bytes {
                if writer.write_all(&[byte]).is_err() {
                    break;
                }
                thread::sleep(pause);
            }
        });
    }

    #[test]
    fn socket_headers_that_never_finish_are_cut_at_the_head_deadline() {
        let (port, events) = spawn_server();
        // O prazo do servidor começa ao aceitar a conexão: o relógio do teste começa antes dela,
        // senão o servidor pode cortar "antes" do prazo medido aqui.
        let start = Instant::now();
        let mut stream = connect(port);
        // Um byte a cada 200 ms: nenhuma leitura estoura, mas os cabeçalhos nunca terminam.
        trickle(
            &stream,
            b"POST /event HTTP/1.1\r\nHost: x\r\n".to_vec(),
            Duration::from_millis(200),
        );
        let response = read_all(&mut stream);
        let elapsed = start.elapsed();
        assert!(response.starts_with("HTTP/1.1 408 "), "{response}");
        assert!(elapsed >= HEAD_DEADLINE, "{elapsed:?}");
        assert!(
            elapsed < HEAD_DEADLINE + Duration::from_millis(400),
            "{elapsed:?}"
        );
        assert!(events.try_recv().is_err());
        assert_still_healthy(port);
    }

    #[test]
    fn socket_silent_client_does_not_block_the_next_hook_for_long() {
        let (port, _events) = spawn_server();
        let _silent = connect(port);
        let start = Instant::now();
        // O servidor atende uma conexão por vez: a segunda espera o prazo da primeira.
        assert_still_healthy(port);
        assert!(start.elapsed() < HEAD_DEADLINE + Duration::from_millis(500));
    }

    #[test]
    fn socket_slow_body_is_cut_at_the_total_deadline() {
        let (port, events) = spawn_server();
        let mut stream = connect(port);
        // Cabeçalhos no prazo; o corpo vem um byte a cada 100 ms e nunca completa.
        let head = event_head(port, "5000", "");
        stream.write_all(head.as_bytes()).unwrap();
        trickle(&stream, vec![b' '; 100], Duration::from_millis(100));
        let start = Instant::now();
        let response = read_all(&mut stream);
        let elapsed = start.elapsed();
        assert!(response.starts_with("HTTP/1.1 408 "), "{response}");
        assert!(
            elapsed >= REQUEST_DEADLINE - Duration::from_millis(200),
            "{elapsed:?}"
        );
        assert!(
            elapsed < REQUEST_DEADLINE + Duration::from_millis(400),
            "{elapsed:?}"
        );
        assert!(events.try_recv().is_err());
    }

    #[test]
    fn socket_huge_header_is_431() {
        let (port, _events) = spawn_server();
        let filler = "a".repeat(MAX_HEAD_BYTES);
        let request = event_head(port, "2", &format!("X-Enchimento: {filler}\r\n")) + "{}";
        let response = exchange(port, request.as_bytes());
        assert!(response.starts_with("HTTP/1.1 431 "), "{response}");
        assert_still_healthy(port);
    }

    #[test]
    fn socket_transfer_encoding_is_411() {
        let (port, _events) = spawn_server();
        let request = format!(
            "POST /event HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Type: application/json\r\n\
             X-ClaudePet: 1\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n"
        );
        let response = exchange(port, request.as_bytes());
        assert!(response.starts_with("HTTP/1.1 411 "), "{response}");
    }

    #[test]
    fn socket_expect_100_continue_waits_for_validation() {
        let (port, events) = spawn_server();
        let mut stream = connect(port);
        let head = event_head(
            port,
            &STOP_EVENT.len().to_string(),
            "Expect: 100-continue\r\n",
        );
        stream.write_all(head.as_bytes()).unwrap();
        let mut interim = vec![0u8; CONTINUE.len()];
        stream.read_exact(&mut interim).unwrap();
        assert_eq!(interim, CONTINUE);
        stream.write_all(STOP_EVENT.as_bytes()).unwrap();
        assert!(read_all(&mut stream).starts_with("HTTP/1.1 204 "));
        assert_eq!(
            events.recv_timeout(Duration::from_secs(5)).unwrap().event,
            "Stop"
        );

        // Requisição recusada: a resposta final vem direto, sem 100 Continue.
        let too_big = event_head(port, "3000000", "Expect: 100-continue\r\n");
        let response = exchange(port, too_big.as_bytes());
        assert!(response.starts_with("HTTP/1.1 413 "), "{response}");
    }
}
