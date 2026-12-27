//! Configuração do app em `%APPDATA%\ClaudePet\config.json`: a porta do servidor local e as
//! preferências do mascote (personagem, cor, tamanho, canto, sono, andamento da tarefa, balão, não
//! perturbe, aniversário).
//!
//! O arquivo é do usuário e pode ter outras chaves, então a gravação mescla e nunca sobrescreve
//! um JSON inválido. Um valor inválido vale o padrão só daquela chave, e o arquivo só é reescrito
//! quando o usuário muda algo. A interpretação é pura; as funções de E/S recebem o caminho (os
//! testes usam pasta temporária, nunca o `%APPDATA%` real).

use std::fmt;
use std::fs::File;
use std::io::{self, Read};
use std::path::{Path, PathBuf};

use std::sync::{Mutex, PoisonError};

use serde::Serialize;
use serde_json::{json, Map, Value};

use crate::birthday::Birthday;
use crate::color::{BodyColor, DEFAULT_COLOR};
use crate::fs_atomic;
use crate::progress_style::{ProgressStyle, DEFAULT_PROGRESS};
use crate::skins;
use crate::window_pos::{Corner, Point};
use crate::DEFAULT_PORT;

const APP_DIR: &str = "ClaudePet";
const FILE_NAME: &str = "config.json";
const PORT_KEY: &str = "porta";
const CHARACTER_KEY: &str = "personagem";
const COLOR_KEY: &str = "cor";
const SCALE_KEY: &str = "escala";
const CORNER_KEY: &str = "canto";
const POSITION_KEY: &str = "posicao";
const SLEEP_KEY: &str = "minutosParaDormir";
const PROGRESS_KEY: &str = "andamento";
const BUBBLE_KEY: &str = "balao";
const DND_KEY: &str = "naoPerturbe";
const BIRTHDAY_KEY: &str = "aniversario";
const UTF8_BOM: char = '\u{feff}';
/// Maior config.json aceito (o do app tem poucas dezenas de bytes).
const MAX_FILE_BYTES: u64 = 64 * 1024;

/// Menor porta aceita: abaixo disso são portas reservadas do sistema.
pub const MIN_PORT: u16 = 1024;

/// Personagem padrão (e para onde o app volta se o configurado não abre).
pub const DEFAULT_CHARACTER: &str = "claude";
/// Tamanhos oferecidos no menu (multiplicam os pixels da arte).
pub const SCALES: [u8; 3] = [2, 3, 4];
/// Faixa aceita de minutos sem eventos até o mascote dormir.
pub const SLEEP_MINUTES: std::ops::RangeInclusive<u8> = 1..=30;

/// Uma gravação por vez: a thread do arrasto e o menu da bandeja podem salvar juntos, e cada um
/// lê, mescla e grava o arquivo inteiro.
static SAVE_LOCK: Mutex<()> = Mutex::new(());

