//! Configuração do app em `%APPDATA%\ClaudePet\config.json`: hoje só a porta do servidor local.
//!
//! O arquivo é do usuário e pode ter outras chaves, então a gravação mescla e nunca sobrescreve
//! um JSON inválido. A leitura e a mesclagem são puras; só `load_port` e `save_port` fazem E/S,
//! e ambas recebem o caminho (os testes usam pasta temporária, nunca o `%APPDATA%` real).

use std::fmt;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use serde_json::{Map, Value};

use crate::DEFAULT_PORT;

const APP_DIR: &str = "ClaudePet";
const FILE_NAME: &str = "config.json";
const PORT_KEY: &str = "porta";
const UTF8_BOM: char = '\u{feff}';

/// Menor porta aceita: abaixo disso são portas reservadas do sistema.
pub const MIN_PORT: u16 = 1024;

/// Problema ao ler ou gravar o config.json. As mensagens dizem o que fazer e nunca mostram
/// o conteúdo do arquivo.
#[derive(Debug)]
pub enum ConfigError {
    InvalidJson { line: usize, column: usize },
    NotObject,
    MissingPort,
    InvalidPort,
    Read(io::Error),
    Write(io::Error),
}

impl fmt::Display for ConfigError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            ConfigError::InvalidJson { line, column } => write!(
                f,
                "não é um JSON válido (linha {line}, coluna {column}). Corrija o arquivo ou apague-o"
            ),
            ConfigError::NotObject => write!(
                f,
                "o conteúdo precisa ser um objeto JSON ({{ \"{PORT_KEY}\": {DEFAULT_PORT} }}). \
                 Corrija o arquivo ou apague-o"
            ),
            ConfigError::MissingPort => write!(f, "falta a chave \"{PORT_KEY}\""),
            ConfigError::InvalidPort => write!(
                f,
                "\"{PORT_KEY}\" precisa ser um número inteiro entre {MIN_PORT} e {}",
                u16::MAX
            ),
            ConfigError::Read(source) => write!(f, "não foi possível ler: {source}"),
            ConfigError::Write(source) => write!(
                f,
                "não foi possível gravar: {source}. Verifique a permissão de escrita na pasta"
            ),
        }
    }
}

impl std::error::Error for ConfigError {}

/// Aceita só números inteiros na faixa permitida; o resto nunca vira porta.
pub fn valid_port(value: u64) -> Option<u16> {
    u16::try_from(value).ok().filter(|port| *port >= MIN_PORT)
}

/// Lê a porta do texto do config.json.
pub fn parse_port(text: &str) -> Result<u16, ConfigError> {
    parse_object(text)?
        .get(PORT_KEY)
        .ok_or(ConfigError::MissingPort)?
        .as_u64()
        .and_then(valid_port)
        .ok_or(ConfigError::InvalidPort)
}

fn parse_object(text: &str) -> Result<Map<String, Value>, ConfigError> {
    match serde_json::from_str(text.trim_start_matches(UTF8_BOM)) {
        Ok(Value::Object(object)) => Ok(object),
        Ok(_) => Err(ConfigError::NotObject),
        Err(error) => Err(ConfigError::InvalidJson {
            line: error.line(),
            column: error.column(),
        }),
    }
}

/// `%APPDATA%\ClaudePet\config.json`, ou `None` se `APPDATA` não existe.
pub fn config_path(env: impl Fn(&str) -> Option<String>) -> Option<PathBuf> {
    env("APPDATA").map(|dir| PathBuf::from(dir).join(APP_DIR).join(FILE_NAME))
}

/// Variável de ambiente do processo; vazia conta como ausente.
pub fn process_env(name: &str) -> Option<String> {
    std::env::var(name).ok().filter(|value| !value.is_empty())
}

/// Porta configurada pelo usuário, ou a padrão (com log dizendo o motivo) quando o arquivo
/// não existe ou não serve.
pub fn configured_port(env: impl Fn(&str) -> Option<String>) -> u16 {
    match config_path(env) {
        Some(path) => load_port(&path),
        None => {
            eprintln!(
                "[config] A variável APPDATA está vazia; usando a porta padrão {DEFAULT_PORT}."
            );
            DEFAULT_PORT
        }
    }
}

