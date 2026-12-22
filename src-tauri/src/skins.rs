//! Skins (personagens) e objetos compartilhados (`_comum`), lidos do disco e entregues ao
//! frontend por `load_skin`.
//!
//! Duas raízes: a do usuário (`%APPDATA%\ClaudePet\skins`) vence a empacotada no instalador quando
//! o nome se repete. Nada de caminho montado com texto de fora sem validação: o nome passa pela
//! regra de `is_valid_name`, a pasta precisa ficar dentro da raiz, links simbólicos e junções são
//! recusados e cada arquivo é lido com limite de tamanho.

use std::collections::BTreeSet;
use std::fmt;
use std::fs::{self, File, Metadata, OpenOptions};
use std::io::{self, Read};
use std::os::windows::fs::{MetadataExt, OpenOptionsExt};
use std::path::{Path, PathBuf};

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine as _;
use serde::Serialize;
use serde_json::Value;

/// Pasta dos objetos compartilhados (reservada: não aparece como personagem).
pub const COMMON_DIR: &str = "_comum";

const MANIFEST_FILE: &str = "skin.json";
const ATLAS_FILE: &str = "sheet.json";
const IMAGE_FILE: &str = "sheet.png";
const OBJECTS_FILE: &str = "objetos.json";
const SKIN_FILES: [&str; 3] = [MANIFEST_FILE, ATLAS_FILE, IMAGE_FILE];
const COMMON_FILES: [&str; 3] = [ATLAS_FILE, IMAGE_FILE, OBJECTS_FILE];

const MAX_NAME_CHARS: usize = 40;
const MAX_JSON_BYTES: u64 = 1024 * 1024;
const MAX_PNG_BYTES: u64 = 8 * 1024 * 1024;
const PNG_SIGNATURE: [u8; 8] = [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];
/// Maior largura ou altura aceita da folha de sprites (uma imagem maior gastaria memória demais
/// ao ser decodificada, mesmo com o arquivo pequeno).
const MAX_IMAGE_SIDE: u32 = 4096;
/// Tamanho do nome do personagem mostrado no menu.
const MAX_LABEL_CHARS: usize = 40;
/// Nomes que o Windows reserva para dispositivos: uma pasta assim não pode ser aberta normalmente.
const RESERVED_NAMES: [&str; 4] = ["con", "prn", "aux", "nul"];
const UTF8_BOM: &[u8] = &[0xEF, 0xBB, 0xBF];
/// `FILE_ATTRIBUTE_REPARSE_POINT`: link simbólico, junção ou outro redirecionamento.
const REPARSE_POINT: u32 = 0x400;
/// `FILE_FLAG_OPEN_REPARSE_POINT`: abre o próprio link em vez de segui-lo, para recusá-lo pelo handle.
const OPEN_REPARSE_POINT: u32 = 0x0020_0000;

/// Onde procurar skins, em ordem de prioridade: a do usuário, depois as empacotadas.
#[derive(Debug, Clone, Default)]
pub struct Roots {
    pub user: Option<PathBuf>,
    pub bundled: Vec<PathBuf>,
}

impl Roots {
    fn in_priority(&self) -> impl Iterator<Item = &Path> {
        self.user
            .iter()
            .chain(self.bundled.iter())
            .map(PathBuf::as_path)
    }
}

/// Resposta de `load_skin`. Os JSONs vão como vieram (o frontend valida); a imagem é sempre o
/// `sheet.png` da pasta, como data URL.
#[derive(Debug, Clone, Serialize)]
pub struct SkinPayload {
    pub nome: String,
    pub manifesto: Value,
    pub atlas: Value,
    pub imagem: String,
    pub comum: Option<CommonPayload>,
}

#[derive(Debug, Clone, Serialize)]
pub struct CommonPayload {
    pub atlas: Value,
    pub objetos: Value,
    pub imagem: String,
}