/// Problema ao ler ou gravar o config.json. As mensagens dizem o que fazer e nunca mostram
/// o conteúdo do arquivo.
#[derive(Debug)]
pub enum ConfigError {
    InvalidJson { line: usize, column: usize },
    NotObject,
    MissingPort,
    InvalidPort,
    TooLarge,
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
            ConfigError::TooLarge => write!(
                f,
                "o arquivo passa de {} KB. Apague-o e escolha as opções de novo pela bandeja",
                MAX_FILE_BYTES / 1024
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

/// `%APPDATA%\ClaudePet`, ou `None` se `APPDATA` não existe.
pub fn app_data_dir(env: impl Fn(&str) -> Option<String>) -> Option<PathBuf> {
    env("APPDATA").map(|dir| PathBuf::from(dir).join(APP_DIR))
}

/// `%APPDATA%\ClaudePet\config.json`, ou `None` se `APPDATA` não existe.
pub fn config_path(env: impl Fn(&str) -> Option<String>) -> Option<PathBuf> {
    app_data_dir(env).map(|dir| dir.join(FILE_NAME))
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
            log_error!(
                "config",
                "A variável APPDATA está vazia; usando a porta padrão {DEFAULT_PORT}."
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
            log_info!(
                "config",
                "{} não existe; usando a porta padrão {DEFAULT_PORT}.",
                path.display()
            );
            DEFAULT_PORT
        }
        Err(error) => {
            log_error!(
                "config",
                "{}: {error}. Usando a porta padrão {DEFAULT_PORT}.",
                path.display()
            );
            DEFAULT_PORT
        }
    }
}

/// Grava a porta no config.json, mantendo as outras chaves. Com o arquivo inválido, não grava
/// nada. Se a porta já é essa, não reescreve o arquivo.
pub fn save_port(path: &Path, port: u16) -> Result<(), ConfigError> {
    save_patch(path, &[(PORT_KEY, port.into())])
}

/// Mescla as chaves no config.json, preservando as outras (inclusive as desconhecidas). Com o
/// arquivo inválido, não grava nada; se nada muda, não reescreve.
pub fn save_patch(path: &Path, patch: &[(&str, Value)]) -> Result<(), ConfigError> {
    let _one_writer = SAVE_LOCK.lock().unwrap_or_else(PoisonError::into_inner);
    let mut object = match read_text(path)? {
        Some(text) => parse_object(&text)?,
        None => Map::new(),
    };
    let changed = patch.iter().fold(false, |changed, (key, value)| {
        let previous = object.insert((*key).to_owned(), value.clone());
        changed || previous.as_ref() != Some(value)
    });
    if !changed {
        return Ok(());
    }
    write_object(path, object)
}

/// Marca `key` como `true`. Devolve `false` se já estava marcada.
pub fn mark_once(path: &Path, key: &str) -> Result<bool, ConfigError> {
    let marked = match read_text(path)? {
        Some(text) => parse_object(&text)?.get(key) == Some(&Value::Bool(true)),
        None => false,
    };
    if !marked {
        save_patch(path, &[(key, true.into())])?;
    }
    Ok(!marked)
}

/// Lê o arquivo com limite de tamanho: um config.json maior que isso não é do app.
fn read_text(path: &Path) -> Result<Option<String>, ConfigError> {
    let file = match File::open(path) {
        Ok(file) => file,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(ConfigError::Read(error)),
    };
    let mut text = String::new();
    file.take(MAX_FILE_BYTES + 1)
        .read_to_string(&mut text)
        .map_err(ConfigError::Read)?;
    if text.len() as u64 > MAX_FILE_BYTES {
        return Err(ConfigError::TooLarge);
    }
    Ok(Some(text))
}

fn write_object(path: &Path, object: Map<String, Value>) -> Result<(), ConfigError> {
    let mut text = serde_json::to_string_pretty(&Value::Object(object))
        .map_err(|error| ConfigError::Write(error.into()))?;
    text.push('\n');
    fs_atomic::write(path, text.as_bytes()).map_err(|error| {
        if let Some(temp) = &error.leftover_temp {
            log_error!(
                "config",
                "Sobrou o temporário {}; pode apagá-lo.",
                temp.display()
            );
        }
        ConfigError::Write(error.source)
    })
}

// ---------------------------------------------------------------------------------------------
// Preferências do mascote

/// Preferências enviadas ao frontend (`get_settings` e `settings-changed`). A `posicao` fica só
/// no Rust: o frontend não posiciona a janela.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub personagem: String,
    pub cor: BodyColor,
    pub escala: u8,
    /// `None`: posição livre (a janela fica em `posicao`).
    pub canto: Option<Corner>,
    /// Canto superior esquerdo da janela, em pixels físicos.
    #[serde(skip)]
    pub posicao: Option<Point>,
    pub minutos_para_dormir: u8,
    /// Como mostrar o andamento da tarefa.
    pub andamento: ProgressStyle,
    pub balao: bool,
    pub nao_perturbe: bool,
    /// Aniversário do dono; `None`: não escolhido.
    pub aniversario: Option<Birthday>,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            personagem: DEFAULT_CHARACTER.to_owned(),
            cor: DEFAULT_COLOR,
            escala: 3,
            canto: Some(crate::window_pos::DEFAULT_CORNER),
            posicao: None,
            minutos_para_dormir: 5,
            andamento: DEFAULT_PROGRESS,
            balao: true,
            nao_perturbe: false,
            aniversario: None,
        }
    }
}

