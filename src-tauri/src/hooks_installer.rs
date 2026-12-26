//! Instala e remove os hooks do ClaudePet no `settings.json` do Claude Code (T-3).
//!
//! Este módulo mexe num arquivo do usuário, por isso:
//! - a mesclagem é pura (`install_hooks` e `uninstall_hooks`: `Value` → `Value`) e só toca nas
//!   entradas cujo `command` contém o marcador [`MARKER`];
//! - qualquer formato inesperado aborta antes de escrever, sem criar nem o backup;
//! - quando há mudança, o original vai para um backup e o novo conteúdo entra por rename atômico.

use std::fmt;
use std::fs::{self, OpenOptions};
use std::io;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::{Map, Value};

use crate::app_log::{self, Level};
use crate::fs_atomic::{self, sibling_with_suffix, write_and_sync, AtomicWriteError};
use crate::DEFAULT_PORT;
use crate::{backups, config};

const INSTALL_FLAG: &str = "--install-hooks";
const UNINSTALL_FLAG: &str = "--uninstall-hooks";
const HELP_FLAGS: [&str; 2] = ["--help", "-h"];
const USAGE: &str = "Uso:\n  \
    ClaudePet.exe --install-hooks [--port N] [--settings CAMINHO] [--shell auto|bash|powershell]\n  \
    ClaudePet.exe --uninstall-hooks [--settings CAMINHO]\n  \
    ClaudePet.exe --help\n\n  \
    --install-hooks      liga o mascote ao Claude Code (faz backup do settings.json antes)\n  \
    --uninstall-hooks    remove só os hooks do mascote\n  \
    --port N             porta do servidor local, de 1024 a 65535 (padrão: a do config.json, ou 47823)\n  \
    --settings CAMINHO   settings.json a alterar (padrão: o do Claude Code do seu usuário)\n  \
    --shell ESCOLHA      shell dos hooks: auto (padrão), bash ou powershell";
const REOPEN_SESSIONS: &str = "Reabra as sessões do Claude Code.";

const EXIT_OK: i32 = 0;
const EXIT_USAGE: i32 = 1;
const EXIT_FAILURE: i32 = 2;

/// Texto que identifica as entradas do mascote. O servidor também exige esse cabeçalho.
const MARKER: &str = "X-ClaudePet";
const HOOK_TIMEOUT_SECS: u64 = 5;
const UTF8_BOM: &[u8] = &[0xEF, 0xBB, 0xBF];
const MAX_BACKUP_ATTEMPTS: u32 = 100;
const NOTHING_CHANGED: &str = "Nada foi alterado.";

/// Eventos que o mascote escuta. `true` = evento de ferramenta, que leva `"matcher": "*"`.
const PET_EVENTS: [(&str, bool); 15] = [
    ("SessionStart", false),
    ("UserPromptSubmit", false),
    ("PreToolUse", true),
    ("PermissionRequest", true),
    ("PermissionDenied", true),
    ("PostToolUse", true),
    ("PostToolUseFailure", true),
    ("Notification", false),
    ("SubagentStart", false),
    ("SubagentStop", false),
    ("PreCompact", false),
    ("Stop", false),
    ("StopFailure", false),
    ("Interrupt", false),
    ("SessionEnd", false),
];

/// Shell em que o Claude Code vai rodar o hook. No Windows ele usa o Git Bash quando existe
/// e o PowerShell quando não existe.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Shell {
    Bash,
    PowerShell,
}

impl Shell {
    fn label(self) -> &'static str {
        match self {
            Shell::Bash => "Git Bash",
            Shell::PowerShell => "PowerShell",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ShellChoice {
    Auto,
    Fixed(Shell),
}

#[derive(Debug, PartialEq, Eq)]
enum Request {
    Help,
    Install {
        /// `None`: usa a porta do config.json, ou a padrão se não houver.
        port: Option<u16>,
        shell: ShellChoice,
        settings: Option<PathBuf>,
    },
    Uninstall {
        settings: Option<PathBuf>,
    },
}

/// Erro de linha de comando (código de saída 1).
#[derive(Debug, PartialEq, Eq)]
struct UsageError(String);

impl fmt::Display for UsageError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}\n\n{USAGE}", self.0)
    }
}

/// Formato do settings.json que impede a mesclagem segura.
#[derive(Debug, PartialEq, Eq)]
enum ShapeError {
    RootNotObject,
    HooksNotObject,
    EventNotArray(String),
}

impl fmt::Display for ShapeError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            ShapeError::RootNotObject => {
                write!(f, "o conteúdo precisa ser um objeto JSON ({{ ... }})")
            }
            ShapeError::HooksNotObject => write!(f, "a chave \"hooks\" precisa ser um objeto JSON"),
            ShapeError::EventNotArray(event) => {
                write!(
                    f,
                    "o evento {event:?} dentro de \"hooks\" precisa ser uma lista ([ ... ])"
                )
            }
        }
    }
}

/// Falha ao instalar ou remover (código de saída 2). As mensagens dizem o que fazer e
/// nunca mostram o conteúdo do settings.json.
#[derive(Debug)]
enum HooksError {
    NoSettingsPath,
    InvalidJson {
        path: PathBuf,
        line: usize,
        column: usize,
    },
    UnexpectedShape {
        path: PathBuf,
        problem: ShapeError,
    },
    Read {
        path: PathBuf,
        source: io::Error,
    },
    Backup {
        path: PathBuf,
        source: io::Error,
    },
    Save {
        path: PathBuf,
        source: io::Error,
        leftover_temp: Option<PathBuf>,
    },
}

impl fmt::Display for HooksError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            HooksError::NoSettingsPath => write!(
                f,
                "Não encontrei a pasta do Claude Code (CLAUDE_CONFIG_DIR, USERPROFILE e HOME estão \
                 vazias). Informe o arquivo com --settings CAMINHO. {NOTHING_CHANGED}"
            ),
            HooksError::InvalidJson { path, line, column } => write!(
                f,
                "O arquivo {} não é um JSON válido (linha {line}, coluna {column}). Corrija o \
                 arquivo e rode de novo. {NOTHING_CHANGED}",
                path.display()
            ),
            HooksError::UnexpectedShape { path, problem } => write!(
                f,
                "O arquivo {} tem um formato inesperado: {problem}. Corrija o arquivo e rode de \
                 novo. {NOTHING_CHANGED}",
                path.display()
            ),
            HooksError::Read { path, source } => write!(
                f,
                "Não foi possível ler {}: {source}. Verifique a permissão de leitura e rode de \
                 novo. {NOTHING_CHANGED}",
                path.display()
            ),
            HooksError::Backup { path, source } => write!(
                f,
                "Não foi possível criar o backup de {}: {source}. Verifique o espaço livre e a \
                 permissão de escrita na pasta e rode de novo. {NOTHING_CHANGED}",
                path.display()
            ),
            HooksError::Save {
                path,
                source,
                leftover_temp,
            } => {
                write!(
                    f,
                    "Não foi possível gravar {}: {source}. Verifique a permissão de escrita na \
                     pasta e rode de novo. O arquivo original não foi alterado.",
                    path.display()
                )?;
                match leftover_temp {
                    Some(temp) => write!(f, " Apague o arquivo temporário {}.", temp.display()),
                    None => Ok(()),
                }
            }
        }
    }
}

impl std::error::Error for HooksError {}