/// Problema ao abrir uma skin. As mensagens dizem o que corrigir.
#[derive(Debug)]
pub enum SkinError {
    InvalidName,
    NotFound(String),
    Link(PathBuf),
    OutsideRoot(PathBuf),
    MissingFile(PathBuf),
    TooLarge {
        path: PathBuf,
        limit: u64,
    },
    InvalidJson {
        path: PathBuf,
        line: usize,
    },
    NotPng(PathBuf),
    ImageTooLarge {
        path: PathBuf,
        width: u32,
        height: u32,
    },
    Read {
        path: PathBuf,
        source: io::Error,
    },
}

impl fmt::Display for SkinError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            SkinError::InvalidName => write!(
                f,
                "nome de personagem inválido: use de 1 a {MAX_NAME_CHARS} letras minúsculas, \
                 números, - ou _, começando por letra ou número"
            ),
            SkinError::NotFound(name) => write!(
                f,
                "o personagem {name} não foi encontrado. Confira se a pasta tem skin.json, \
                 sheet.json e sheet.png"
            ),
            SkinError::Link(path) => write!(
                f,
                "{} é um atalho (link simbólico ou junção). Copie a pasta de verdade",
                path.display()
            ),
            SkinError::OutsideRoot(path) => write!(
                f,
                "{} fica fora da pasta de skins. Coloque o personagem dentro dela",
                path.display()
            ),
            SkinError::MissingFile(path) => write!(f, "falta o arquivo {}", path.display()),
            SkinError::TooLarge { path, limit } => write!(
                f,
                "{} passa de {} MB. Reduza o arquivo",
                path.display(),
                limit / (1024 * 1024)
            ),
            SkinError::InvalidJson { path, line } => write!(
                f,
                "{} não é um JSON válido (linha {line}). Exporte de novo pelo Aseprite ou corrija",
                path.display()
            ),
            SkinError::NotPng(path) => write!(
                f,
                "{} não é uma imagem PNG. Exporte a folha de sprites em PNG",
                path.display()
            ),
            SkinError::ImageTooLarge {
                path,
                width,
                height,
            } => write!(
                f,
                "{} tem {width}×{height} pixels; o máximo é {MAX_IMAGE_SIDE}×{MAX_IMAGE_SIDE}. \
                 Reduza a folha de sprites",
                path.display()
            ),
            SkinError::Read { path, source } => {
                write!(f, "não consegui ler {}: {source}", path.display())
            }
        }
    }
}

impl std::error::Error for SkinError {}

/// Nome de personagem aceito: `^[a-z0-9][a-z0-9_-]{0,39}$`, fora os nomes de dispositivo do
/// Windows (con, nul, com1…). Pastas começadas por `_` são reservadas (como `_comum`).
pub fn is_valid_name(name: &str) -> bool {
    let mut bytes = name.bytes();
    let first_ok = bytes
        .next()
        .is_some_and(|b| b.is_ascii_lowercase() || b.is_ascii_digit());
    first_ok
        && name.len() <= MAX_NAME_CHARS
        && bytes.all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_' || b == b'-')
        && !is_reserved_device(name)
}

/// `con`, `prn`, `aux`, `nul`, `com0`–`com9` e `lpt0`–`lpt9`.
fn is_reserved_device(name: &str) -> bool {
    let numbered = ["com", "lpt"].iter().any(|prefix| {
        name.strip_prefix(prefix)
            .is_some_and(|rest| rest.len() == 1 && rest.bytes().all(|b| b.is_ascii_digit()))
    });
    numbered || RESERVED_NAMES.contains(&name)
}

/// Nome do personagem para o menu: o `nome` do skin.json, higienizado; sem ele (ou com a skin
/// ilegível), o nome da pasta.
pub fn label(roots: &Roots, name: &str) -> String {
    find_dir(roots, name, &SKIN_FILES)
        .and_then(|dir| read_json(&dir.join(MANIFEST_FILE)))
        .ok()
        .and_then(|manifest| label_from(&manifest))
        .unwrap_or_else(|| name.to_owned())
}