/// Porta gravada no config.json, sem log: `None` se o arquivo não existe ou não serve. Quem
/// chama já avisa o usuário do problema (o instalador, ao tentar gravar a porta nova).
pub fn saved_port(path: &Path) -> Option<u16> {
    read_port(path).ok().flatten()
}

/// `Ok(None)` quando o arquivo não existe.
fn read_port(path: &Path) -> Result<Option<u16>, ConfigError> {
    read_text(path).and_then(|text| text.as_deref().map(parse_port).transpose())
}

fn load_port(path: &Path) -> u16 {
    match read_port(path) {
        Ok(Some(port)) => port,
        Ok(None) => {
            eprintln!(
                "[config] {} não existe; usando a porta padrão {DEFAULT_PORT}.",
                path.display()
            );
            DEFAULT_PORT
        }
        Err(error) => {
            eprintln!(
                "[config] {}: {error}. Usando a porta padrão {DEFAULT_PORT}.",
                path.display()
            );
            DEFAULT_PORT
        }
    }
}

/// Grava a porta no config.json, mantendo as outras chaves. Com o arquivo inválido, não grava
/// nada. Se a porta já é essa, não reescreve o arquivo.
pub fn save_port(path: &Path, port: u16) -> Result<(), ConfigError> {
    let mut object = match read_text(path)? {
        Some(text) => parse_object(&text)?,
        None => Map::new(),
    };
    if object.get(PORT_KEY).and_then(Value::as_u64) == Some(u64::from(port)) {
        return Ok(());
    }
    object.insert(PORT_KEY.to_owned(), port.into());
    write_object(path, object)
}

fn read_text(path: &Path) -> Result<Option<String>, ConfigError> {
    match fs::read_to_string(path) {
        Ok(text) => Ok(Some(text)),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(ConfigError::Read(error)),
    }
}