#[derive(Debug, PartialEq, Eq)]
enum Outcome {
    Saved { backup: Option<PathBuf> },
    Unchanged,
    Missing,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum MissingFile {
    Create,
    Skip,
}

/// Trata `--install-hooks` e `--uninstall-hooks`.
/// Recebe os argumentos sem o nome do programa. Devolve `Some(código de saída)` quando o pedido
/// é um desses comandos, ou `None` para o app abrir normalmente.
pub fn run_cli(args: &[String]) -> Option<i32> {
    run_cli_with_env(args, config::process_env)
}

fn run_cli_with_env(args: &[String], env: impl Fn(&str) -> Option<String>) -> Option<i32> {
    let request = match parse_args(args)? {
        Ok(request) => request,
        Err(error) => {
            eprintln!("{error}");
            return Some(EXIT_USAGE);
        }
    };
    Some(match execute(request, env) {
        Ok(summary) => {
            println!("{summary}");
            EXIT_OK
        }
        Err(error) => {
            eprintln!("{error}");
            // Chamado pelo instalador não há console: o motivo fica no log.
            app_log::record(Level::Error, "hooks", &error.to_string());
            EXIT_FAILURE
        }
    })
}

/// Balão depois de reinstalar (sem caminho nem jargão; o detalhe vai para o log).
pub const REINSTALL_DONE: &str = "Pronto! Reabra o Claude Code para o mascote voltar a reagir.";
pub const REINSTALL_FAILED: &str = "Não consegui reinstalar. Feche o Claude Code e tente de novo.";

/// "Reinstalar hooks do Claude Code" da bandeja: a mesma instalação do `--install-hooks`, na porta
/// em que o app está aberto, com o shell detectado e no settings.json do usuário. Devolve o texto
/// do balão; o resumo completo (caminhos, backup ou o erro) vai para o log.
pub fn reinstall(port: u16) -> Result<String, String> {
    let env = config::process_env;
    let path = resolve_settings_path(None, env).map_err(|error| {
        log_error!("hooks", "falha ao reinstalar: {error}");
        REINSTALL_FAILED.to_owned()
    })?;
    let shell = detect_shell(env, |candidate| candidate.is_file());
    let done = reinstall_at(&path, port, shell)?;
    // Um `--install-hooks --port N` com o app aberto deixa outra porta no config.json; sem isto, a
    // próxima abertura escutaria nela, longe dos hooks.
    if let Some(config) = config::config_path(env) {
        if let Err(error) = config::save_port(&config, port) {
            log_error!("hooks", "não gravei a porta {port}: {error}");
        }
    }
    Ok(done)
}

fn reinstall_at(path: &Path, port: u16, shell: Shell) -> Result<String, String> {
    let outcome = install_in_file(path, port, shell).map_err(|error| {
        log_error!("hooks", "falha ao reinstalar: {error}");
        REINSTALL_FAILED.to_owned()
    })?;
    log_info!(
        "hooks",
        "{} Porta {port}, shell {}.",
        summary(
            path,
            &outcome,
            "Hooks do ClaudePet reinstalados em",
            "Os hooks do ClaudePet já estavam instalados em"
        ),
        shell.label()
    );
    Ok(REINSTALL_DONE.to_owned())
}

/// O settings.json do Claude Code deste usuário; `None` sem CLAUDE_CONFIG_DIR, USERPROFILE e HOME.
pub fn user_settings_path() -> Option<PathBuf> {
    default_settings_path(config::process_env)
}

/// Os hooks do mascote estão no arquivo, apontando para `port`? Só lê. Arquivo ausente: não estão;
/// ilegível, inválido ou com formato inesperado: `Err`, sem o conteúdo do arquivo.
pub fn installed_for(path: &Path, port: u16) -> Result<bool, String> {
    let Some(bytes) = read_if_exists(path).map_err(|error| error.to_string())? else {
        return Ok(false);
    };
    let settings = parse_settings(&bytes).map_err(|error| {
        format!(
            "{} não é um JSON válido (linha {}, coluna {})",
            path.display(),
            error.line(),
            error.column()
        )
    })?;
    validate_shape(&settings)
        .map_err(|problem| format!("{} tem um formato inesperado: {problem}", path.display()))?;
    Ok(has_pet_entry_for(&settings, port))
}

fn has_pet_entry_for(settings: &Value, port: u16) -> bool {
    let endpoint = event_url(port);
    let events = settings.get("hooks").and_then(Value::as_object);
    events
        .into_iter()
        .flat_map(Map::values)
        .filter_map(Value::as_array)
        .flatten()
        .filter_map(|group| group.get("hooks").and_then(Value::as_array))
        .flatten()
        .filter(|entry| is_pet_entry(entry))
        .filter_map(|entry| entry.get("command").and_then(Value::as_str))
        .any(|command| command.contains(&endpoint))
}

// ---------------------------------------------------------------------------------------------
// Linha de comando

fn parse_args(args: &[String]) -> Option<Result<Request, UsageError>> {
    if args.iter().any(|arg| HELP_FLAGS.contains(&arg.as_str())) {
        return Some(Ok(Request::Help));
    }
    let wants_hooks = args
        .iter()
        .any(|arg| arg == INSTALL_FLAG || arg == UNINSTALL_FLAG);
    wants_hooks.then(|| parse_request(args))
}

fn parse_request(args: &[String]) -> Result<Request, UsageError> {
    let mut install = None;
    let mut port = None;
    let mut shell = None;
    let mut settings = None;
    let mut rest = args.iter();
    while let Some(arg) = rest.next() {
        match arg.as_str() {
            INSTALL_FLAG | UNINSTALL_FLAG => {
                if install.replace(arg == INSTALL_FLAG).is_some() {
                    return Err(UsageError(
                        "Use só um --install-hooks ou um --uninstall-hooks.".to_owned(),
                    ));
                }
            }
            "--port" => port = Some(parse_port(option_value(&mut rest, "--port")?)?),
            "--shell" => shell = Some(parse_shell(option_value(&mut rest, "--shell")?)?),
            "--settings" => {
                settings = Some(PathBuf::from(option_value(&mut rest, "--settings")?));
            }
            other => return Err(UsageError(format!("Argumento desconhecido: {other:?}."))),
        }
    }
    match install {
        Some(true) => Ok(Request::Install {
            port,
            shell: shell.unwrap_or(ShellChoice::Auto),
            settings,
        }),
        Some(false) if port.is_none() && shell.is_none() => Ok(Request::Uninstall { settings }),
        Some(false) => Err(UsageError(
            "--port e --shell só valem com --install-hooks.".to_owned(),
        )),
        None => Err(UsageError(
            "Falta --install-hooks ou --uninstall-hooks.".to_owned(),
        )),
    }
}

fn option_value<'a>(
    rest: &mut std::slice::Iter<'a, String>,
    option: &str,
) -> Result<&'a str, UsageError> {
    rest.next()
        .map(String::as_str)
        .ok_or_else(|| UsageError(format!("Falta o valor de {option}.")))
}

/// A porta vira `u16` aqui; só esse número entra no comando do hook, nunca o texto digitado.
fn parse_port(value: &str) -> Result<u16, UsageError> {
    value
        .parse::<u64>()
        .ok()
        .and_then(config::valid_port)
        .ok_or_else(|| {
            UsageError(format!(
                "Porta inválida: {value:?}. Use um número entre {} e {}.",
                config::MIN_PORT,
                u16::MAX
            ))
        })
}

fn parse_shell(value: &str) -> Result<ShellChoice, UsageError> {
    match value {
        "auto" => Ok(ShellChoice::Auto),
        "bash" => Ok(ShellChoice::Fixed(Shell::Bash)),
        "powershell" => Ok(ShellChoice::Fixed(Shell::PowerShell)),
        _ => Err(UsageError(format!(
            "Shell inválido: {value:?}. Use auto, bash ou powershell."
        ))),
    }
}

fn execute(request: Request, env: impl Fn(&str) -> Option<String>) -> Result<String, HooksError> {
    match request {
        Request::Help => Ok(USAGE.to_owned()),
        Request::Install {
            port,
            shell,
            settings,
        } => execute_install(port, shell, settings, &env),
        Request::Uninstall { settings } => {
            let path = resolve_settings_path(settings, &env)?;
            let outcome = uninstall_from_file(&path)?;
            Ok(summary(
                &path,
                &outcome,
                "Hooks do ClaudePet removidos de",
                "Não havia hooks do ClaudePet em",
            ))
        }
    }
}

fn execute_install(
    requested_port: Option<u16>,
    shell: ShellChoice,
    settings: Option<PathBuf>,
    env: &impl Fn(&str) -> Option<String>,
) -> Result<String, HooksError> {
    let path = resolve_settings_path(settings, env)?;
    let shell = match shell {
        ShellChoice::Auto => detect_shell(env, |candidate| candidate.is_file()),
        ShellChoice::Fixed(shell) => shell,
    };
    let config = config::config_path(env);
    // A porta em que o app abre hoje: a do config.json, ou a padrão.
    let app_port = config
        .as_deref()
        .and_then(config::saved_port)
        .unwrap_or(DEFAULT_PORT);
    let port = requested_port.unwrap_or(app_port);
    let outcome = install_in_file(&path, port, shell)?;
    Ok(format!(
        "{} Porta {port}, shell {}. {} {}",
        summary(
            &path,
            &outcome,
            "Hooks do ClaudePet instalados em",
            "Os hooks do ClaudePet já estavam instalados em"
        ),
        shell.label(),
        remember_port(config.as_deref(), port, app_port),
        next_steps(port, app_port),
    ))
}

/// O que o usuário faz depois de instalar: se a porta mudou, o app aberto ainda escuta na antiga.
fn next_steps(port: u16, app_port: u16) -> String {
    if port == app_port {
        format!("{REOPEN_SESSIONS} Deixe o ClaudePet aberto.")
    } else {
        format!(
            "{REOPEN_SESSIONS} Feche o ClaudePet pela bandeja (Sair) e abra de novo para usar a porta {port}."
        )
    }
}

