//! Log do app em `%APPDATA%\ClaudePet\claudepet.log` (no release não há console: o `eprintln!`
//! não iria para lugar nenhum). Uma linha por registro: data e hora local, nível, área e mensagem.
//!
//! Privacidade: quem registra nunca passa o conteúdo do settings.json nem os payloads dos eventos
//! (comandos e prompts podem ter segredos); aqui ainda se troca a pasta do usuário por
//! `%USERPROFILE%` e se juntam as quebras de linha (um registro nunca vira várias linhas).
//! Acima de [`MAX_BYTES`] o arquivo vira `claudepet.log.old` (só um antigo fica).
//!
//! Sem [`init`] (testes e antes da partida), os registros vão só para o stderr. Em debug vão para o
//! stderr também com o log ligado.

use std::fmt;
use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock, PoisonError};

use crate::win32;

pub const LOG_FILE: &str = "claudepet.log";
const OLD_SUFFIX: &str = ".old";
/// Tamanho a partir do qual o log é trocado por um novo.
pub const MAX_BYTES: u64 = 256 * 1024;
const HOME_PLACEHOLDER: &str = "%USERPROFILE%";

/// Registra um erro: `log_error!("area", "texto {x}")`.
macro_rules! log_error {
    ($area:literal, $($arg:tt)+) => {
        $crate::app_log::write($crate::app_log::Level::Error, $area, format_args!($($arg)+))
    };
}

/// Registra um fato útil para entender um problema depois (porta, reinstalação dos hooks).
macro_rules! log_info {
    ($area:literal, $($arg:tt)+) => {
        $crate::app_log::write($crate::app_log::Level::Info, $area, format_args!($($arg)+))
    };
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Level {
    Error,
    Info,
}

impl Level {
    fn label(self) -> &'static str {
        match self {
            Level::Error => "ERRO",
            Level::Info => "INFO",
        }
    }
}

/// Data e hora local de um registro.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Timestamp {
    pub year: u16,
    pub month: u16,
    pub day: u16,
    pub hour: u16,
    pub minute: u16,
    pub second: u16,
}

impl fmt::Display for Timestamp {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(
            f,
            "{:04}-{:02}-{:02} {:02}:{:02}:{:02}",
            self.year, self.month, self.day, self.hour, self.minute, self.second
        )
    }
}

/// O arquivo de log e as regras dele (tamanho máximo e pasta do usuário a esconder).
#[derive(Debug)]
pub struct LogFile {
    path: PathBuf,
    max_bytes: u64,
    home: Option<String>,
}

impl LogFile {
    /// `dir`: a pasta do app; `home`: a pasta do usuário (USERPROFILE), trocada nas mensagens.
    pub fn new(dir: &Path, max_bytes: u64, home: Option<String>) -> Self {
        Self {
            path: dir.join(LOG_FILE),
            max_bytes,
            home: home.filter(|home| !home.is_empty()),
        }
    }

    /// Acrescenta um registro (cria a pasta se preciso; troca o arquivo se já passou do limite).
    pub fn append(
        &self,
        timestamp: Timestamp,
        level: Level,
        area: &str,
        message: &str,
    ) -> io::Result<()> {
        if let Some(dir) = self.path.parent() {
            fs::create_dir_all(dir)?;
        }
        self.rotate_if_full()?;
        let line = format_line(timestamp, level, area, message, self.home.as_deref());
        OpenOptions::new()
            .create(true)
            .append(true)
            .open(&self.path)?
            .write_all(line.as_bytes())
    }

    fn rotate_if_full(&self) -> io::Result<()> {
        match fs::metadata(&self.path) {
            Ok(meta) if meta.len() >= self.max_bytes => {
                // No Windows o rename substitui o `.old` anterior.
                fs::rename(&self.path, self.old_path())
            }
            Ok(_) => Ok(()),
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
            Err(error) => Err(error),
        }
    }

    fn old_path(&self) -> PathBuf {
        let mut name = self.path.as_os_str().to_owned();
        name.push(OLD_SUFFIX);
        PathBuf::from(name)
    }
}

/// Uma linha do log, terminada em CRLF (o arquivo é aberto no Bloco de Notas).
pub fn format_line(
    timestamp: Timestamp,
    level: Level,
    area: &str,
    message: &str,
    home: Option<&str>,
) -> String {
    format!(
        "{timestamp} {} [{area}] {}\r\n",
        level.label(),
        sanitize(message, home)
    )
}

/// Junta as quebras de linha e troca a pasta do usuário (sem diferenciar maiúsculas, como o
/// Windows) por `%USERPROFILE%`.
fn sanitize(message: &str, home: Option<&str>) -> String {
    let single_line: String = message
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect();
    match home.filter(|home| !home.is_empty()) {
        Some(home) => replace_ignoring_ascii_case(&single_line, home, HOME_PLACEHOLDER),
        None => single_line,
    }
}

fn replace_ignoring_ascii_case(text: &str, needle: &str, replacement: &str) -> String {
    // `to_ascii_lowercase` não muda o tamanho em bytes, então os índices valem no texto original.
    let lower_text = text.to_ascii_lowercase();
    let lower_needle = needle.to_ascii_lowercase();
    let mut result = String::with_capacity(text.len());
    let mut rest = 0;
    while let Some(found) = lower_text[rest..].find(&lower_needle) {
        let start = rest + found;
        result.push_str(&text[rest..start]);
        result.push_str(replacement);
        rest = start + needle.len();
    }
    result.push_str(&text[rest..]);
    result
}