fn label_from(manifest: &Value) -> Option<String> {
    manifest
        .get("nome")
        .and_then(Value::as_str)
        .and_then(|text| crate::server::sanitize(text, MAX_LABEL_CHARS))
}

/// Personagens disponíveis nas duas raízes, sem repetição e em ordem alfabética. Pastas com
/// problema ficam de fora, com log do motivo.
pub fn list(roots: &Roots) -> Vec<String> {
    let mut names = BTreeSet::new();
    for root in roots.in_priority() {
        for name in folder_names(root) {
            if !is_valid_name(&name) || names.contains(&name) {
                continue;
            }
            match checked_dir(root, &name, &SKIN_FILES) {
                Ok(_) => {
                    names.insert(name);
                }
                Err(error) => log_error!("skins", "{name} ignorado: {error}."),
            }
        }
    }
    names.into_iter().collect()
}

/// Abre o personagem `name` (o do usuário primeiro) e os objetos compartilhados. Sem `_comum`
/// (ou com ele quebrado) o personagem ainda abre, com `comum: None` e log.
pub fn load(roots: &Roots, name: &str) -> Result<SkinPayload, SkinError> {
    if !is_valid_name(name) {
        return Err(SkinError::InvalidName);
    }
    let dir = find_dir(roots, name, &SKIN_FILES)?;
    let manifesto = read_json(&dir.join(MANIFEST_FILE))?;
    let atlas = read_json(&dir.join(ATLAS_FILE))?;
    let imagem = read_png_data_url(&dir.join(IMAGE_FILE))?;
    let comum = load_common(roots)
        .map_err(|error| log_error!("skins", "objetos compartilhados indisponíveis: {error}."))
        .ok();
    Ok(SkinPayload {
        nome: name.to_owned(),
        manifesto,
        atlas,
        imagem,
        comum,
    })
}

fn load_common(roots: &Roots) -> Result<CommonPayload, SkinError> {
    let dir = find_dir(roots, COMMON_DIR, &COMMON_FILES)?;
    Ok(CommonPayload {
        atlas: read_json(&dir.join(ATLAS_FILE))?,
        objetos: read_json(&dir.join(OBJECTS_FILE))?,
        imagem: read_png_data_url(&dir.join(IMAGE_FILE))?,
    })
}

/// A primeira pasta válida com esse nome, na ordem das raízes. Uma pasta do usuário com problema
/// não esconde a empacotada (o motivo vai para o log).
fn find_dir(roots: &Roots, name: &str, required: &[&str]) -> Result<PathBuf, SkinError> {
    let mut last_problem = None;
    for root in roots.in_priority() {
        match checked_dir(root, name, required) {
            Ok(dir) => return Ok(dir),
            Err(SkinError::NotFound(_)) => {}
            Err(error) => {
                log_error!("skins", "{}: {error}.", root.join(name).display());
                last_problem = Some(error);
            }
        }
    }
    Err(last_problem.unwrap_or_else(|| SkinError::NotFound(name.to_owned())))
}

/// `root/name`, se for uma pasta de verdade dentro da raiz e tiver os arquivos pedidos (também
/// de verdade). Devolve o caminho canônico.
fn checked_dir(root: &Path, name: &str, required: &[&str]) -> Result<PathBuf, SkinError> {
    let candidate = root.join(name);
    let meta = match fs::symlink_metadata(&candidate) {
        Ok(meta) => meta,
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            return Err(SkinError::NotFound(name.to_owned()))
        }
        Err(source) => {
            return Err(SkinError::Read {
                path: candidate,
                source,
            })
        }
    };
    if is_link(&meta) {
        return Err(SkinError::Link(candidate));
    }
    if !meta.is_dir() {
        return Err(SkinError::NotFound(name.to_owned()));
    }
    let dir = canonical(&candidate)?;
    if !is_direct_child(&canonical(root)?, &dir) {
        return Err(SkinError::OutsideRoot(candidate));
    }
    for file in required {
        check_regular_file(&dir.join(file))?;
    }
    Ok(dir)
}

fn check_regular_file(path: &Path) -> Result<(), SkinError> {
    open_regular_file(path).map(drop)
}