/// Uma mudança feita pelo usuário (menu ou arrasto): vale na memória e vai para o arquivo.
#[derive(Debug, Clone, PartialEq)]
pub enum Change {
    Character(String),
    Color(BodyColor),
    Scale(u8),
    /// Pelo menu: troca só o canto (a posição salva continua escolhendo o monitor).
    Corner(Corner),
    SleepMinutes(u8),
    Progress(ProgressStyle),
    Bubble(bool),
    DoNotDisturb(bool),
    Birthday(Option<Birthday>),
    /// Ao soltar a janela: canto em que grudou (ou `None`) e a posição final.
    Dropped {
        corner: Option<Corner>,
        position: Point,
    },
}

impl Change {
    pub fn apply(&self, settings: &mut Settings) {
        match self {
            Change::Character(name) => settings.personagem.clone_from(name),
            Change::Color(color) => settings.cor = *color,
            Change::Scale(scale) => settings.escala = *scale,
            Change::Corner(corner) => settings.canto = Some(*corner),
            Change::SleepMinutes(minutes) => settings.minutos_para_dormir = *minutes,
            Change::Progress(style) => settings.andamento = *style,
            Change::Bubble(on) => settings.balao = *on,
            Change::DoNotDisturb(on) => settings.nao_perturbe = *on,
            Change::Birthday(birthday) => settings.aniversario = *birthday,
            Change::Dropped { corner, position } => {
                settings.canto = *corner;
                settings.posicao = Some(*position);
            }
        }
    }

    /// Chaves do config.json que esta mudança grava.
    pub fn patch(&self) -> Vec<(&'static str, Value)> {
        match self {
            Change::Character(name) => vec![(CHARACTER_KEY, json!(name))],
            Change::Color(color) => vec![(COLOR_KEY, json!(color))],
            Change::Scale(scale) => vec![(SCALE_KEY, json!(scale))],
            Change::Corner(corner) => vec![(CORNER_KEY, json!(corner.key()))],
            Change::SleepMinutes(minutes) => vec![(SLEEP_KEY, json!(minutes))],
            Change::Progress(style) => vec![(PROGRESS_KEY, json!(style))],
            Change::Bubble(on) => vec![(BUBBLE_KEY, json!(on))],
            Change::DoNotDisturb(on) => vec![(DND_KEY, json!(on))],
            Change::Birthday(birthday) => vec![(BIRTHDAY_KEY, json!(birthday))],
            Change::Dropped { corner, position } => vec![
                (CORNER_KEY, json!(corner.map(Corner::key))),
                (POSITION_KEY, json!({ "x": position.x, "y": position.y })),
            ],
        }
    }
}

/// Tamanho aceito (2, 3 ou 4).
pub fn valid_scale(value: u64) -> Option<u8> {
    u8::try_from(value)
        .ok()
        .filter(|scale| SCALES.contains(scale))
}

/// Minutos até dormir aceitos (1 a 30).
pub fn valid_sleep_minutes(value: u64) -> Option<u8> {
    u8::try_from(value)
        .ok()
        .filter(|minutes| SLEEP_MINUTES.contains(minutes))
}

/// Preferências do config.json. Arquivo ausente ou inválido: todas no padrão; chave ausente:
/// padrão daquela chave; valor inválido: padrão daquela chave, com log. Nunca grava.
pub fn load_settings(path: &Path) -> Settings {
    let object = match read_text(path) {
        Ok(Some(text)) => parse_object(&text),
        Ok(None) => {
            log_info!(
                "config",
                "{} não existe; usando as preferências padrão.",
                path.display()
            );
            return Settings::default();
        }
        Err(error) => Err(error),
    };
    match object {
        Ok(object) => settings_from(&object),
        Err(error) => {
            log_error!(
                "config",
                "{}: {error}. Usando as preferências padrão.",
                path.display()
            );
            Settings::default()
        }
    }
}

fn settings_from(object: &Map<String, Value>) -> Settings {
    let default = Settings::default();
    Settings {
        personagem: field(object, CHARACTER_KEY, default.personagem, parse_character),
        cor: field(object, COLOR_KEY, default.cor, |v| {
            v.as_str().and_then(BodyColor::from_key)
        }),
        escala: field(object, SCALE_KEY, default.escala, |v| {
            v.as_u64().and_then(valid_scale)
        }),
        canto: field(object, CORNER_KEY, default.canto, parse_corner),
        posicao: field(object, POSITION_KEY, default.posicao, parse_position),
        minutos_para_dormir: field(object, SLEEP_KEY, default.minutos_para_dormir, |v| {
            v.as_u64().and_then(valid_sleep_minutes)
        }),
        andamento: field(object, PROGRESS_KEY, default.andamento, |v| {
            v.as_str().and_then(ProgressStyle::from_key)
        }),
        balao: field(object, BUBBLE_KEY, default.balao, Value::as_bool),
        nao_perturbe: field(object, DND_KEY, default.nao_perturbe, Value::as_bool),
        aniversario: field(object, BIRTHDAY_KEY, default.aniversario, parse_birthday),
    }
}