static LOG: OnceLock<Mutex<LogFile>> = OnceLock::new();

/// Liga o log em arquivo. `dir` `None` (sem APPDATA): só stderr.
pub fn init(dir: Option<PathBuf>, home: Option<String>) {
    if let Some(dir) = dir {
        // Uma segunda chamada não troca o arquivo em uso.
        let _ = LOG.set(Mutex::new(LogFile::new(&dir, MAX_BYTES, home)));
    }
}

/// Grava só no arquivo (para quem já mostrou a mensagem no console, como a linha de comando).
pub fn record(level: Level, area: &str, message: &str) -> bool {
    let Some(log) = LOG.get() else {
        return false;
    };
    let log = log.lock().unwrap_or_else(PoisonError::into_inner);
    match log.append(win32::local_time(), level, area, message) {
        Ok(()) => true,
        Err(error) => {
            eprintln!("[log] Não consegui gravar o log: {error}");
            false
        }
    }
}

/// Usado pelas macros [`log_error!`] e [`log_info!`].
pub fn write(level: Level, area: &str, args: fmt::Arguments<'_>) {
    let message = args.to_string();
    let saved = record(level, area, &message);
    if !saved || cfg!(debug_assertions) {
        eprintln!("[{area}] {message}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    const WHEN: Timestamp = Timestamp {
        year: 2026,
        month: 12,
        day: 21,
        hour: 9,
        minute: 5,
        second: 7,
    };

    #[test]
    fn linha_tem_data_nivel_area_e_mensagem() {
        assert_eq!(
            format_line(WHEN, Level::Error, "server", "porta ocupada", None),
            "2026-12-21 09:05:07 ERRO [server] porta ocupada\r\n"
        );
        assert_eq!(
            format_line(WHEN, Level::Info, "hooks", "ok", None),
            "2026-12-21 09:05:07 INFO [hooks] ok\r\n"
        );
    }

    #[test]
    fn pasta_do_usuario_vira_variavel_sem_diferenciar_maiusculas() {
        let home = Some(r"C:\Users\Fulano");
        assert_eq!(
            sanitize(
                r"falha em c:\users\fulano\.claude\settings.json e C:\Users\Fulano\x",
                home
            ),
            r"falha em %USERPROFILE%\.claude\settings.json e %USERPROFILE%\x"
        );
        assert_eq!(sanitize("sem caminho", home), "sem caminho");
        assert_eq!(sanitize(r"C:\Users\Fulano", Some("")), r"C:\Users\Fulano");
    }

    #[test]
    fn quebras_de_linha_nao_criam_registros_falsos() {
        assert_eq!(
            sanitize("um\r\n2026-01-01 ERRO [x] falso\tfim", None),
            "um  2026-01-01 ERRO [x] falso fim"
        );
        assert_eq!(sanitize("acentuação ok", None), "acentuação ok");
    }

    #[test]
    fn grava_criando_a_pasta_e_acrescenta() {
        let dir = TempDir::new().unwrap();
        let app_dir = dir.path().join("ClaudePet");
        let log = LogFile::new(&app_dir, MAX_BYTES, Some(r"C:\Users\Fulano".into()));

        log.append(WHEN, Level::Error, "a", "um").unwrap();
        log.append(WHEN, Level::Info, "b", r"C:\Users\Fulano\dois")
            .unwrap();

        let text = fs::read_to_string(app_dir.join(LOG_FILE)).unwrap();
        assert_eq!(
            text,
            "2026-12-21 09:05:07 ERRO [a] um\r\n2026-12-21 09:05:07 INFO [b] %USERPROFILE%\\dois\r\n"
        );
    }

    #[test]
    fn acima_do_limite_troca_para_old_e_recomeca() {
        let dir = TempDir::new().unwrap();
        let log = LogFile::new(dir.path(), 64, None);
        let old = dir.path().join("claudepet.log.old");
        fs::write(&old, "antigo demais").unwrap();

        log.append(WHEN, Level::Error, "a", &"x".repeat(80))
            .unwrap();
        assert!(fs::read_to_string(&old).unwrap().contains("antigo"));

        log.append(WHEN, Level::Error, "a", "depois").unwrap();

        assert!(fs::read_to_string(&old).unwrap().contains(&"x".repeat(80)));
        let current = fs::read_to_string(dir.path().join(LOG_FILE)).unwrap();
        assert_eq!(current, "2026-12-21 09:05:07 ERRO [a] depois\r\n");
    }

    #[test]
    fn abaixo_do_limite_nao_troca() {
        let dir = TempDir::new().unwrap();
        let log = LogFile::new(dir.path(), MAX_BYTES, None);
        log.append(WHEN, Level::Error, "a", "um").unwrap();
        log.append(WHEN, Level::Error, "a", "dois").unwrap();
        assert!(!dir.path().join("claudepet.log.old").exists());
    }

    #[test]
    fn sem_init_nada_vai_para_arquivo() {
        assert!(!record(Level::Error, "teste", "só stderr"));
    }
}