/// Abre o arquivo sem seguir link nem junção e confere, pelo próprio handle aberto, que é um
/// arquivo comum: não há janela entre conferir e ler para alguém trocar o arquivo por um link.
fn open_regular_file(path: &Path) -> Result<File, SkinError> {
    let file = OpenOptions::new()
        .read(true)
        .custom_flags(OPEN_REPARSE_POINT)
        .open(path)
        .map_err(|source| match source.kind() {
            io::ErrorKind::NotFound => SkinError::MissingFile(path.to_path_buf()),
            _ => SkinError::Read {
                path: path.to_path_buf(),
                source,
            },
        })?;
    let meta = file.metadata().map_err(|source| SkinError::Read {
        path: path.to_path_buf(),
        source,
    })?;
    if is_link(&meta) {
        return Err(SkinError::Link(path.to_path_buf()));
    }
    if !meta.is_file() {
        return Err(SkinError::MissingFile(path.to_path_buf()));
    }
    Ok(file)
}

fn canonical(path: &Path) -> Result<PathBuf, SkinError> {
    fs::canonicalize(path).map_err(|source| SkinError::Read {
        path: path.to_path_buf(),
        source,
    })
}

/// `candidate` é uma pasta logo abaixo de `root` (os dois já canônicos).
fn is_direct_child(root: &Path, candidate: &Path) -> bool {
    candidate.parent() == Some(root)
}

fn is_link(meta: &Metadata) -> bool {
    meta.file_type().is_symlink() || has_reparse_point(meta.file_attributes())
}

fn has_reparse_point(attributes: u32) -> bool {
    attributes & REPARSE_POINT != 0
}

/// Nomes das subpastas da raiz (as que não são texto UTF-8 nunca seriam nomes válidos).
fn folder_names(root: &Path) -> Vec<String> {
    match fs::read_dir(root) {
        Ok(entries) => entries
            .filter_map(Result::ok)
            .filter_map(|entry| entry.file_name().into_string().ok())
            .collect(),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Vec::new(),
        Err(error) => {
            log_error!("skins", "não consegui listar {}: {error}.", root.display());
            Vec::new()
        }
    }
}

fn read_json(path: &Path) -> Result<Value, SkinError> {
    let bytes = read_limited(path, MAX_JSON_BYTES)?;
    let bytes = bytes.strip_prefix(UTF8_BOM).unwrap_or(&bytes);
    serde_json::from_slice(bytes).map_err(|error| SkinError::InvalidJson {
        path: path.to_path_buf(),
        line: error.line(),
    })
}

fn read_png_data_url(path: &Path) -> Result<String, SkinError> {
    let bytes = read_limited(path, MAX_PNG_BYTES)?;
    let (width, height) =
        png_dimensions(&bytes).ok_or_else(|| SkinError::NotPng(path.to_path_buf()))?;
    if width > MAX_IMAGE_SIDE || height > MAX_IMAGE_SIDE {
        return Err(SkinError::ImageTooLarge {
            path: path.to_path_buf(),
            width,
            height,
        });
    }
    Ok(format!("data:image/png;base64,{}", BASE64.encode(&bytes)))
}

/// Largura e altura do PNG, lidas do IHDR (o primeiro bloco, logo após a assinatura).
fn png_dimensions(bytes: &[u8]) -> Option<(u32, u32)> {
    let rest = bytes.strip_prefix(&PNG_SIGNATURE)?;
    let (_length, rest) = rest.split_first_chunk::<4>()?;
    let (kind, rest) = rest.split_first_chunk::<4>()?;
    let (width, rest) = rest.split_first_chunk::<4>()?;
    let (height, _) = rest.split_first_chunk::<4>()?;
    (kind == b"IHDR").then(|| (u32::from_be_bytes(*width), u32::from_be_bytes(*height)))
}