/// O valor da chave, lido por `parse`. Ausente: o padrão, sem log; inválido: o padrão, com log.
fn field<T>(
    object: &Map<String, Value>,
    key: &str,
    default: T,
    parse: impl Fn(&Value) -> Option<T>,
) -> T {
    let Some(value) = object.get(key) else {
        return default;
    };
    parse(value).unwrap_or_else(|| {
        log_error!(
            "config",
            "Valor inválido em \"{key}\"; usando o padrão. Escolha de novo pela bandeja."
        );
        default
    })
}

fn parse_character(value: &Value) -> Option<String> {
    value
        .as_str()
        .filter(|name| skins::is_valid_name(name))
        .map(str::to_owned)
}

/// `null` é válido (posição livre); texto precisa ser um dos quatro cantos.
fn parse_corner(value: &Value) -> Option<Option<Corner>> {
    match value {
        Value::Null => Some(None),
        Value::String(key) => Corner::from_key(key).map(Some),
        _ => None,
    }
}

/// `null` ou `{ "dia": 15, "mes": 3 }`, de um dia que existe.
fn parse_birthday(value: &Value) -> Option<Option<Birthday>> {
    if value.is_null() {
        return Some(None);
    }
    let part = |key: &str| value.get(key).and_then(Value::as_u64);
    Birthday::new(part("dia")?, part("mes")?).map(Some)
}

