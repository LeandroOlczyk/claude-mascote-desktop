//! Gravação atômica de arquivos: escreve num temporário da mesma pasta e troca por rename, para
//! nunca deixar o arquivo pela metade. Usada pelo config.json e pelo settings.json do Claude Code.

use std::ffi::OsStr;
use std::fs::{self, File};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};

/// Contador dos temporários: duas threads do app gravando ao mesmo tempo nunca usam o mesmo nome.
static NEXT_TEMP: AtomicU32 = AtomicU32::new(0);

/// Falha ao gravar. O original segue intacto; `leftover_temp` aponta o temporário que não pôde
/// ser apagado, para o usuário remover.
#[derive(Debug)]
pub struct AtomicWriteError {
    pub source: io::Error,
    pub leftover_temp: Option<PathBuf>,
}

impl From<io::Error> for AtomicWriteError {
    fn from(source: io::Error) -> Self {
        Self {
            source,
            leftover_temp: None,
        }
    }
}

/// Cria a pasta se preciso e grava `contents` em `path` de forma atômica.
pub fn write(path: &Path, contents: &[u8]) -> Result<(), AtomicWriteError> {
    if let Some(dir) = path.parent().filter(|dir| !dir.as_os_str().is_empty()) {
        fs::create_dir_all(dir)?;
    }
    let temp = sibling_with_suffix(path, &temp_suffix());
    File::create(&temp)
        .and_then(|file| write_and_sync(file, contents))
        .and_then(|()| fs::rename(&temp, path))
        .map_err(|source| {
            let left_behind = fs::remove_file(&temp)
                .is_err_and(|cleanup| cleanup.kind() != io::ErrorKind::NotFound);
            AtomicWriteError {
                source,
                leftover_temp: left_behind.then(|| temp.clone()),
            }
        })
}

/// Grava tudo e força a ida ao disco antes de fechar.
pub fn write_and_sync(mut file: File, contents: &[u8]) -> io::Result<()> {
    file.write_all(contents)?;
    file.sync_all()
}

/// `<pasta>/<nome><sufixo>`.
pub fn sibling_with_suffix(path: &Path, suffix: &str) -> PathBuf {
    let mut name = path
        .file_name()
        .map(OsStr::to_os_string)
        .unwrap_or_default();
    name.push(suffix);
    path.with_file_name(name)
}

fn temp_suffix() -> String {
    let serial = NEXT_TEMP.fetch_add(1, Ordering::Relaxed);
    format!(".claudepet-tmp-{}-{serial}", std::process::id())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    #[test]
    fn grava_cria_a_pasta_e_nao_deixa_temporario() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("sub").join("a.json");

        write(&path, b"{}\n").unwrap();
        write(&path, b"{\"x\":1}\n").unwrap();

        assert_eq!(fs::read(&path).unwrap(), b"{\"x\":1}\n");
        let names: Vec<_> = fs::read_dir(path.parent().unwrap())
            .unwrap()
            .map(|entry| entry.unwrap().file_name())
            .collect();
        assert_eq!(names, ["a.json"]);
    }

    #[test]
    fn temporarios_seguidos_tem_nomes_diferentes() {
        assert_ne!(temp_suffix(), temp_suffix());
    }

    #[test]
    fn falha_ao_trocar_mantem_o_destino_e_limpa_o_temporario() {
        let dir = TempDir::new().unwrap();
        // Um diretório no lugar do arquivo faz o rename falhar.
        let path = dir.path().join("ocupado");
        fs::create_dir(&path).unwrap();
        fs::write(path.join("dentro.txt"), "x").unwrap();

        let error = write(&path, b"novo").unwrap_err();

        assert!(error.leftover_temp.is_none());
        assert!(path.is_dir());
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }
}