fn write_object(path: &Path, object: Map<String, Value>) -> Result<(), ConfigError> {
    let mut text = serde_json::to_string_pretty(&Value::Object(object))
        .map_err(|error| ConfigError::Write(error.into()))?;
    text.push('\n');
    if let Some(dir) = path.parent().filter(|dir| !dir.as_os_str().is_empty()) {
        fs::create_dir_all(dir).map_err(ConfigError::Write)?;
    }
    fs::write(path, text).map_err(ConfigError::Write)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    fn config_in(dir: &TempDir, contents: &str) -> PathBuf {
        let path = dir.path().join(FILE_NAME);
        fs::write(&path, contents).unwrap();
        path
    }

    #[test]
    fn parse_port_aceita_portas_validas() {
        assert_eq!(parse_port(r#"{ "porta": 47900 }"#).unwrap(), 47900);
        assert_eq!(parse_port(r#"{"porta":1024}"#).unwrap(), 1024);
        assert_eq!(parse_port(r#"{"porta":65535}"#).unwrap(), 65535);
        assert_eq!(parse_port(r#"{"x":1,"porta":5000}"#).unwrap(), 5000);
        assert_eq!(parse_port("\u{feff}{\"porta\":5000}").unwrap(), 5000);
    }

    #[test]
    fn parse_port_recusa_valores_fora_da_faixa_ou_do_tipo() {
        for text in [
            r#"{"porta":1023}"#,
            r#"{"porta":0}"#,
            r#"{"porta":65536}"#,
            r#"{"porta":-5000}"#,
            r#"{"porta":5000.5}"#,
            r#"{"porta":"5000"}"#,
            r#"{"porta":null}"#,
            r#"{"porta":99999999999999999999}"#,
        ] {
            assert!(
                matches!(parse_port(text), Err(ConfigError::InvalidPort)),
                "{text}"
            );
        }
    }

    #[test]
    fn parse_port_recusa_formato_inesperado() {
        assert!(matches!(parse_port("{}"), Err(ConfigError::MissingPort)));
        assert!(matches!(parse_port("[5000]"), Err(ConfigError::NotObject)));
        assert!(matches!(
            parse_port("{ porta: 5000 }"),
            Err(ConfigError::InvalidJson { line: 1, .. })
        ));
        assert!(matches!(
            parse_port(""),
            Err(ConfigError::InvalidJson { .. })
        ));
    }

    #[test]
    fn valid_port_respeita_a_faixa() {
        assert_eq!(valid_port(1023), None);
        assert_eq!(valid_port(1024), Some(1024));
        assert_eq!(valid_port(65535), Some(65535));
        assert_eq!(valid_port(65536), None);
    }

    #[test]
    fn config_path_usa_appdata() {
        let env = |name: &str| (name == "APPDATA").then(|| "dados".to_owned());
        assert_eq!(
            config_path(env),
            Some(PathBuf::from("dados").join("ClaudePet").join("config.json"))
        );
        assert_eq!(config_path(|_| None), None);
    }

    #[test]
    fn load_port_cai_no_padrao_quando_ausente_ou_invalido() {
        let dir = TempDir::new().unwrap();
        assert_eq!(load_port(&dir.path().join("nao-existe.json")), DEFAULT_PORT);
        for contents in ["{", "{}", r#"{"porta":80}"#, "[1]"] {
            let path = config_in(&dir, contents);
            assert_eq!(load_port(&path), DEFAULT_PORT, "{contents}");
        }
        // Um diretório no lugar do arquivo é erro de leitura, também tratado.
        assert_eq!(load_port(dir.path()), DEFAULT_PORT);
    }

    #[test]
    fn load_port_le_a_porta_do_arquivo() {
        let dir = TempDir::new().unwrap();
        let path = config_in(&dir, r#"{"porta":47900}"#);
        assert_eq!(load_port(&path), 47900);
    }

    #[test]
    fn saved_port_so_devolve_porta_valida() {
        let dir = TempDir::new().unwrap();
        assert_eq!(saved_port(&dir.path().join("nao-existe.json")), None);
        for contents in ["{", "{}", r#"{"porta":80}"#, "[1]"] {
            assert_eq!(saved_port(&config_in(&dir, contents)), None, "{contents}");
        }
        assert_eq!(
            saved_port(&config_in(&dir, r#"{"porta":47900}"#)),
            Some(47900)
        );
    }

    #[test]
    fn save_port_cria_pasta_e_arquivo() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("ClaudePet").join(FILE_NAME);

        save_port(&path, 47900).unwrap();

        assert_eq!(load_port(&path), 47900);
        assert!(fs::read_to_string(&path).unwrap().ends_with("}\n"));
    }

    #[test]
    fn save_port_mescla_sem_apagar_outras_chaves() {
        let dir = TempDir::new().unwrap();
        let path = config_in(&dir, r#"{"tema":"escuro","porta":47823,"extra":[1,2]}"#);

        save_port(&path, 50000).unwrap();

        let saved: Value = serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
        let keys: Vec<&str> = saved
            .as_object()
            .unwrap()
            .keys()
            .map(String::as_str)
            .collect();
        assert_eq!(keys, ["tema", "porta", "extra"]);
        assert_eq!(saved["porta"], 50000);
        assert_eq!(saved["tema"], "escuro");
        assert_eq!(saved["extra"], serde_json::json!([1, 2]));
    }

    #[test]
    fn save_port_acrescenta_a_chave_quando_falta() {
        let dir = TempDir::new().unwrap();
        let path = config_in(&dir, r#"{"tema":"escuro"}"#);

        save_port(&path, 50000).unwrap();

        let saved: Value = serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
        assert_eq!(saved["tema"], "escuro");
        assert_eq!(saved["porta"], 50000);
    }

    #[test]
    fn save_port_nao_sobrescreve_json_invalido_nem_de_outro_formato() {
        let dir = TempDir::new().unwrap();
        for contents in ["{ \"tema\": ", "", "[1, 2]", "42"] {
            let path = config_in(&dir, contents);

            let error = save_port(&path, 50000).unwrap_err();

            assert!(
                matches!(
                    error,
                    ConfigError::InvalidJson { .. } | ConfigError::NotObject
                ),
                "{contents}: {error:?}"
            );
            assert!(error.to_string().contains("apague"), "{error}");
            assert_eq!(fs::read_to_string(&path).unwrap(), contents);
        }
    }

    #[test]
    fn save_port_com_a_mesma_porta_nao_reescreve() {
        let dir = TempDir::new().unwrap();
        let original = r#"{"porta":50000,   "x":1}"#;
        let path = config_in(&dir, original);

        save_port(&path, 50000).unwrap();

        assert_eq!(fs::read_to_string(&path).unwrap(), original);
    }
}