/// Lê no máximo `limit` bytes: um byte a mais já denuncia arquivo grande demais, sem carregar o resto.
fn read_limited(path: &Path, limit: u64) -> Result<Vec<u8>, SkinError> {
    let failed = |source: io::Error| SkinError::Read {
        path: path.to_path_buf(),
        source,
    };
    let mut bytes = Vec::new();
    open_regular_file(path)?
        .take(limit + 1)
        .read_to_end(&mut bytes)
        .map_err(failed)?;
    if bytes.len() as u64 > limit {
        return Err(SkinError::TooLarge {
            path: path.to_path_buf(),
            limit,
        });
    }
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    /// Assinatura + IHDR de um PNG de 96×48 (o suficiente para as conferências do app).
    const PNG: &[u8] = &[
        0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 13, b'I', b'H', b'D', b'R', 0, 0,
        0, 96, 0, 0, 0, 48, 8, 6, 0, 0, 0,
    ];

    fn png_with_size(width: u32, height: u32) -> Vec<u8> {
        let mut bytes = PNG.to_vec();
        bytes[16..20].copy_from_slice(&width.to_be_bytes());
        bytes[20..24].copy_from_slice(&height.to_be_bytes());
        bytes
    }

    fn make_skin(root: &Path, name: &str, label: &str) -> PathBuf {
        let dir = root.join(name);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join(MANIFEST_FILE), format!(r#"{{"nome":"{label}"}}"#)).unwrap();
        fs::write(dir.join(ATLAS_FILE), r#"{"frames":[]}"#).unwrap();
        fs::write(dir.join(IMAGE_FILE), PNG).unwrap();
        dir
    }

    fn make_common(root: &Path) {
        let dir = root.join(COMMON_DIR);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join(ATLAS_FILE), r#"{"meta":{}}"#).unwrap();
        fs::write(dir.join(OBJECTS_FILE), r#"{"alerta":[]}"#).unwrap();
        fs::write(dir.join(IMAGE_FILE), PNG).unwrap();
    }

    struct Fixture {
        _dir: TempDir,
        roots: Roots,
        user: PathBuf,
        bundled: PathBuf,
    }

    fn fixture() -> Fixture {
        let dir = TempDir::new().unwrap();
        let user = dir.path().join("usuario");
        let bundled = dir.path().join("empacotadas");
        fs::create_dir_all(&user).unwrap();
        fs::create_dir_all(&bundled).unwrap();
        Fixture {
            roots: Roots {
                user: Some(user.clone()),
                bundled: vec![bundled.clone()],
            },
            _dir: dir,
            user,
            bundled,
        }
    }

    #[test]
    fn nomes_validos_e_invalidos() {
        for name in ["claude", "a", "pikachu-2", "agu_mon", "9", &"a".repeat(40)] {
            assert!(is_valid_name(name), "{name}");
        }
        for name in [
            "",
            "_comum",
            "-x",
            "Claude",
            "a b",
            "../x",
            "a/b",
            "a\\b",
            "c:",
            "ção",
            &"a".repeat(41),
        ] {
            assert!(!is_valid_name(name), "{name}");
        }
    }

    #[test]
    fn lista_as_duas_raizes_sem_repetir_e_sem_reservadas() {
        let f = fixture();
        make_skin(&f.bundled, "claude", "empacotado");
        make_skin(&f.bundled, "agumon", "empacotado");
        make_skin(&f.user, "claude", "do usuário");
        make_skin(&f.user, "pikachu", "do usuário");
        make_skin(&f.user, "Maiuscula", "x");
        make_common(&f.bundled);
        let incomplete = make_skin(&f.user, "incompleto", "x");
        fs::remove_file(incomplete.join(IMAGE_FILE)).unwrap();
        fs::write(f.user.join("arquivo-solto"), "x").unwrap();

        assert_eq!(list(&f.roots), ["agumon", "claude", "pikachu"]);
    }

    #[test]
    fn raiz_inexistente_nao_e_erro() {
        let roots = Roots {
            user: Some(PathBuf::from("Z:\\nao\\existe")),
            bundled: Vec::new(),
        };
        assert!(list(&roots).is_empty());
        assert!(matches!(
            load(&roots, "claude"),
            Err(SkinError::NotFound(_))
        ));
    }

    #[test]
    fn a_do_usuario_vence_e_vem_com_os_objetos_comuns() {
        let f = fixture();
        make_skin(&f.bundled, "claude", "empacotado");
        make_skin(&f.user, "claude", "do usuário");
        make_common(&f.bundled);

        let skin = load(&f.roots, "claude").unwrap();

        assert_eq!(skin.nome, "claude");
        assert_eq!(skin.manifesto["nome"], "do usuário");
        assert_eq!(skin.atlas, serde_json::json!({ "frames": [] }));
        assert_eq!(
            skin.imagem,
            format!("data:image/png;base64,{}", BASE64.encode(PNG))
        );
        let comum = skin.comum.unwrap();
        assert_eq!(comum.objetos, serde_json::json!({ "alerta": [] }));
        assert!(comum.imagem.starts_with("data:image/png;base64,"));
        let payload = serde_json::to_value(load(&f.roots, "claude").unwrap()).unwrap();
        for key in ["nome", "manifesto", "atlas", "imagem", "comum"] {
            assert!(payload.get(key).is_some(), "{key}");
        }
    }

    #[test]
    fn pasta_do_usuario_quebrada_nao_esconde_a_empacotada() {
        let f = fixture();
        make_skin(&f.bundled, "claude", "empacotado");
        let broken = make_skin(&f.user, "claude", "do usuário");
        fs::remove_file(broken.join(ATLAS_FILE)).unwrap();

        let skin = load(&f.roots, "claude").unwrap();

        assert_eq!(skin.manifesto["nome"], "empacotado");
        assert!(skin.comum.is_none());
    }

    #[test]
    fn recusa_nomes_invalidos_e_reservados() {
        let f = fixture();
        make_skin(&f.bundled, "claude", "x");
        make_common(&f.bundled);
        for name in ["../empacotadas/claude", "_comum", "CLAUDE", "", "claude/"] {
            assert!(
                matches!(load(&f.roots, name), Err(SkinError::InvalidName)),
                "{name}"
            );
        }
        assert!(matches!(
            load(&f.roots, "pikachu"),
            Err(SkinError::NotFound(_))
        ));
    }

    #[test]
    fn recusa_arquivos_acima_do_limite_e_png_falso() {
        let f = fixture();
        let dir = make_skin(&f.user, "grande", "x");
        let big = format!(r#"{{"a":"{}"}}"#, "x".repeat(MAX_JSON_BYTES as usize));
        fs::write(dir.join(ATLAS_FILE), big).unwrap();
        let error = load(&f.roots, "grande").unwrap_err();
        assert!(matches!(error, SkinError::TooLarge { .. }), "{error:?}");
        assert!(error.to_string().contains("1 MB"), "{error}");

        let dir = make_skin(&f.user, "falso", "x");
        fs::write(dir.join(IMAGE_FILE), b"GIF89a").unwrap();
        assert!(matches!(load(&f.roots, "falso"), Err(SkinError::NotPng(_))));

        let dir = make_skin(&f.user, "quebrado", "x");
        fs::write(dir.join(MANIFEST_FILE), "{ nome: 1 }").unwrap();
        assert!(matches!(
            load(&f.roots, "quebrado"),
            Err(SkinError::InvalidJson { .. })
        ));
    }

    #[test]
    fn read_limited_aceita_ate_o_limite_exato() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("a.json");
        fs::write(&path, b"12345").unwrap();
        assert_eq!(read_limited(&path, 5).unwrap(), b"12345");
        assert!(matches!(
            read_limited(&path, 4),
            Err(SkinError::TooLarge { limit: 4, .. })
        ));
    }

    #[test]
    fn json_com_bom_e_aceito() {
        let f = fixture();
        let dir = make_skin(&f.user, "bom", "x");
        fs::write(dir.join(MANIFEST_FILE), b"\xEF\xBB\xBF{\"nome\":\"b\"}").unwrap();
        assert_eq!(load(&f.roots, "bom").unwrap().manifesto["nome"], "b");
    }

    #[test]
    fn regras_de_link_e_de_raiz() {
        assert!(has_reparse_point(0x400));
        assert!(has_reparse_point(0x10 | 0x400));
        assert!(!has_reparse_point(0x10));
        let root = Path::new("C:\\skins");
        assert!(is_direct_child(root, Path::new("C:\\skins\\claude")));
        assert!(!is_direct_child(root, Path::new("C:\\outra\\claude")));
        assert!(!is_direct_child(root, Path::new("C:\\skins\\a\\b")));
        assert!(!is_direct_child(root, root));
    }

    /// Junções não exigem modo desenvolvedor nem administrador (ao contrário dos links simbólicos).
    #[test]
    fn juncao_para_fora_da_raiz_e_recusada() {
        let f = fixture();
        let outside = make_skin(f.user.parent().unwrap(), "fora", "x");
        let junction = f.user.join("atalho");
        let status = std::process::Command::new("cmd")
            .arg("/C")
            .arg("mklink")
            .arg("/J")
            .arg(&junction)
            .arg(&outside)
            .output()
            .unwrap()
            .status;
        assert!(status.success(), "não consegui criar a junção de teste");

        assert!(matches!(load(&f.roots, "atalho"), Err(SkinError::Link(_))));
        assert!(list(&f.roots).is_empty());
    }

    #[test]
    fn nomes_de_dispositivo_do_windows_sao_recusados() {
        for name in ["con", "prn", "aux", "nul", "com1", "com9", "lpt0", "lpt9"] {
            assert!(!is_valid_name(name), "{name}");
        }
        for name in ["console", "com", "com10", "lpt", "nulo", "auxiliar"] {
            assert!(is_valid_name(name), "{name}");
        }
    }

    #[test]
    fn dimensoes_do_png_vem_do_ihdr() {
        assert_eq!(png_dimensions(PNG), Some((96, 48)));
        assert_eq!(png_dimensions(&png_with_size(4096, 1)), Some((4096, 1)));
        assert_eq!(png_dimensions(&PNG[..20]), None);
        let mut not_ihdr = PNG.to_vec();
        not_ihdr[12..16].copy_from_slice(b"IDAT");
        assert_eq!(png_dimensions(&not_ihdr), None);
    }

    #[test]
    fn png_acima_de_4096_e_recusado() {
        let f = fixture();
        let dir = make_skin(&f.user, "enorme", "x");
        fs::write(dir.join(IMAGE_FILE), png_with_size(4096, 4096)).unwrap();
        assert!(load(&f.roots, "enorme").is_ok());

        for (width, height) in [(4097, 10), (10, 4097)] {
            fs::write(dir.join(IMAGE_FILE), png_with_size(width, height)).unwrap();
            let error = load(&f.roots, "enorme").unwrap_err();
            assert!(
                matches!(error, SkinError::ImageTooLarge { .. }),
                "{error:?}"
            );
            assert!(error.to_string().contains("4096"), "{error}");
        }
    }

    #[test]
    fn rotulo_do_menu_vem_do_skin_json_higienizado() {
        let f = fixture();
        make_skin(&f.user, "claude", "Claude \\u0007 (provisório)");
        let dir = make_skin(&f.user, "semnome", "x");
        fs::write(dir.join(MANIFEST_FILE), r#"{"quadro":[48,48]}"#).unwrap();
        let dir = make_skin(&f.user, "longo", "x");
        fs::write(
            dir.join(MANIFEST_FILE),
            format!(r#"{{"nome":"{}"}}"#, "n".repeat(100)),
        )
        .unwrap();

        assert_eq!(label(&f.roots, "claude"), "Claude (provisório)");
        assert_eq!(label(&f.roots, "semnome"), "semnome");
        assert_eq!(label(&f.roots, "naoexiste"), "naoexiste");
        assert_eq!(label(&f.roots, "longo").chars().count(), MAX_LABEL_CHARS);
    }
}
