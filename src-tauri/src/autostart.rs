//! "Iniciar com o Windows": o valor `ClaudePet` em `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`
//! com o caminho do exe entre aspas. O registro é a fonte da verdade: a marca do menu é lida dele
//! ao montar o menu e depois de cada troca. O instalador nunca liga por conta própria
//! (só mantém a escolha ao atualizar, `windows/hooks.nsh`): o app pergunta uma vez, na primeira abertura.
//!
//! O acesso ao registro fica atrás de [`RunEntry`]: a regra é testada com um registro em memória.

use std::fmt;
use std::io;
use std::path::Path;

use crate::config::ConfigError;
use crate::win32;

/// Chave do Windows com os programas que abrem no login do usuário.
const RUN_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
/// Nome do valor (o mesmo que o instalador usa).
const RUN_VALUE: &str = "ClaudePet";

/// Aviso no balão quando a troca falha (o motivo vai para o log).
pub const TOGGLE_FAILED: &str =
    "Não consegui mudar \"Iniciar com o Windows\". Tente de novo; o motivo está no claudepet.log.";

/// Chave do config.json que guarda se a pergunta da primeira abertura já foi feita.
pub const ASKED_KEY: &str = "perguntouIniciarComWindows";
pub const QUESTION: &str = "Quer que o ClaudePet abra sozinho quando você ligar o computador?\n\n\
     Você pode mudar isso depois: clique com o botão direito no mascote e use \"Iniciar com o Windows\".";

/// A entrada do ClaudePet na chave Run.
pub trait RunEntry {
    /// O comando gravado, ou `None` se a entrada não existe.
    fn read(&self) -> io::Result<Option<String>>;
    fn write(&self, command: &str) -> io::Result<()>;
    /// Apagar o que já não existe não é erro.
    fn remove(&self) -> io::Result<()>;
}

/// A entrada real, no registro do usuário (sem administrador).
pub struct RegistryRunEntry;

impl RunEntry for RegistryRunEntry {
    fn read(&self) -> io::Result<Option<String>> {
        win32::read_user_registry_text(RUN_KEY, RUN_VALUE)
    }

    fn write(&self, command: &str) -> io::Result<()> {
        win32::write_user_registry_text(RUN_KEY, RUN_VALUE, command)
    }

    fn remove(&self) -> io::Result<()> {
        win32::delete_user_registry_value(RUN_KEY, RUN_VALUE)
    }
}

#[derive(Debug)]
pub enum AutostartError {
    /// O caminho do exe não pôde ser descoberto ou não serve para a linha de comando.
    ExePath(String),
    Registry(io::Error),
    Config(ConfigError),
}

impl fmt::Display for AutostartError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            AutostartError::ExePath(problem) => {
                write!(f, "caminho do programa inválido: {problem}")
            }
            AutostartError::Registry(error) => write!(f, "erro no registro do Windows: {error}"),
            AutostartError::Config(error) => write!(f, "{error}"),
        }
    }
}

impl From<io::Error> for AutostartError {
    fn from(error: io::Error) -> Self {
        AutostartError::Registry(error)
    }
}

impl From<ConfigError> for AutostartError {
    fn from(error: ConfigError) -> Self {
        AutostartError::Config(error)
    }
}

/// Ligado = a entrada existe (seja qual for o caminho gravado).
pub fn is_enabled(entry: &impl RunEntry) -> io::Result<bool> {
    entry.read().map(|command| command.is_some())
}

/// Inverte a escolha e devolve o estado relido do registro.
pub fn toggle(entry: &impl RunEntry, exe: &Path) -> Result<bool, AutostartError> {
    if is_enabled(entry)? {
        entry.remove()?;
    } else {
        enable(entry, exe)?;
    }
    Ok(is_enabled(entry)?)
}

pub fn enable(entry: &impl RunEntry, exe: &Path) -> Result<(), AutostartError> {
    Ok(entry.write(&command_line(exe)?)?)
}

/// Primeira abertura: pergunta uma vez se o app deve abrir com o Windows e só liga com um "sim".
/// `mark_asked` guarda que a pergunta foi feita (`false` = já tinha sido) e roda antes de perguntar:
/// se não der para guardar, não pergunta, para não repetir a cada abertura. Devolve se ligou.
pub fn ask_once<E>(
    entry: &impl RunEntry,
    exe: &Path,
    mark_asked: impl FnOnce() -> Result<bool, E>,
    ask: impl FnOnce() -> bool,
) -> Result<bool, AutostartError>
where
    AutostartError: From<E>,
{
    // A marca vem antes: quem já tem a entrada e a desligar pelo menu não é perguntado depois.
    if !mark_asked()? || is_enabled(entry)? || !ask() {
        return Ok(false);
    }
    enable(entry, exe)?;
    Ok(true)
}

