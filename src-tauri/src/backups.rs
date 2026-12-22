//! Poda dos backups do settings.json: depois de um backup novo, ficam só os [`KEEP`] mais recentes.
//!
//! Só conta e só apaga arquivo comum (nunca link nem pasta) da mesma pasta cujo nome é exatamente
//! `<arquivo>.claudepet-backup-<segundos>` ou `<arquivo>.claudepet-backup-<segundos>-<n>` (o
//! formato que `hooks_installer` cria). A escolha do que apagar é pura e testada sem disco.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

/// Quantos backups ficam.
pub const KEEP: usize = 5;
const MARK: &str = ".claudepet-backup-";

/// Ordem de um backup: segundos e, no mesmo segundo, a tentativa (sem sufixo = 0).
type BackupKey = (u64, u32);

/// Lê `<segundos>` ou `<segundos>-<n>` (só dígitos ASCII).
fn parse_key(suffix: &str) -> Option<BackupKey> {
    let digits = |text: &str| !text.is_empty() && text.bytes().all(|b| b.is_ascii_digit());
    let (secs, attempt) = match suffix.split_once('-') {
        Some((secs, attempt)) => (secs, Some(attempt)),
        None => (suffix, None),
    };
    if !digits(secs) || !attempt.is_none_or(digits) {
        return None;
    }
    let attempt = match attempt {
        Some(attempt) => attempt.parse().ok()?,
        None => 0,
    };
    Some((secs.parse().ok()?, attempt))
}

/// A ordem do backup, se `name` é um backup de `file_name`.
fn backup_key(name: &str, file_name: &str) -> Option<BackupKey> {
    name.strip_prefix(file_name)?
        .strip_prefix(MARK)
        .and_then(parse_key)
}

/// Dos nomes dados (já só arquivos comuns), os backups de `file_name` que passam de `keep`,
/// do mais antigo ao mais novo dos que saem.
fn excess_backups<'a>(names: &'a [String], file_name: &str, keep: usize) -> Vec<&'a str> {
    let mut backups: Vec<(BackupKey, &str)> = names
        .iter()
        .filter_map(|name| backup_key(name, file_name).map(|key| (key, name.as_str())))
        .collect();
    backups.sort_unstable_by_key(|&(key, _)| std::cmp::Reverse(key));
    let mut excess: Vec<&str> = backups.into_iter().skip(keep).map(|(_, n)| n).collect();
    excess.reverse();
    excess
}

/// Apaga os backups de `settings` além dos `keep` mais recentes. Devolve os apagados; um backup
/// que não pôde ser apagado vai para o log e não impede os outros.
pub fn prune(settings: &Path, keep: usize) -> io::Result<Vec<PathBuf>> {
    let (Some(dir), Some(file_name)) = (settings.parent(), settings.file_name()) else {
        return Ok(Vec::new());
    };
    let Some(file_name) = file_name.to_str() else {
        return Ok(Vec::new());
    };
    let dir = if dir.as_os_str().is_empty() {
        Path::new(".")
    } else {
        dir
    };
    let names = regular_file_names(dir)?;
    let mut removed = Vec::new();
    for name in excess_backups(&names, file_name, keep) {
        let path = dir.join(name);
        match fs::remove_file(&path) {
            Ok(()) => removed.push(path),
            Err(error) => {
                log_error!(
                    "hooks",
                    "Não consegui apagar o backup antigo {name}: {error}"
                )
            }
        }
    }
    Ok(removed)
}