/// `null` ou `{ "x": int, "y": int }` (inteiros de 32 bits).
fn parse_position(value: &Value) -> Option<Option<Point>> {
    if value.is_null() {
        return Some(None);
    }
    let coordinate = |key: &str| {
        value
            .get(key)
            .and_then(Value::as_i64)
            .and_then(|n| i32::try_from(n).ok())
    };
    Some(Some(Point {
        x: coordinate("x")?,
        y: coordinate("y")?,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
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

    // ---- preferências ----

    fn saved_json(path: &Path) -> Value {
        serde_json::from_str(&fs::read_to_string(path).unwrap()).unwrap()
    }

    #[test]
    fn load_settings_le_valores_validos() {
        let dir = TempDir::new().unwrap();
        let path = config_in(
            &dir,
            r#"{"porta":47900,"personagem":"pikachu","cor":"lilas","escala":4,"canto":"superior-esquerdo",
                "posicao":{"x":-1500,"y":200},"minutosParaDormir":30,"balao":false,"naoPerturbe":true,
                "andamento":"contagem","aniversario":{"dia":29,"mes":2}}"#,
        );

        let settings = load_settings(&path);

        assert_eq!(
            settings,
            Settings {
                personagem: "pikachu".into(),
                cor: BodyColor::Lilac,
                escala: 4,
                canto: Some(Corner::TopLeft),
                posicao: Some(Point { x: -1500, y: 200 }),
                minutos_para_dormir: 30,
                andamento: ProgressStyle::Count,
                balao: false,
                nao_perturbe: true,
                aniversario: Birthday::new(29, 2),
            }
        );
    }

    #[test]
    fn load_settings_usa_o_padrao_quando_ausente_ou_ilegivel() {
        let dir = TempDir::new().unwrap();
        assert_eq!(
            load_settings(&dir.path().join("nao-existe.json")),
            Settings::default()
        );
        for contents in ["{", "[1]", "", "{}"] {
            assert_eq!(
                load_settings(&config_in(&dir, contents)),
                Settings::default(),
                "{contents}"
            );
        }
        assert_eq!(load_settings(dir.path()), Settings::default());
    }

    #[test]
    fn load_settings_troca_so_a_chave_invalida_pelo_padrao() {
        let dir = TempDir::new().unwrap();
        let path = config_in(
            &dir,
            r#"{"personagem":"../fora","cor":"dourado","escala":5,"canto":"meio","posicao":{"x":1.5,"y":2},
                "minutosParaDormir":0,"andamento":"barra","balao":"sim","naoPerturbe":true}"#,
        );

        let settings = load_settings(&path);

        let expected = Settings {
            nao_perturbe: true,
            ..Settings::default()
        };
        assert_eq!(settings, expected);
        for (contents, field_ok) in [
            (r#"{"escala":2}"#, true),
            (r#"{"escala":"3"}"#, false),
            (r#"{"cor":"azul"}"#, true),
            (r#"{"cor":"Azul"}"#, false),
            (r#"{"cor":2}"#, false),
            (r#"{"minutosParaDormir":31}"#, false),
            (r#"{"minutosParaDormir":1}"#, true),
            (r#"{"andamento":"nenhum"}"#, true),
            (r#"{"andamento":null}"#, false),
            (r#"{"personagem":"_comum"}"#, false),
            (r#"{"personagem":"Claude"}"#, false),
            (r#"{"posicao":{"x":5000000000,"y":0}}"#, false),
            (r#"{"aniversario":{"dia":15,"mes":3}}"#, true),
            (r#"{"aniversario":{"dia":31,"mes":2}}"#, false),
            (r#"{"aniversario":{"dia":15}}"#, false),
            (r#"{"aniversario":"15/03"}"#, false),
            (r#"{"aniversario":null}"#, false),
        ] {
            let loaded = load_settings(&config_in(&dir, contents));
            assert_eq!(loaded != Settings::default(), field_ok, "{contents}");
        }
    }

    #[test]
    fn canto_null_e_posicao_null_sao_validos() {
        let dir = TempDir::new().unwrap();
        let path = config_in(&dir, r#"{"canto":null,"posicao":null}"#);
        let settings = load_settings(&path);
        assert_eq!(settings.canto, None);
        assert_eq!(settings.posicao, None);
    }

    #[test]
    fn settings_vao_ao_frontend_em_camel_case_sem_a_posicao() {
        let settings = Settings {
            posicao: Some(Point { x: 1, y: 2 }),
            ..Settings::default()
        };
        assert_eq!(
            serde_json::to_value(&settings).unwrap(),
            serde_json::json!({
                "personagem": "claude", "cor": "terracota", "escala": 3, "canto": "inferior-direito",
                "minutosParaDormir": 5, "andamento": "blocos", "balao": true, "naoPerturbe": false,
                "aniversario": null
            })
        );
    }

    #[test]
    fn save_patch_mescla_e_preserva_porta_e_chaves_desconhecidas() {
        let dir = TempDir::new().unwrap();
        let path = config_in(&dir, r#"{"porta":47900,"tema":"escuro","escala":3}"#);

        save_patch(&path, &Change::Scale(4).patch()).unwrap();
        save_patch(
            &path,
            &Change::Dropped {
                corner: None,
                position: Point { x: 10, y: -20 },
            }
            .patch(),
        )
        .unwrap();

        let saved = saved_json(&path);
        let keys: Vec<&str> = saved
            .as_object()
            .unwrap()
            .keys()
            .map(String::as_str)
            .collect();
        assert_eq!(keys, ["porta", "tema", "escala", "canto", "posicao"]);
        assert_eq!(saved["porta"], 47900);
        assert_eq!(saved["escala"], 4);
        assert!(saved["canto"].is_null());
        assert_eq!(saved["posicao"], serde_json::json!({ "x": 10, "y": -20 }));
        let loaded = load_settings(&path);
        assert_eq!(loaded.escala, 4);
        assert_eq!(loaded.canto, None);
        assert_eq!(loaded.posicao, Some(Point { x: 10, y: -20 }));
    }

    #[test]
    fn aniversario_e_gravado_lido_de_volta_e_apagado() {
        let dir = TempDir::new().unwrap();
        let path = config_in(&dir, r#"{"porta":47900}"#);
        let birthday = Birthday::new(15, 3);

        save_patch(&path, &Change::Birthday(birthday).patch()).unwrap();
        assert_eq!(
            saved_json(&path),
            serde_json::json!({ "porta": 47900, "aniversario": { "dia": 15, "mes": 3 } })
        );
        assert_eq!(load_settings(&path).aniversario, birthday);

        let mut settings = load_settings(&path);
        Change::Birthday(None).apply(&mut settings);
        save_patch(&path, &Change::Birthday(None).patch()).unwrap();
        assert_eq!(settings.aniversario, None);
        assert_eq!(load_settings(&path).aniversario, None);
    }

    #[test]
    fn mark_once_so_vale_na_primeira_vez_e_preserva_o_resto() {
        let dir = TempDir::new().unwrap();
        let path = config_in(&dir, r#"{"porta":47900}"#);
        assert!(mark_once(&path, "marca").unwrap());
        assert!(!mark_once(&path, "marca").unwrap());
        assert_eq!(
            saved_json(&path),
            serde_json::json!({ "porta": 47900, "marca": true })
        );
        assert!(mark_once(&dir.path().join("novo.json"), "marca").unwrap());

        let path = config_in(&dir, "{ \"porta\": ");
        assert!(mark_once(&path, "marca").is_err());
    }

    #[test]
    fn save_patch_cria_o_arquivo_e_nao_reescreve_sem_mudanca() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("ClaudePet").join(FILE_NAME);

        save_patch(&path, &Change::Corner(Corner::TopRight).patch()).unwrap();
        assert_eq!(saved_json(&path)["canto"], "superior-direito");

        let original = r#"{"balao":false,   "x":1}"#;
        let path = config_in(&dir, original);
        save_patch(&path, &Change::Bubble(false).patch()).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), original);
    }

    #[test]
    fn save_patch_nao_sobrescreve_json_invalido() {
        let dir = TempDir::new().unwrap();
        let path = config_in(&dir, "{ \"porta\": ");

        let error = save_patch(&path, &Change::DoNotDisturb(true).patch()).unwrap_err();

        assert!(error.to_string().contains("apague"), "{error}");
        assert_eq!(fs::read_to_string(&path).unwrap(), "{ \"porta\": ");
    }

    #[test]
    fn change_apply_altera_so_o_que_foi_escolhido() {
        let mut settings = Settings {
            posicao: Some(Point { x: 5, y: 5 }),
            ..Settings::default()
        };
        Change::Corner(Corner::TopLeft).apply(&mut settings);
        assert_eq!(settings.canto, Some(Corner::TopLeft));
        assert_eq!(settings.posicao, Some(Point { x: 5, y: 5 }));
        Change::Character("pikachu".into()).apply(&mut settings);
        Change::SleepMinutes(10).apply(&mut settings);
        Change::Dropped {
            corner: None,
            position: Point { x: 1, y: 2 },
        }
        .apply(&mut settings);
        assert_eq!(settings.personagem, "pikachu");
        assert_eq!(settings.minutos_para_dormir, 10);
        assert_eq!(settings.canto, None);
        assert_eq!(settings.posicao, Some(Point { x: 1, y: 2 }));
    }

    #[test]
    fn faixas_de_escala_e_sono() {
        assert_eq!(valid_scale(2), Some(2));
        assert_eq!(valid_scale(4), Some(4));
        assert_eq!(valid_scale(1), None);
        assert_eq!(valid_scale(5), None);
        assert_eq!(valid_scale(258), None);
        assert_eq!(valid_sleep_minutes(1), Some(1));
        assert_eq!(valid_sleep_minutes(30), Some(30));
        assert_eq!(valid_sleep_minutes(0), None);
        assert_eq!(valid_sleep_minutes(31), None);
    }

    #[test]
    fn config_acima_de_64_kib_e_recusado_sem_ser_reescrito() {
        let dir = TempDir::new().unwrap();
        let padding = " ".repeat(64 * 1024);
        let big = format!(r#"{{"porta":47900,"escala":2}}{padding}"#);
        let path = config_in(&dir, &big);

        assert_eq!(load_settings(&path), Settings::default());
        assert_eq!(load_port(&path), DEFAULT_PORT);
        let error = save_patch(&path, &Change::Scale(4).patch()).unwrap_err();
        assert!(matches!(error, ConfigError::TooLarge), "{error:?}");
        assert!(error.to_string().contains("Apague"), "{error}");
        assert_eq!(fs::read_to_string(&path).unwrap(), big);

        // Exatamente no limite ainda vale.
        let json = r#"{"escala":2}"#;
        let exact = format!("{json}{}", " ".repeat(64 * 1024 - json.len()));
        assert_eq!(load_settings(&config_in(&dir, &exact)).escala, 2);
    }
}