/// Grava a porta no config.json para o app abrir nela. Se não der, devolve o aviso (os hooks já
/// foram instalados, então o texto diz como fazer o app usar a mesma porta).
fn remember_port(config: Option<&Path>, port: u16, app_port: u16) -> String {
    let Some(config) = config else {
        return format!(
            "Aviso: a variável APPDATA está vazia, então não gravei a porta. Crie o arquivo \
             config.json em %APPDATA%\\ClaudePet com {{ \"porta\": {port} }}."
        );
    };
    match config::save_port(config, port) {
        Ok(()) => format!("Porta gravada em {}.", config.display()),
        Err(error) => format!(
            "Aviso: não alterei {}: {error}. Enquanto isso, o app abre na porta {app_port}.",
            config.display()
        ),
    }
}

fn summary(path: &Path, outcome: &Outcome, done: &str, already: &str) -> String {
    let path = path.display();
    match outcome {
        Outcome::Saved {
            backup: Some(backup),
        } => format!("{done} {path} (backup: {}).", backup.display()),
        Outcome::Saved { backup: None } => format!("{done} {path} (arquivo criado)."),
        Outcome::Unchanged => format!("{already} {path}. {NOTHING_CHANGED}"),
        Outcome::Missing => format!("O arquivo {path} não existe. {NOTHING_CHANGED}"),
    }
}

// ---------------------------------------------------------------------------------------------
// Ambiente (recebido por injeção, para os testes não dependerem da máquina)

fn resolve_settings_path(
    explicit: Option<PathBuf>,
    env: impl Fn(&str) -> Option<String>,
) -> Result<PathBuf, HooksError> {
    explicit
        .or_else(|| default_settings_path(env))
        .ok_or(HooksError::NoSettingsPath)
}

/// `%CLAUDE_CONFIG_DIR%\settings.json`, senão `%USERPROFILE%\.claude\settings.json` (HOME como reserva).
fn default_settings_path(env: impl Fn(&str) -> Option<String>) -> Option<PathBuf> {
    if let Some(config_dir) = env("CLAUDE_CONFIG_DIR") {
        return Some(PathBuf::from(config_dir).join("settings.json"));
    }
    env("USERPROFILE")
        .or_else(|| env("HOME"))
        .map(|home| PathBuf::from(home).join(".claude").join("settings.json"))
}

/// Repete a escolha do Claude Code: Git Bash se algum `bash.exe` conhecido existir, senão PowerShell.
fn detect_shell(
    env: impl Fn(&str) -> Option<String>,
    file_exists: impl Fn(&Path) -> bool,
) -> Shell {
    let has_git_bash = git_bash_candidates(env, &file_exists)
        .iter()
        .any(|candidate| file_exists(candidate.as_path()));
    if has_git_bash {
        Shell::Bash
    } else {
        Shell::PowerShell
    }
}

fn git_bash_candidates(
    env: impl Fn(&str) -> Option<String>,
    file_exists: impl Fn(&Path) -> bool,
) -> Vec<PathBuf> {
    let git_dir_in_path = env("PATH").and_then(|path| {
        std::env::split_paths(&path).find(|dir| file_exists(dir.join("git.exe").as_path()))
    });
    let git_roots = [
        git_dir_in_path
            .as_deref()
            .and_then(Path::parent)
            .map(Path::to_path_buf),
        env("ProgramFiles").map(|dir| PathBuf::from(dir).join("Git")),
        env("ProgramFiles(x86)").map(|dir| PathBuf::from(dir).join("Git")),
        env("LOCALAPPDATA").map(|dir| PathBuf::from(dir).join("Programs").join("Git")),
    ];
    env("CLAUDE_CODE_GIT_BASH_PATH")
        .map(PathBuf::from)
        .into_iter()
        .chain(
            git_roots
                .into_iter()
                .flatten()
                .map(|root| root.join("bin").join("bash.exe")),
        )
        .collect()
}

// ---------------------------------------------------------------------------------------------
// Mesclagem pura (Value → Value)

fn install_hooks(mut settings: Value, port: u16, shell: Shell) -> Result<Value, ShapeError> {
    let root = settings_root(&mut settings)?;
    let hooks = root
        .entry("hooks")
        .or_insert_with(|| Value::Object(Map::new()))
        .as_object_mut()
        .ok_or(ShapeError::HooksNotObject)?;
    // Eventos que o mascote não usa mais perdem as entradas dele e saem se ficarem vazios.
    // Os eventos atuais ficam onde estão, para não mudar a ordem das chaves do usuário.
    hooks.retain(|event, groups| is_pet_event(event) || keep_after_removing_pet_entries(groups));
    let new_entry = pet_entry(port, shell);
    for (event, with_matcher) in PET_EVENTS {
        let groups = hooks
            .entry(event)
            .or_insert_with(|| Value::Array(Vec::new()))
            .as_array_mut()
            .ok_or_else(|| ShapeError::EventNotArray(event.to_owned()))?;
        remove_pet_entries(groups);
        groups.push(pet_group(&new_entry, with_matcher));
    }
    Ok(settings)
}

fn uninstall_hooks(mut settings: Value) -> Result<Value, ShapeError> {
    let root = settings_root(&mut settings)?;
    if let Some(hooks) = root.get_mut("hooks").and_then(Value::as_object_mut) {
        let had_events = !hooks.is_empty();
        hooks.retain(|_, groups| keep_after_removing_pet_entries(groups));
        if had_events && hooks.is_empty() {
            root.shift_remove("hooks");
        }
    }
    Ok(settings)
}

/// Valida o formato inteiro antes de qualquer mudança e devolve a raiz para edição.
fn settings_root(settings: &mut Value) -> Result<&mut Map<String, Value>, ShapeError> {
    validate_shape(settings)?;
    settings.as_object_mut().ok_or(ShapeError::RootNotObject)
}

fn validate_shape(settings: &Value) -> Result<(), ShapeError> {
    let root = settings.as_object().ok_or(ShapeError::RootNotObject)?;
    let Some(hooks) = root.get("hooks") else {
        return Ok(());
    };
    let hooks = hooks.as_object().ok_or(ShapeError::HooksNotObject)?;
    match hooks.iter().find(|(_, groups)| !groups.is_array()) {
        Some((event, _)) => Err(ShapeError::EventNotArray(event.clone())),
        None => Ok(()),
    }
}

fn is_pet_event(event: &str) -> bool {
    PET_EVENTS.iter().any(|(name, _)| *name == event)
}

fn is_pet_entry(entry: &Value) -> bool {
    entry
        .get("command")
        .and_then(Value::as_str)
        .is_some_and(|command| command.contains(MARKER))
}

/// Para `Map::retain`: tira as entradas do mascote do evento e diz se o evento continua.
fn keep_after_removing_pet_entries(groups: &mut Value) -> bool {
    match groups.as_array_mut() {
        Some(groups) => !(remove_pet_entries(groups) && groups.is_empty()),
        None => true,
    }
}

/// Remove as entradas do mascote dos grupos. Um grupo sai só se ficou vazio por causa disso;
/// as entradas do usuário no mesmo grupo continuam. Devolve se algo foi removido.
fn remove_pet_entries(groups: &mut Vec<Value>) -> bool {
    let mut removed_any = false;
    groups.retain_mut(|group| {
        let Some(entries) = group.get_mut("hooks").and_then(Value::as_array_mut) else {
            return true;
        };
        let before = entries.len();
        entries.retain(|entry| !is_pet_entry(entry));
        let removed = entries.len() < before;
        removed_any |= removed;
        !(removed && entries.is_empty())
    });
    removed_any
}

fn pet_group(entry: &Value, with_matcher: bool) -> Value {
    let mut group = Map::new();
    if with_matcher {
        group.insert("matcher".to_owned(), "*".into());
    }
    group.insert("hooks".to_owned(), Value::Array(vec![entry.clone()]));
    Value::Object(group)
}

fn pet_entry(port: u16, shell: Shell) -> Value {
    let mut entry = Map::new();
    entry.insert("type".to_owned(), "command".into());
    entry.insert("command".to_owned(), hook_command(port, shell).into());
    entry.insert("async".to_owned(), true.into());
    entry.insert("timeout".to_owned(), HOOK_TIMEOUT_SECS.into());
    if shell == Shell::PowerShell {
        entry.insert("shell".to_owned(), "powershell".into());
    }
    Value::Object(entry)
}

/// Endereço em que o servidor local recebe os eventos.
fn event_url(port: u16) -> String {
    format!("http://127.0.0.1:{port}/event")
}