/// Nomes (UTF-8) dos arquivos comuns da pasta; links e pastas ficam de fora.
fn regular_file_names(dir: &Path) -> io::Result<Vec<String>> {
    let mut names = Vec::new();
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        // `file_type` da entrada não segue links: um link para arquivo não conta como arquivo.
        if !entry.file_type()?.is_file() {
            continue;
        }
        if let Ok(name) = entry.file_name().into_string() {
            names.push(name);
        }
    }
    Ok(names)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    fn names(list: &[&str]) -> Vec<String> {
        list.iter().map(|name| name.to_string()).collect()
    }

    #[test]
    fn reconhece_so_o_formato_exato() {
        let file = "settings.json";
        assert_eq!(
            backup_key("settings.json.claudepet-backup-17", file),
            Some((17, 0))
        );
        assert_eq!(
            backup_key("settings.json.claudepet-backup-17-3", file),
            Some((17, 3))
        );
        for name in [
            "settings.json",
            "settings.json.claudepet-backup-",
            "settings.json.claudepet-backup-abc",
            "settings.json.claudepet-backup-17-",
            "settings.json.claudepet-backup-17-3-1",
            "settings.json.claudepet-backup-+17",
            "settings.json.claudepet-backup-17.bak",
            "outro.json.claudepet-backup-17",
            "Settings.json.claudepet-backup-17",
            "xsettings.json.claudepet-backup-17",
        ] {
            assert_eq!(backup_key(name, file), None, "{name}");
        }
    }

    #[test]
    fn sobram_os_mais_recentes_pela_data_do_nome() {
        let list = names(&[
            "settings.json.claudepet-backup-100",
            "settings.json.claudepet-backup-300",
            "settings.json.claudepet-backup-200-1",
            "settings.json.claudepet-backup-200",
            "settings.json",
            "notas.txt",
        ]);
        assert_eq!(
            excess_backups(&list, "settings.json", 2),
            [
                "settings.json.claudepet-backup-100",
                "settings.json.claudepet-backup-200"
            ]
        );
        assert!(excess_backups(&list, "settings.json", 5).is_empty());
    }

    fn touch(dir: &Path, name: &str) {
        fs::write(dir.join(name), name).unwrap();
    }

    fn listing(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(dir)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().into_string().unwrap())
            .collect();
        names.sort();
        names
    }

    #[test]
    fn apaga_so_os_backups_antigos_e_nada_mais() {
        let dir = TempDir::new().unwrap();
        let settings = dir.path().join("settings.json");
        touch(dir.path(), "settings.json");
        for secs in 1..=7 {
            touch(
                dir.path(),
                &format!("settings.json.claudepet-backup-{secs}"),
            );
        }
        touch(dir.path(), "settings.json.claudepet-backup-abc");
        touch(dir.path(), "outro.json.claudepet-backup-1");
        fs::create_dir(dir.path().join("settings.json.claudepet-backup-0")).unwrap();

        let removed = prune(&settings, KEEP).unwrap();

        assert_eq!(
            removed,
            [
                dir.path().join("settings.json.claudepet-backup-1"),
                dir.path().join("settings.json.claudepet-backup-2"),
            ]
        );
        assert_eq!(
            listing(dir.path()),
            [
                "outro.json.claudepet-backup-1",
                "settings.json",
                "settings.json.claudepet-backup-0",
                "settings.json.claudepet-backup-3",
                "settings.json.claudepet-backup-4",
                "settings.json.claudepet-backup-5",
                "settings.json.claudepet-backup-6",
                "settings.json.claudepet-backup-7",
                "settings.json.claudepet-backup-abc",
            ]
        );
    }

    #[test]
    fn com_ate_cinco_backups_nada_e_apagado() {
        let dir = TempDir::new().unwrap();
        for secs in 1..=5 {
            touch(
                dir.path(),
                &format!("settings.json.claudepet-backup-{secs}"),
            );
        }
        assert!(prune(&dir.path().join("settings.json"), KEEP)
            .unwrap()
            .is_empty());
        assert_eq!(listing(dir.path()).len(), 5);
    }

    #[test]
    #[ignore = "cria link simbólico: no Windows exige o modo desenvolvedor ou administrador (rode com --ignored)"]
    fn link_com_nome_de_backup_nao_conta_nem_e_apagado() {
        let dir = TempDir::new().unwrap();
        let target = dir.path().join("alvo.txt");
        fs::write(&target, "importante").unwrap();
        std::os::windows::fs::symlink_file(
            &target,
            dir.path().join("settings.json.claudepet-backup-1"),
        )
        .unwrap();
        for secs in 2..=7 {
            touch(
                dir.path(),
                &format!("settings.json.claudepet-backup-{secs}"),
            );
        }

        let removed = prune(&dir.path().join("settings.json"), KEEP).unwrap();

        assert_eq!(
            removed,
            [dir.path().join("settings.json.claudepet-backup-2")]
        );
        assert!(fs::symlink_metadata(dir.path().join("settings.json.claudepet-backup-1")).is_ok());
        assert_eq!(fs::read_to_string(target).unwrap(), "importante");
    }
}