/// O exe entre aspas (caminhos com espaço). Só caminho absoluto e sem aspas dentro, para a
/// linha de comando não poder ser quebrada.
fn command_line(exe: &Path) -> Result<String, AutostartError> {
    let text = exe
        .to_str()
        .ok_or_else(|| AutostartError::ExePath("não é texto Unicode".to_owned()))?;
    if !exe.is_absolute() {
        return Err(AutostartError::ExePath("não é absoluto".to_owned()));
    }
    if text.contains('"') {
        return Err(AutostartError::ExePath("contém aspas".to_owned()));
    }
    Ok(format!("\"{text}\""))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    /// Registro em memória; `broken` faz gravar e apagar falharem.
    #[derive(Default)]
    struct FakeRun {
        value: RefCell<Option<String>>,
        broken: bool,
    }

    impl FakeRun {
        fn with(value: &str) -> Self {
            Self {
                value: RefCell::new(Some(value.to_owned())),
                broken: false,
            }
        }

        fn check(&self) -> io::Result<()> {
            if self.broken {
                Err(io::Error::from(io::ErrorKind::PermissionDenied))
            } else {
                Ok(())
            }
        }
    }

    impl RunEntry for FakeRun {
        fn read(&self) -> io::Result<Option<String>> {
            Ok(self.value.borrow().clone())
        }

        fn write(&self, command: &str) -> io::Result<()> {
            self.check()?;
            *self.value.borrow_mut() = Some(command.to_owned());
            Ok(())
        }

        fn remove(&self) -> io::Result<()> {
            self.check()?;
            *self.value.borrow_mut() = None;
            Ok(())
        }
    }

    const EXE: &str = r"C:\Users\Fulano\AppData\Local\ClaudePet\ClaudePet.exe";

    #[test]
    fn ligar_grava_o_caminho_atual_entre_aspas() {
        let run = FakeRun::default();
        assert!(!is_enabled(&run).unwrap());

        assert!(toggle(&run, Path::new(EXE)).unwrap());

        assert_eq!(
            run.value.borrow().as_deref(),
            Some(format!("\"{EXE}\"").as_str())
        );
    }

    fn ask_with(run: &FakeRun, first_time: bool, answer: bool) -> (bool, bool) {
        let asked = std::cell::Cell::new(false);
        let enabled = ask_once(
            run,
            Path::new(EXE),
            || Ok::<_, ConfigError>(first_time),
            || {
                asked.set(true);
                answer
            },
        );
        (asked.get(), enabled.unwrap())
    }

    #[test]
    fn primeira_abertura_so_liga_com_um_sim() {
        let run = FakeRun::default();
        assert_eq!(ask_with(&run, true, false), (true, false));
        assert!(!is_enabled(&run).unwrap());
        assert_eq!(ask_with(&run, true, true), (true, true));
        assert!(is_enabled(&run).unwrap());
    }

    #[test]
    fn nao_pergunta_de_novo_nem_com_a_entrada_ja_ligada() {
        assert_eq!(ask_with(&FakeRun::default(), false, true), (false, false));
        assert_eq!(ask_with(&FakeRun::with("x"), true, true), (false, false));
    }

    #[test]
    fn com_a_entrada_ja_ligada_a_marca_e_gravada() {
        let marked = std::cell::Cell::new(false);
        let mark = || {
            marked.set(true);
            Ok::<_, ConfigError>(true)
        };
        ask_once(&FakeRun::with("x"), Path::new(EXE), mark, || true).unwrap();
        assert!(marked.get());
    }

    #[test]
    fn sem_conseguir_guardar_a_marca_nao_pergunta() {
        let run = FakeRun::default();
        let result = ask_once(
            &run,
            Path::new(EXE),
            || Err(ConfigError::TooLarge),
            || panic!("não devia perguntar"),
        );
        assert!(matches!(result, Err(AutostartError::Config(_))));
        assert!(!is_enabled(&run).unwrap());
    }

    #[test]
    fn desligar_apaga_a_entrada_mesmo_com_caminho_antigo() {
        let run = FakeRun::with(r#""D:\velho\ClaudePet.exe""#);
        assert!(is_enabled(&run).unwrap());

        assert!(!toggle(&run, Path::new(EXE)).unwrap());

        assert_eq!(*run.value.borrow(), None);
    }

    #[test]
    fn falha_no_registro_vira_erro_e_nada_muda() {
        let run = FakeRun {
            broken: true,
            ..FakeRun::default()
        };
        let error = toggle(&run, Path::new(EXE)).unwrap_err();
        assert!(matches!(error, AutostartError::Registry(_)), "{error}");
        assert_eq!(*run.value.borrow(), None);
    }

    #[test]
    fn caminho_relativo_ou_com_aspas_e_recusado_sem_gravar() {
        let run = FakeRun::default();
        for exe in [r"ClaudePet.exe", r#"C:\a"b\ClaudePet.exe"#] {
            let error = toggle(&run, Path::new(exe)).unwrap_err();
            assert!(matches!(error, AutostartError::ExePath(_)), "{error}");
        }
        assert_eq!(*run.value.borrow(), None);
    }

    #[test]
    fn caminho_com_espaco_fica_entre_aspas() {
        assert_eq!(
            command_line(Path::new(r"C:\Program Files\Claude Pet\ClaudePet.exe")).unwrap(),
            r#""C:\Program Files\Claude Pet\ClaudePet.exe""#
        );
    }

    #[test]
    fn aviso_de_falha_cabe_no_balao() {
        assert!(TOGGLE_FAILED.chars().count() <= 110);
    }
}