/// Comando que repassa o JSON do evento (stdin) ao app. `port` já é um `u16` validado.
fn hook_command(port: u16, shell: Shell) -> String {
    let url = event_url(port);
    match shell {
        // `|| true`: com o app fechado o curl sai com código 7, e o hook nunca pode falhar.
        // `--noproxy '*'`: o JSON nunca deve ir para um proxy definido em HTTP_PROXY.
        Shell::Bash => format!(
            "curl -s -m 1 --noproxy '*' -X POST -H \"Content-Type: application/json\" \
             -H \"{MARKER}: 1\" --data-binary @- {url} || true"
        ),
        // Funciona no Windows PowerShell 5.1 e no pwsh (no 5.1, `curl` é apelido de
        // Invoke-WebRequest). Os `catch {}` vazios são de propósito: com o app fechado a conexão
        // é recusada, e o hook não pode falhar nem escrever nada, senão o Claude Code mostraria
        // um erro a cada evento. O `catch` interno só evita perder o evento quando o console não
        // aceita trocar a codificação (aí só os acentos podem sair errados). Sem proxy: o JSON não
        // deve ir para o proxy do sistema. No pwsh 6+ o HttpClient ignora `DefaultWebProxy`, então
        // usa `-NoProxy`; esse parâmetro não existe no 5.1, onde vale o `DefaultWebProxy = $null`.
        Shell::PowerShell => format!(
            "$ProgressPreference = 'SilentlyContinue'; \
             try {{ \
             try {{ [Console]::InputEncoding = [System.Text.Encoding]::UTF8 }} catch {{}}; \
             $body = [System.Text.Encoding]::UTF8.GetBytes([Console]::In.ReadToEnd()); \
             $request = @{{ Uri = '{url}'; Method = 'Post'; \
             ContentType = 'application/json; charset=utf-8'; Headers = @{{ '{MARKER}' = '1' }}; \
             Body = $body; TimeoutSec = 1; ErrorAction = 'Stop' }}; \
             if ($PSVersionTable.PSVersion.Major -ge 6) {{ $request.NoProxy = $true }} \
             else {{ [System.Net.WebRequest]::DefaultWebProxy = $null }}; \
             Invoke-RestMethod @request | Out-Null \
             }} catch {{}}; exit 0"
        ),
    }
}

// ---------------------------------------------------------------------------------------------
// Arquivo

fn install_in_file(path: &Path, port: u16, shell: Shell) -> Result<Outcome, HooksError> {
    update_settings_file(path, MissingFile::Create, |settings| {
        install_hooks(settings, port, shell)
    })
}

fn uninstall_from_file(path: &Path) -> Result<Outcome, HooksError> {
    update_settings_file(path, MissingFile::Skip, uninstall_hooks)
}

/// Lê, transforma e grava o settings.json. Se a transformação não muda nada, não escreve
/// nem faz backup. Qualquer erro antes da gravação deixa o arquivo como estava.
fn update_settings_file(
    path: &Path,
    missing: MissingFile,
    transform: impl FnOnce(Value) -> Result<Value, ShapeError>,
) -> Result<Outcome, HooksError> {
    let path = resolve_symlink(path)?;
    let path = path.as_path();
    let existing = read_if_exists(path)?;
    if existing.is_none() && missing == MissingFile::Skip {
        return Ok(Outcome::Missing);
    }
    let original = match existing.as_deref() {
        Some(bytes) => parse_settings(bytes).map_err(|error| HooksError::InvalidJson {
            path: path.to_path_buf(),
            line: error.line(),
            column: error.column(),
        })?,
        None => Value::Object(Map::new()),
    };
    let updated = transform(original.clone()).map_err(|problem| HooksError::UnexpectedShape {
        path: path.to_path_buf(),
        problem,
    })?;
    if updated == original {
        return Ok(Outcome::Unchanged);
    }
    let backup = existing
        .as_deref()
        .map(|bytes| create_backup(path, bytes, unix_seconds()))
        .transpose()?;
    save(path, &updated)?;
    if backup.is_some() {
        prune_old_backups(path);
    }
    Ok(Outcome::Saved { backup })
}

/// Mantém só os backups mais recentes. Falhar aqui não desfaz a gravação: só vai para o log.
fn prune_old_backups(path: &Path) {
    if let Err(error) = backups::prune(path, backups::KEEP) {
        log_error!(
            "hooks",
            "Não consegui conferir os backups antigos de {}: {error}",
            path.display()
        );
    }
}

/// Se o settings.json é um link simbólico, devolve o arquivo real: o backup e o rename agem nele,
/// e o link continua valendo. Qualquer outro caminho volta como veio.
fn resolve_symlink(path: &Path) -> Result<PathBuf, HooksError> {
    resolve_symlink_with(path, is_symlink, canonical_path)
}

/// A decisão de seguir ou não o link, com a consulta ao disco injetada para os testes.
fn resolve_symlink_with(
    path: &Path,
    is_symlink: impl Fn(&Path) -> io::Result<bool>,
    canonicalize: impl Fn(&Path) -> io::Result<PathBuf>,
) -> Result<PathBuf, HooksError> {
    let failed = |source: io::Error| HooksError::Read {
        path: path.to_path_buf(),
        source,
    };
    match is_symlink(path) {
        Ok(true) => canonicalize(path).map_err(failed),
        Ok(false) => Ok(path.to_path_buf()),
        Err(error) => Err(failed(error)),
    }
}

fn canonical_path(path: &Path) -> io::Result<PathBuf> {
    fs::canonicalize(path)
}

/// `false` para arquivo comum e também para caminho que não existe (o arquivo será criado).
fn is_symlink(path: &Path) -> io::Result<bool> {
    match fs::symlink_metadata(path) {
        Ok(meta) => Ok(meta.file_type().is_symlink()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(error),
    }
}

fn read_if_exists(path: &Path) -> Result<Option<Vec<u8>>, HooksError> {
    match fs::read(path) {
        Ok(bytes) => Ok(Some(bytes)),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(source) => Err(HooksError::Read {
            path: path.to_path_buf(),
            source,
        }),
    }
}

/// Ignora o BOM UTF-8; arquivo vazio ou só com espaços conta como `{}`.
fn parse_settings(bytes: &[u8]) -> Result<Value, serde_json::Error> {
    let bytes = bytes.strip_prefix(UTF8_BOM).unwrap_or(bytes);
    if bytes.iter().all(u8::is_ascii_whitespace) {
        return Ok(Value::Object(Map::new()));
    }
    serde_json::from_slice(bytes)
}

/// Copia os bytes originais para `<arquivo>.claudepet-backup-<segundos>` sem sobrescrever
/// backups existentes (acrescenta -1, -2...).
fn create_backup(path: &Path, original: &[u8], unix_secs: u64) -> Result<PathBuf, HooksError> {
    let failed = |source: io::Error| HooksError::Backup {
        path: path.to_path_buf(),
        source,
    };
    for attempt in 0..MAX_BACKUP_ATTEMPTS {
        let candidate = sibling_with_suffix(path, &backup_suffix(unix_secs, attempt));
        match OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&candidate)
        {
            Ok(file) => {
                return write_and_sync(file, original)
                    .map(|()| candidate)
                    .map_err(failed);
            }
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {}
            Err(error) => return Err(failed(error)),
        }
    }
    Err(failed(io::Error::new(
        io::ErrorKind::AlreadyExists,
        "já existem backups demais com o mesmo horário",
    )))
}

fn backup_suffix(unix_secs: u64, attempt: u32) -> String {
    match attempt {
        0 => format!(".claudepet-backup-{unix_secs}"),
        n => format!(".claudepet-backup-{unix_secs}-{n}"),
    }
}

/// Grava de forma atômica: um erro no meio nunca deixa o arquivo pela metade.
fn save(path: &Path, settings: &Value) -> Result<(), HooksError> {
    let failed = |error: AtomicWriteError| HooksError::Save {
        path: path.to_path_buf(),
        source: error.source,
        leftover_temp: error.leftover_temp,
    };
    let mut contents = serde_json::to_vec_pretty(settings)
        .map_err(|error| failed(io::Error::from(error).into()))?;
    contents.push(b'\n');
    fs_atomic::write(path, &contents).map_err(failed)
}

fn unix_seconds() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_secs())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::collections::{HashMap, HashSet};
    use tempfile::TempDir;

    const CONTRACT_CURL: &str =
        "curl -s -m 1 --noproxy '*' -X POST -H \"Content-Type: application/json\" \
        -H \"X-ClaudePet: 1\" --data-binary @- http://127.0.0.1:47823/event || true";

    fn args(list: &[&str]) -> Vec<String> {
        list.iter().map(|arg| arg.to_string()).collect()
    }

    fn settings_file(dir: &TempDir, contents: &[u8]) -> PathBuf {
        let path = dir.path().join("settings.json");
        fs::write(&path, contents).unwrap();
        path
    }

    fn read_json(path: &Path) -> Value {
        serde_json::from_slice(&fs::read(path).unwrap()).unwrap()
    }

    fn file_names(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(dir)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    fn backups_in(dir: &Path) -> Vec<PathBuf> {
        file_names(dir)
            .into_iter()
            .filter(|name| name.contains(".claudepet-backup-"))
            .map(|name| dir.join(name))
            .collect()
    }

    fn pet_commands(settings: &Value, event: &str) -> Vec<String> {
        settings["hooks"][event]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|group| group["hooks"].as_array())
            .flatten()
            .filter(|entry| is_pet_entry(entry))
            .filter_map(|entry| entry["command"].as_str().map(str::to_owned))
            .collect()
    }

    fn user_settings() -> Value {
        json!({
            "model": "opus",
            "hooks": {
                "PreToolUse": [
                    { "matcher": "Bash", "hooks": [ { "type": "command", "command": "echo antes" } ] }
                ],
                "MeuEvento": [ { "hooks": [ { "type": "command", "command": "echo meu" } ] } ]
            },
            "permissions": { "allow": ["Bash(npm test)"] }
        })
    }

    fn pretty(settings: &Value) -> Vec<u8> {
        serde_json::to_vec_pretty(settings).unwrap()
    }

    fn fake_env(pairs: &[(&str, String)]) -> impl Fn(&str) -> Option<String> {
        let vars: HashMap<String, String> = pairs
            .iter()
            .map(|(name, value)| (name.to_string(), value.clone()))
            .collect();
        move |name: &str| vars.get(name).cloned()
    }

    fn fake_files(paths: &[PathBuf]) -> impl Fn(&Path) -> bool {
        let existing: HashSet<PathBuf> = paths.iter().cloned().collect();
        move |path: &Path| existing.contains(path)
    }

    #[test]
    fn install_cria_pasta_e_arquivo_inexistentes() {
        let dir = TempDir::new().unwrap();
        let folder = dir.path().join("nova").join(".claude");
        let path = folder.join("settings.json");

        let outcome = install_in_file(&path, DEFAULT_PORT, Shell::Bash).unwrap();

        assert_eq!(outcome, Outcome::Saved { backup: None });
        let text = fs::read_to_string(&path).unwrap();
        assert!(text.ends_with("}\n"));
        let settings: Value = serde_json::from_str(&text).unwrap();
        for (event, with_matcher) in PET_EVENTS {
            let groups = settings["hooks"][event].as_array().unwrap();
            assert_eq!(groups.len(), 1, "{event}");
            assert_eq!(groups[0].get("matcher").is_some(), with_matcher, "{event}");
            assert_eq!(pet_commands(&settings, event), [CONTRACT_CURL], "{event}");
        }
        assert_eq!(settings["hooks"]["PreToolUse"][0]["matcher"], "*");
        assert_eq!(file_names(&folder), ["settings.json"]);
    }

    #[test]
    fn installed_for_reconhece_o_que_o_install_grava() {
        let dir = TempDir::new().unwrap();
        for shell in [Shell::Bash, Shell::PowerShell] {
            let path = settings_file(&dir, &pretty(&user_settings()));
            assert_eq!(installed_for(&path, DEFAULT_PORT), Ok(false));

            install_in_file(&path, DEFAULT_PORT, shell).unwrap();
            assert_eq!(installed_for(&path, DEFAULT_PORT), Ok(true));
            assert_eq!(installed_for(&path, DEFAULT_PORT + 1), Ok(false));
            // 4782 é o começo de 47823: a porta é comparada inteira.
            assert_eq!(installed_for(&path, DEFAULT_PORT / 10), Ok(false));

            uninstall_from_file(&path).unwrap();
            assert_eq!(installed_for(&path, DEFAULT_PORT), Ok(false));
        }
    }

    #[test]
    fn installed_for_so_le_e_nao_mostra_o_conteudo_no_erro() {
        let dir = TempDir::new().unwrap();
        assert_eq!(
            installed_for(&dir.path().join("nao-existe.json"), DEFAULT_PORT),
            Ok(false)
        );
        for content in [
            r#"{ "chave": "segredo", "#,
            r#"["segredo"]"#,
            r#"{"hooks":"segredo"}"#,
            r#"{"hooks":{"Stop":"segredo"}}"#,
        ] {
            let path = settings_file(&dir, content.as_bytes());
            let error = installed_for(&path, DEFAULT_PORT).unwrap_err();
            assert!(!error.contains("segredo"), "{error}");
            assert_eq!(fs::read_to_string(&path).unwrap(), content);
        }
    }

    #[test]
    fn install_preserva_hooks_e_chaves_do_usuario() {
        let dir = TempDir::new().unwrap();
        let original = pretty(&user_settings());
        let path = settings_file(&dir, &original);

        let outcome = install_in_file(&path, DEFAULT_PORT, Shell::Bash).unwrap();

        let settings = read_json(&path);
        let keys: Vec<&str> = settings
            .as_object()
            .unwrap()
            .keys()
            .map(String::as_str)
            .collect();
        assert_eq!(keys, ["model", "hooks", "permissions"]);
        let hook_keys: Vec<&str> = settings["hooks"]
            .as_object()
            .unwrap()
            .keys()
            .map(String::as_str)
            .collect();
        assert_eq!(hook_keys[..2], ["PreToolUse", "MeuEvento"]);
        assert_eq!(settings["permissions"], user_settings()["permissions"]);
        assert_eq!(
            settings["hooks"]["MeuEvento"],
            user_settings()["hooks"]["MeuEvento"]
        );
        let pre_tool_use = settings["hooks"]["PreToolUse"].as_array().unwrap();
        assert_eq!(pre_tool_use.len(), 2);
        assert_eq!(pre_tool_use[0], user_settings()["hooks"]["PreToolUse"][0]);

        let backups = backups_in(dir.path());
        assert_eq!(backups.len(), 1);
        assert_eq!(
            outcome,
            Outcome::Saved {
                backup: Some(backups[0].clone())
            }
        );
        assert_eq!(fs::read(&backups[0]).unwrap(), original);
    }

    #[test]
    fn install_duas_vezes_e_idempotente() {
        let dir = TempDir::new().unwrap();
        let path = settings_file(&dir, &pretty(&user_settings()));

        install_in_file(&path, DEFAULT_PORT, Shell::Bash).unwrap();
        let after_first = fs::read(&path).unwrap();
        let second = install_in_file(&path, DEFAULT_PORT, Shell::Bash).unwrap();

        assert_eq!(second, Outcome::Unchanged);
        assert_eq!(fs::read(&path).unwrap(), after_first);
        assert_eq!(backups_in(dir.path()).len(), 1);
        let settings = read_json(&path);
        for (event, _) in PET_EVENTS {
            assert_eq!(pet_commands(&settings, event).len(), 1, "{event}");
        }
    }

    #[test]
    fn backup_novo_deixa_so_os_cinco_mais_recentes() {
        let dir = TempDir::new().unwrap();
        let path = settings_file(&dir, &pretty(&user_settings()));
        for secs in 1..=6 {
            fs::write(
                dir.path()
                    .join(format!("settings.json.claudepet-backup-{secs}")),
                b"{}",
            )
            .unwrap();
        }
        fs::write(dir.path().join("notas.claudepet-backup-1"), b"meu").unwrap();

        let outcome = install_in_file(&path, DEFAULT_PORT, Shell::Bash).unwrap();

        let Outcome::Saved {
            backup: Some(newest),
        } = outcome
        else {
            panic!("esperava um backup novo: {outcome:?}");
        };
        let backups = backups_in(dir.path());
        assert_eq!(backups.len(), 6, "{backups:?}"); // 5 do settings.json + o arquivo do usuário
        assert!(backups.contains(&newest));
        for secs in 1..=2 {
            assert!(!dir
                .path()
                .join(format!("settings.json.claudepet-backup-{secs}"))
                .exists());
        }
        assert!(dir.path().join("notas.claudepet-backup-1").exists());
    }

    #[test]
    fn reinstalar_troca_porta_e_shell() {
        let first = install_hooks(user_settings(), DEFAULT_PORT, Shell::Bash).unwrap();

        let second = install_hooks(first, 50000, Shell::PowerShell).unwrap();

        for (event, _) in PET_EVENTS {
            assert_eq!(
                pet_commands(&second, event),
                [hook_command(50000, Shell::PowerShell)],
                "{event}"
            );
        }
        assert_eq!(second["hooks"]["Stop"].as_array().unwrap().len(), 1);
        assert_eq!(second["hooks"]["PreToolUse"].as_array().unwrap().len(), 2);
    }

    #[test]
    fn variante_powershell_gera_shell_e_comando_certos() {
        let settings = install_hooks(json!({}), DEFAULT_PORT, Shell::PowerShell).unwrap();

        let entry = &settings["hooks"]["Stop"][0]["hooks"][0];
        assert_eq!(entry["shell"], "powershell");
        assert_eq!(entry["async"], true);
        assert_eq!(entry["timeout"], 5);
        let command = entry["command"].as_str().unwrap();
        for expected in [
            "[Console]::InputEncoding",
            "[Console]::In.ReadToEnd()",
            "Uri = 'http://127.0.0.1:47823/event'; Method = 'Post'",
            "ContentType = 'application/json; charset=utf-8'",
            "Headers = @{ 'X-ClaudePet' = '1' }",
            "TimeoutSec = 1",
            "Invoke-RestMethod @request | Out-Null",
            "} catch {}",
        ] {
            assert!(
                command.contains(expected),
                "falta {expected:?} em {command}"
            );
        }
        assert!(!command.contains("curl"));
    }

    #[test]
    fn variante_bash_segue_o_contrato() {
        let settings = install_hooks(json!({}), DEFAULT_PORT, Shell::Bash).unwrap();

        let entry = &settings["hooks"]["PreToolUse"][0]["hooks"][0];
        let keys: Vec<&str> = entry
            .as_object()
            .unwrap()
            .keys()
            .map(String::as_str)
            .collect();
        assert_eq!(keys, ["type", "command", "async", "timeout"]);
        assert_eq!(entry["command"], CONTRACT_CURL);
    }

    #[test]
    fn json_invalido_aborta_sem_escrever_e_sem_backup() {
        let dir = TempDir::new().unwrap();
        let original = b"{ \"model\": \"opus\",, }";
        let path = settings_file(&dir, original);

        let install_error = install_in_file(&path, DEFAULT_PORT, Shell::Bash).unwrap_err();
        let uninstall_error = uninstall_from_file(&path).unwrap_err();

        for error in [install_error, uninstall_error] {
            assert!(
                matches!(error, HooksError::InvalidJson { line: 1, .. }),
                "{error:?}"
            );
            assert!(error.to_string().contains("Nada foi alterado"), "{error}");
        }
        assert_eq!(fs::read(&path).unwrap(), original);
        assert_eq!(file_names(dir.path()), ["settings.json"]);
    }

    #[test]
    fn formato_inesperado_aborta_sem_escrever_e_sem_backup() {
        let cases = [
            (r#"{"hooks": []}"#, ShapeError::HooksNotObject),
            (
                r#"{"hooks": {"Stop": {}}}"#,
                ShapeError::EventNotArray("Stop".to_owned()),
            ),
            ("[1, 2]", ShapeError::RootNotObject),
        ];
        for (contents, expected) in cases {
            let dir = TempDir::new().unwrap();
            let path = settings_file(&dir, contents.as_bytes());

            let install_error = install_in_file(&path, DEFAULT_PORT, Shell::Bash).unwrap_err();
            let uninstall_error = uninstall_from_file(&path).unwrap_err();

            for error in [install_error, uninstall_error] {
                assert!(error.to_string().contains("Nada foi alterado"), "{error}");
                match error {
                    HooksError::UnexpectedShape { problem, .. } => assert_eq!(problem, expected),
                    other => panic!("erro inesperado para {contents}: {other:?}"),
                }
            }
            assert_eq!(fs::read_to_string(&path).unwrap(), contents);
            assert_eq!(file_names(dir.path()), ["settings.json"]);
        }
    }

    #[test]
    fn uninstall_remove_so_o_mascote_e_limpa_o_que_ficou_vazio() {
        let original = user_settings();
        let installed = install_hooks(original.clone(), DEFAULT_PORT, Shell::Bash).unwrap();
        let removed = uninstall_hooks(installed).unwrap();
        assert_eq!(
            serde_json::to_string(&removed).unwrap(),
            serde_json::to_string(&original).unwrap()
        );

        let only_pet =
            install_hooks(json!({ "model": "opus" }), DEFAULT_PORT, Shell::Bash).unwrap();
        assert_eq!(
            uninstall_hooks(only_pet).unwrap(),
            json!({ "model": "opus" })
        );
    }

    #[test]
    fn uninstall_em_arquivo_faz_backup_e_depois_nao_muda_nada() {
        let dir = TempDir::new().unwrap();
        let original = pretty(&user_settings());
        let path = settings_file(&dir, &original);
        install_in_file(&path, DEFAULT_PORT, Shell::Bash).unwrap();

        let first = uninstall_from_file(&path).unwrap();
        let second = uninstall_from_file(&path).unwrap();

        assert!(
            matches!(first, Outcome::Saved { backup: Some(_) }),
            "{first:?}"
        );
        assert_eq!(second, Outcome::Unchanged);
        assert_eq!(read_json(&path), user_settings());
        assert_eq!(backups_in(dir.path()).len(), 2);
    }

    #[test]
    fn entrada_do_usuario_no_mesmo_grupo_continua() {
        let user = json!({ "type": "command", "command": "echo meu" });
        let pet = pet_entry(DEFAULT_PORT, Shell::Bash);
        let settings = json!({ "hooks": { "Stop": [ { "hooks": [user.clone(), pet] } ] } });

        let removed = uninstall_hooks(settings.clone()).unwrap();
        assert_eq!(
            removed,
            json!({ "hooks": { "Stop": [ { "hooks": [user.clone()] } ] } })
        );

        let reinstalled = install_hooks(settings, 50000, Shell::Bash).unwrap();
        let stop = reinstalled["hooks"]["Stop"].as_array().unwrap();
        assert_eq!(stop[0], json!({ "hooks": [user] }));
        assert_eq!(
            pet_commands(&reinstalled, "Stop"),
            [hook_command(50000, Shell::Bash)]
        );
    }

    #[test]
    fn bom_e_arquivo_vazio_sao_aceitos() {
        let dir = TempDir::new().unwrap();
        let mut original = UTF8_BOM.to_vec();
        original.extend_from_slice(br#"{"model":"opus"}"#);
        let path = settings_file(&dir, &original);

        install_in_file(&path, DEFAULT_PORT, Shell::Bash).unwrap();

        assert!(!fs::read(&path).unwrap().starts_with(UTF8_BOM));
        assert_eq!(read_json(&path)["model"], "opus");
        assert_eq!(fs::read(&backups_in(dir.path())[0]).unwrap(), original);

        for blank in ["", "  \r\n"] {
            let dir = TempDir::new().unwrap();
            let path = settings_file(&dir, blank.as_bytes());
            assert_eq!(uninstall_from_file(&path).unwrap(), Outcome::Unchanged);
            install_in_file(&path, DEFAULT_PORT, Shell::Bash).unwrap();
            assert!(read_json(&path)["hooks"].is_object());
        }
    }

    #[test]
    fn uninstall_de_arquivo_inexistente_nao_faz_nada() {
        let dir = TempDir::new().unwrap();
        let folder = dir.path().join("nao-existe");
        let path = folder.join("settings.json");

        assert_eq!(uninstall_from_file(&path).unwrap(), Outcome::Missing);
        let cli = args(&["--uninstall-hooks", "--settings", path.to_str().unwrap()]);
        assert_eq!(run_cli(&cli), Some(EXIT_OK));
        assert!(!folder.exists());
    }

    #[test]
    fn backup_nunca_sobrescreve_outro() {
        let dir = TempDir::new().unwrap();
        let path = settings_file(&dir, b"{}");

        let first = create_backup(&path, b"um", 1_700_000_000).unwrap();
        let second = create_backup(&path, b"dois", 1_700_000_000).unwrap();

        assert_eq!(
            first,
            dir.path().join("settings.json.claudepet-backup-1700000000")
        );
        assert_eq!(
            second,
            dir.path()
                .join("settings.json.claudepet-backup-1700000000-1")
        );
        assert_eq!(fs::read(&first).unwrap(), b"um");
        assert_eq!(fs::read(&second).unwrap(), b"dois");
    }

    #[test]
    fn erros_de_linha_de_comando_saem_com_codigo_1() {
        let cases: [&[&str]; 9] = [
            &["--install-hooks", "--port", "80"],
            &["--install-hooks", "--port", "1023"],
            &["--install-hooks", "--port", "70000"],
            &["--install-hooks", "--port", "abc"],
            &["--install-hooks", "--port"],
            &["--install-hooks", "--foo"],
            &["--install-hooks", "--shell", "zsh"],
            &["--uninstall-hooks", "--port", "5000"],
            &["--install-hooks", "--uninstall-hooks"],
        ];
        for case in cases {
            assert_eq!(run_cli(&args(case)), Some(EXIT_USAGE), "{case:?}");
        }
    }

    #[test]
    fn argumentos_validos_viram_pedido() {
        assert_eq!(
            parse_args(&args(&["--install-hooks"])),
            Some(Ok(Request::Install {
                port: None,
                shell: ShellChoice::Auto,
                settings: None,
            }))
        );
        assert_eq!(
            parse_args(&args(&[
                "--install-hooks",
                "--port",
                "65535",
                "--settings",
                "x.json",
                "--shell",
                "powershell",
            ])),
            Some(Ok(Request::Install {
                port: Some(65535),
                shell: ShellChoice::Fixed(Shell::PowerShell),
                settings: Some(PathBuf::from("x.json")),
            }))
        );
        assert_eq!(
            parse_args(&args(&["--uninstall-hooks", "--settings", "x.json"])),
            Some(Ok(Request::Uninstall {
                settings: Some(PathBuf::from("x.json")),
            }))
        );
    }

    #[test]
    fn run_cli_devolve_none_para_outros_argumentos() {
        assert_eq!(run_cli(&[]), None);
        assert_eq!(run_cli(&args(&["--port", "5000"])), None);
        assert_eq!(run_cli(&args(&["qualquer-coisa"])), None);
    }

    #[test]
    fn run_cli_instala_remove_e_devolve_2_em_falha() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("settings.json");
        let settings = path.to_str().unwrap();

        let appdata = dir.path().join("appdata");
        let env = || fake_env(&[("APPDATA", appdata.display().to_string())]);
        let install = [
            "--install-hooks",
            "--settings",
            settings,
            "--port",
            "50000",
            "--shell",
            "bash",
        ];
        assert_eq!(run_cli_with_env(&args(&install), env()), Some(EXIT_OK));
        assert_eq!(
            pet_commands(&read_json(&path), "Stop"),
            [hook_command(50000, Shell::Bash)]
        );

        assert_eq!(
            run_cli_with_env(&args(&["--uninstall-hooks", "--settings", settings]), env()),
            Some(EXIT_OK)
        );
        assert_eq!(read_json(&path), json!({}));

        fs::write(&path, "não é json").unwrap();
        assert_eq!(run_cli_with_env(&args(&install), env()), Some(EXIT_FAILURE));
        assert_eq!(fs::read_to_string(&path).unwrap(), "não é json");
    }

    fn install_request(port: Option<u16>, settings: &Path) -> Request {
        Request::Install {
            port,
            shell: ShellChoice::Fixed(Shell::Bash),
            settings: Some(settings.to_path_buf()),
        }
    }

    #[test]
    fn install_grava_a_porta_no_config_sem_apagar_outras_chaves() {
        let dir = TempDir::new().unwrap();
        let path = settings_file(&dir, b"{}");
        let config = dir.path().join("ClaudePet").join("config.json");
        fs::create_dir_all(config.parent().unwrap()).unwrap();
        fs::write(&config, r#"{"tema":"escuro","porta":47823}"#).unwrap();
        let env = fake_env(&[("APPDATA", dir.path().display().to_string())]);

        let message = execute(install_request(Some(50000), &path), env).unwrap();

        let saved = read_json(&config);
        assert_eq!(saved["porta"], 50000);
        assert_eq!(saved["tema"], "escuro");
        assert!(message.contains("Porta gravada"), "{message}");
        assert!(
            message.ends_with(
                "Feche o ClaudePet pela bandeja (Sair) e abra de novo para usar a porta 50000."
            ),
            "{message}"
        );
    }

    /// Prepara um config.json (ou nenhum) e devolve o ambiente falso com o APPDATA dele.
    fn env_with_config(dir: &TempDir, contents: Option<&str>) -> impl Fn(&str) -> Option<String> {
        if let Some(contents) = contents {
            let config = dir.path().join("ClaudePet").join("config.json");
            fs::create_dir_all(config.parent().unwrap()).unwrap();
            fs::write(config, contents).unwrap();
        }
        fake_env(&[("APPDATA", dir.path().display().to_string())])
    }

    #[test]
    fn install_sem_porta_usa_a_do_config() {
        let dir = TempDir::new().unwrap();
        let path = settings_file(&dir, b"{}");
        let env = env_with_config(&dir, Some(r#"{"porta":50000}"#));

        let message = execute(install_request(None, &path), env).unwrap();

        assert!(message.contains("Porta 50000,"), "{message}");
        assert_eq!(
            pet_commands(&read_json(&path), "Stop"),
            [hook_command(50000, Shell::Bash)]
        );
        assert!(message.ends_with("Deixe o ClaudePet aberto."), "{message}");
        assert!(!message.contains("bandeja"), "{message}");
    }

    #[test]
    fn install_sem_porta_e_sem_config_valido_usa_a_padrao() {
        for contents in [
            None,
            Some("{ quebrado"),
            Some(r#"{"porta":80}"#),
            Some("{}"),
        ] {
            let dir = TempDir::new().unwrap();
            let path = settings_file(&dir, b"{}");
            let env = env_with_config(&dir, contents);

            let message = execute(install_request(None, &path), env).unwrap();

            assert!(message.contains("Porta 47823,"), "{contents:?}: {message}");
            assert_eq!(
                pet_commands(&read_json(&path), "Stop"),
                [hook_command(DEFAULT_PORT, Shell::Bash)],
                "{contents:?}"
            );
        }
    }

    #[test]
    fn install_com_a_mesma_porta_do_app_nao_pede_para_fechar_o_app() {
        let dir = TempDir::new().unwrap();
        let path = settings_file(&dir, b"{}");
        let env = env_with_config(&dir, Some(r#"{"porta":50000}"#));

        let message = execute(install_request(Some(50000), &path), env).unwrap();

        assert!(message.ends_with("Deixe o ClaudePet aberto."), "{message}");
    }

    #[test]
    fn install_sem_config_com_porta_diferente_da_padrao_pede_para_reabrir_o_app() {
        let dir = TempDir::new().unwrap();
        let path = settings_file(&dir, b"{}");
        let env = env_with_config(&dir, None);

        let message = execute(install_request(Some(50000), &path), env).unwrap();

        assert!(message.contains("Sair) e abra de novo"), "{message}");
    }

    #[test]
    fn next_steps_depende_de_a_porta_ter_mudado() {
        assert_eq!(
            next_steps(47823, 47823),
            "Reabra as sessões do Claude Code. Deixe o ClaudePet aberto."
        );
        assert_eq!(
            next_steps(47900, 47823),
            "Reabra as sessões do Claude Code. Feche o ClaudePet pela bandeja (Sair) e abra de \
             novo para usar a porta 47900."
        );
    }

    #[test]
    fn install_com_config_invalido_instala_mas_nao_sobrescreve_e_avisa() {
        let dir = TempDir::new().unwrap();
        let path = settings_file(&dir, b"{}");
        let config = dir.path().join("ClaudePet").join("config.json");
        fs::create_dir_all(config.parent().unwrap()).unwrap();
        fs::write(&config, "{ quebrado").unwrap();
        let env = fake_env(&[("APPDATA", dir.path().display().to_string())]);

        let message = execute(install_request(Some(50000), &path), env).unwrap();

        assert_eq!(fs::read_to_string(&config).unwrap(), "{ quebrado");
        assert!(message.contains("Aviso: não alterei"), "{message}");
        assert!(message.contains("o app abre na porta 47823"), "{message}");
        assert_eq!(
            pet_commands(&read_json(&path), "Stop"),
            [hook_command(50000, Shell::Bash)]
        );
    }

    #[test]
    fn install_sem_appdata_instala_e_avisa_como_configurar_a_porta() {
        let dir = TempDir::new().unwrap();
        let path = settings_file(&dir, b"{}");

        let message = execute(install_request(Some(50000), &path), fake_env(&[])).unwrap();

        assert!(message.contains("Aviso: a variável APPDATA"), "{message}");
        assert!(message.contains("\"porta\": 50000"), "{message}");
        assert!(message.contains(REOPEN_SESSIONS), "{message}");
    }

    #[test]
    fn help_mostra_o_uso_e_sai_com_0() {
        for flag in ["--help", "-h"] {
            assert_eq!(
                parse_args(&args(&[flag])),
                Some(Ok(Request::Help)),
                "{flag}"
            );
            assert_eq!(run_cli(&args(&[flag])), Some(EXIT_OK), "{flag}");
        }
        assert_eq!(
            parse_args(&args(&["--install-hooks", "--port", "abc", "-h"])),
            Some(Ok(Request::Help))
        );
        assert_eq!(execute(Request::Help, fake_env(&[])).unwrap(), USAGE);
        assert!(USAGE.contains("--install-hooks"));
    }

    #[test]
    fn link_simbolico_e_seguido_ate_o_arquivo_real() {
        let link = Path::new("pasta/.claude/settings.json");
        let real = PathBuf::from("dotfiles/settings.json");
        let canonical = |path: &Path| {
            assert_eq!(path, link);
            Ok(real.clone())
        };

        let resolved = resolve_symlink_with(link, |_| Ok(true), canonical).unwrap();

        assert_eq!(resolved, real);
    }

    #[test]
    fn arquivo_comum_ou_inexistente_volta_como_veio() {
        let path = Path::new("pasta/settings.json");
        let never = |_: &Path| -> io::Result<PathBuf> { panic!("não era para seguir o caminho") };

        assert_eq!(
            resolve_symlink_with(path, |_| Ok(false), never).unwrap(),
            path
        );
    }

    #[test]
    fn link_quebrado_ou_erro_de_leitura_vira_erro_de_leitura() {
        let path = Path::new("pasta/settings.json");
        let broken = |_: &Path| Err(io::Error::from(io::ErrorKind::NotFound));
        let denied = |_: &Path| Err(io::Error::from(io::ErrorKind::PermissionDenied));
        let never = |_: &Path| -> io::Result<PathBuf> { panic!("não era para seguir o caminho") };

        let broken_link = resolve_symlink_with(path, |_| Ok(true), broken).unwrap_err();
        let unreadable = resolve_symlink_with(path, denied, never).unwrap_err();

        assert!(
            matches!(broken_link, HooksError::Read { .. }),
            "{broken_link:?}"
        );
        assert!(
            matches!(unreadable, HooksError::Read { .. }),
            "{unreadable:?}"
        );
        assert!(broken_link.to_string().contains("Nada foi alterado"));
    }

    #[test]
    fn is_symlink_distingue_arquivo_comum_e_inexistente() {
        let dir = TempDir::new().unwrap();
        let file = settings_file(&dir, b"{}");

        assert!(!is_symlink(&file).unwrap());
        assert!(!is_symlink(&dir.path().join("nao-existe.json")).unwrap());
    }

    /// Cria um link simbólico; falha o teste se o sistema não deixar.
    fn symlink_file(target: &Path, link: &Path) {
        #[cfg(windows)]
        let result = std::os::windows::fs::symlink_file(target, link);
        #[cfg(unix)]
        let result = std::os::unix::fs::symlink(target, link);
        result.expect("não foi possível criar o link simbólico");
    }

    #[test]
    #[ignore = "cria link simbólico: no Windows exige o modo desenvolvedor ou administrador (rode com --ignored)"]
    fn settings_que_e_link_simbolico_altera_o_arquivo_real() {
        let dir = TempDir::new().unwrap();
        let real_dir = dir.path().join("dotfiles");
        let link_dir = dir.path().join(".claude");
        fs::create_dir_all(&real_dir).unwrap();
        fs::create_dir_all(&link_dir).unwrap();
        let real = real_dir.join("settings.json");
        let original = pretty(&user_settings());
        fs::write(&real, &original).unwrap();
        let link = link_dir.join("settings.json");
        symlink_file(&real, &link);

        install_in_file(&link, DEFAULT_PORT, Shell::Bash).unwrap();

        assert!(fs::symlink_metadata(&link)
            .unwrap()
            .file_type()
            .is_symlink());
        assert_eq!(file_names(&link_dir), ["settings.json"]);
        assert_eq!(pet_commands(&read_json(&real), "Stop").len(), 1);
        let backups = backups_in(&real_dir);
        assert_eq!(backups.len(), 1);
        assert_eq!(fs::read(&backups[0]).unwrap(), original);

        uninstall_from_file(&link).unwrap();

        assert!(fs::symlink_metadata(&link)
            .unwrap()
            .file_type()
            .is_symlink());
        assert_eq!(read_json(&real), user_settings());
    }

    #[test]
    #[ignore = "cria link simbólico: no Windows exige o modo desenvolvedor ou administrador (rode com --ignored)"]
    fn link_simbolico_quebrado_aborta_sem_trocar_o_link() {
        let dir = TempDir::new().unwrap();
        let link = dir.path().join("settings.json");
        symlink_file(&dir.path().join("sumiu.json"), &link);

        let error = install_in_file(&link, DEFAULT_PORT, Shell::Bash).unwrap_err();

        assert!(matches!(error, HooksError::Read { .. }), "{error:?}");
        assert!(fs::symlink_metadata(&link)
            .unwrap()
            .file_type()
            .is_symlink());
    }

    #[test]
    fn comando_bash_ignora_proxy_e_powershell_nao_usa_proxy_em_nenhuma_versao() {
        assert!(hook_command(5000, Shell::Bash).contains("--noproxy '*'"));
        let powershell = hook_command(5000, Shell::PowerShell);
        assert!(powershell.contains(
            "if ($PSVersionTable.PSVersion.Major -ge 6) { $request.NoProxy = $true } \
             else { [System.Net.WebRequest]::DefaultWebProxy = $null }"
        ));
    }

    #[test]
    fn detecta_shell_com_ambiente_falso() {
        let root = PathBuf::from("falso");
        let none: [PathBuf; 0] = [];
        assert_eq!(
            detect_shell(fake_env(&[]), fake_files(&none)),
            Shell::PowerShell
        );

        let custom = root.join("meu-bash.exe");
        let custom_env = [("CLAUDE_CODE_GIT_BASH_PATH", custom.display().to_string())];
        assert_eq!(
            detect_shell(fake_env(&custom_env), fake_files(&none)),
            Shell::PowerShell
        );
        assert_eq!(
            detect_shell(fake_env(&custom_env), fake_files(&[custom])),
            Shell::Bash
        );

        let git_root = root.join("Ferramentas").join("Git");
        let path_var = std::env::join_paths([root.join("outra"), git_root.join("cmd")])
            .unwrap()
            .into_string()
            .unwrap();
        let path_env = [("PATH", path_var)];
        let git_files = [
            git_root.join("cmd").join("git.exe"),
            git_root.join("bin").join("bash.exe"),
        ];
        assert_eq!(
            detect_shell(fake_env(&path_env), fake_files(&git_files)),
            Shell::Bash
        );
        assert_eq!(
            detect_shell(fake_env(&path_env), fake_files(&git_files[..1])),
            Shell::PowerShell
        );

        let standard_places = [
            ("ProgramFiles", root.join("PF"), root.join("PF").join("Git")),
            (
                "ProgramFiles(x86)",
                root.join("PF86"),
                root.join("PF86").join("Git"),
            ),
            (
                "LOCALAPPDATA",
                root.join("LAD"),
                root.join("LAD").join("Programs").join("Git"),
            ),
        ];
        for (name, base, git) in standard_places {
            let env = [(name, base.display().to_string())];
            let bash = git.join("bin").join("bash.exe");
            assert_eq!(
                detect_shell(fake_env(&env), fake_files(&[bash])),
                Shell::Bash,
                "{name}"
            );
            assert_eq!(
                detect_shell(fake_env(&env), fake_files(&none)),
                Shell::PowerShell,
                "{name}"
            );
        }
    }

    #[test]
    fn caminho_padrao_segue_a_ordem_das_variaveis() {
        let all = [
            ("CLAUDE_CONFIG_DIR", "cfg".to_owned()),
            ("USERPROFILE", "perfil".to_owned()),
            ("HOME", "casa".to_owned()),
        ];
        assert_eq!(
            default_settings_path(fake_env(&all)),
            Some(PathBuf::from("cfg").join("settings.json"))
        );
        assert_eq!(
            default_settings_path(fake_env(&all[1..])),
            Some(
                PathBuf::from("perfil")
                    .join(".claude")
                    .join("settings.json")
            )
        );
        assert_eq!(
            default_settings_path(fake_env(&all[2..])),
            Some(PathBuf::from("casa").join(".claude").join("settings.json"))
        );
        assert_eq!(default_settings_path(fake_env(&[])), None);
    }

    #[test]
    fn reinstalar_instala_e_o_balao_nao_tem_caminho_nem_jargao() {
        let dir = TempDir::new().unwrap();
        let original = pretty(&user_settings());
        let path = settings_file(&dir, &original);

        let first = reinstall_at(&path, 47900, Shell::Bash).unwrap();
        let second = reinstall_at(&path, 47900, Shell::Bash).unwrap();

        assert_eq!(first, REINSTALL_DONE);
        assert_eq!(second, REINSTALL_DONE);
        let settings = read_json(&path);
        assert_eq!(settings["model"], "opus");
        assert!(pet_commands(&settings, "Stop")[0].contains("127.0.0.1:47900"));
        assert_eq!(backups_in(dir.path()).len(), 1);
    }

    #[test]
    fn reinstalar_com_json_invalido_nao_altera_e_diz_o_que_fazer() {
        let dir = TempDir::new().unwrap();
        let path = settings_file(&dir, b"{ \"hooks\": ");

        let error = reinstall_at(&path, 47900, Shell::Bash).unwrap_err();

        assert_eq!(error, REINSTALL_FAILED);
        assert!(
            !error.contains(".json") && !error.contains("hook"),
            "{error}"
        );
        assert_eq!(fs::read(&path).unwrap(), b"{ \"hooks\": ");
        assert!(backups_in(dir.path()).is_empty());
    }
}
