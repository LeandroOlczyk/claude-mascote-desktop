//! O mascote está recebendo os eventos do Claude Code? Não está quando o servidor local não subiu ou
//! quando o settings.json não tem os hooks na porta dele. O frontend pergunta na partida
//! (`connection_status`) e depois ouve as mudanças (`connection`). Ficar sem eventos não conta: pode
//! ser só o Claude parado.

use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::thread;
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

use crate::hooks_installer;
use crate::server::ServerStatus;

const CHECK_INTERVAL: Duration = Duration::from_secs(10);
const CONNECTION_EVENT: &str = "connection";

// Textos do balão: até 110 caracteres, para caber em 4 linhas de ~32 (os testes conferem).
const SERVER_DOWN: &str = "Não consigo ouvir o Claude. Feche o ClaudePet e abra de novo. \
     Se continuar, reinicie o computador.";
const HOOKS_MISSING: &str = "Estou desligado do Claude Code. No botão direito, escolha \
     \"Reinstalar hooks do Claude Code\".";

/// O que o frontend recebe: `message` diz por que não há ligação e o que fazer; `None`, está ligado.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct ConnectionStatus {
    message: Option<&'static str>,
}

impl ConnectionStatus {
    const CONNECTED: Self = Self { message: None };

    const fn down(message: &'static str) -> Self {
        Self {
            message: Some(message),
        }
    }
}

#[derive(Debug)]
struct LastCheck {
    status: ConnectionStatus,
    /// A última leitura não achou os hooks.
    missing: bool,
    /// A última leitura do settings.json falhou (e já foi para o log).
    unreadable: bool,
}

pub struct Connection {
    server: ServerStatus,
    /// settings.json do Claude Code; `None` se não dá para saber onde ele fica.
    settings: Option<PathBuf>,
    last: Mutex<LastCheck>,
}

impl Connection {
    pub fn new(server: ServerStatus, settings: Option<PathBuf>) -> Self {
        let connection = Self {
            server,
            settings,
            // A primeira conferência decide sozinha; as outras precisam se confirmar.
            last: Mutex::new(LastCheck {
                status: ConnectionStatus::CONNECTED,
                missing: true,
                unreadable: false,
            }),
        };
        connection.refresh(|_| {});
        connection
    }

    pub fn port(&self) -> u16 {
        self.server.port
    }

    pub fn status(&self) -> ConnectionStatus {
        self.lock().status
    }

    /// Por que não há ligação e o que fazer; `None`, há.
    pub fn problem(&self) -> Option<&'static str> {
        self.status().message
    }

    /// Confere de novo e, se mudou, registra no log e chama `on_change` com o mutex preso: dois
    /// avisos nunca saem trocados.
    fn refresh(&self, on_change: impl FnOnce(ConnectionStatus)) {
        let mut last = self.lock();
        let status = self.check(&mut last);
        if status != last.status {
            last.status = status;
            match status.message {
                None => log_info!("conexao", "ligado ao Claude Code"),
                Some(message) => log_error!("conexao", "sem ligação: {message}"),
            }
            on_change(status);
        }
    }

    fn check(&self, last: &mut LastCheck) -> ConnectionStatus {
        if !self.server.ok {
            return ConnectionStatus::down(SERVER_DOWN);
        }
        let Some(path) = &self.settings else {
            return last.status;
        };
        match hooks_installer::installed_for(path, self.server.port) {
            Ok(installed) => {
                last.unreadable = false;
                let missing_before = std::mem::replace(&mut last.missing, !installed);
                match (installed, missing_before) {
                    (true, _) => ConnectionStatus::CONNECTED,
                    (false, true) => ConnectionStatus::down(HOOKS_MISSING),
                    // Pode ser só o meio de uma gravação: espera a próxima conferência confirmar.
                    (false, false) => last.status,
                }
            }
            // Pode estar sendo gravado agora: vale a última resposta.
            Err(error) => {
                if !last.unreadable {
                    log_error!("conexao", "Não consegui conferir os hooks: {error}");
                }
                last.unreadable = true;
                last.status
            }
        }
    }

    fn lock(&self) -> MutexGuard<'_, LastCheck> {
        // Uma thread que entrou em pânico não deixa o estado pela metade (só atribuições).
        self.last.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

/// Confere a ligação agora e avisa o frontend se ela mudou.
pub fn refresh(app: &AppHandle) {
    app.state::<Connection>().refresh(|status| {
        if let Err(error) = app.emit(CONNECTION_EVENT, status) {
            log_error!("conexao", "falha ao emitir {CONNECTION_EVENT}: {error}");
        }
    });
}

/// Sobe a thread que confere a ligação de tempos em tempos. Sem servidor não há o que conferir: só
/// reabrir o app resolve.
pub fn start(app: AppHandle) {
    if !app.state::<Connection>().server.ok {
        return;
    }
    let spawned = thread::Builder::new()
        .name("claudepet-conexao".into())
        .spawn(move || loop {
            thread::sleep(CHECK_INTERVAL);
            refresh(&app);
        });
    if let Err(error) = spawned {
        log_error!("conexao", "Não consegui vigiar a ligação: {error}.");
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::Path;
    use tempfile::TempDir;

    const PORT: u16 = 47900;
    const UP: ServerStatus = ServerStatus {
        ok: true,
        port: PORT,
    };

    fn with_hooks(port: u16) -> String {
        format!(
            r#"{{"hooks":{{"Stop":[{{"hooks":[{{"type":"command",
                "command":"curl -H \"X-ClaudePet: 1\" http://127.0.0.1:{port}/event || true"}}]}}]}}}}"#
        )
    }

    fn connection_at(path: &Path) -> Connection {
        Connection::new(UP, Some(path.to_path_buf()))
    }

    /// Confere e devolve o que seria enviado ao frontend.
    fn refreshed(connection: &Connection) -> Option<ConnectionStatus> {
        let mut sent = None;
        connection.refresh(|status| sent = Some(status));
        sent
    }

    #[test]
    fn hooks_na_porta_do_app_ligam_e_so_as_mudancas_sao_avisadas() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("settings.json");
        let connection = connection_at(&path);
        assert_eq!(
            connection.status(),
            ConnectionStatus::down(HOOKS_MISSING),
            "sem o arquivo"
        );
        assert_eq!(refreshed(&connection), None);

        fs::write(&path, with_hooks(PORT)).unwrap();
        assert_eq!(refreshed(&connection), Some(ConnectionStatus::CONNECTED));
        assert_eq!(refreshed(&connection), None);

        for without in ["{}", "", &with_hooks(PORT + 1)] {
            fs::write(&path, without).unwrap();
            assert_eq!(refreshed(&connection), None, "espera confirmar: {without}");
            assert_eq!(
                refreshed(&connection),
                Some(ConnectionStatus::down(HOOKS_MISSING)),
                "{without}"
            );
            fs::write(&path, with_hooks(PORT)).unwrap();
            assert_eq!(refreshed(&connection), Some(ConnectionStatus::CONNECTED));
        }
    }

    #[test]
    fn arquivo_ilegivel_mantem_a_ultima_resposta() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("settings.json");
        fs::write(&path, with_hooks(PORT)).unwrap();
        let connection = connection_at(&path);

        fs::write(&path, "{ \"hooks\": ").unwrap();
        assert_eq!(refreshed(&connection), None);
        assert_eq!(connection.status(), ConnectionStatus::CONNECTED);
        assert!(connection.lock().unreadable);

        fs::write(&path, "{}").unwrap();
        assert_eq!(refreshed(&connection), None);
        assert_eq!(
            refreshed(&connection),
            Some(ConnectionStatus::down(HOOKS_MISSING))
        );
        assert!(!connection.lock().unreadable);
    }

    #[test]
    fn um_arquivo_pego_no_meio_da_gravacao_nao_derruba_a_ligacao() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("settings.json");
        fs::write(&path, with_hooks(PORT)).unwrap();
        let connection = connection_at(&path);
        for _ in 0..2 {
            fs::write(&path, "").unwrap();
            assert_eq!(refreshed(&connection), None);
            fs::write(&path, with_hooks(PORT)).unwrap();
            assert_eq!(refreshed(&connection), None);
        }
        assert_eq!(connection.problem(), None);
    }

    #[test]
    fn sem_servidor_nao_ha_ligacao_nem_com_os_hooks() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("settings.json");
        fs::write(&path, with_hooks(PORT)).unwrap();
        let down = ServerStatus { ok: false, ..UP };
        assert_eq!(
            Connection::new(down, Some(path)).status(),
            ConnectionStatus::down(SERVER_DOWN)
        );
    }

    #[test]
    fn sem_saber_onde_fica_o_arquivo_nao_acusa_nada() {
        assert_eq!(
            Connection::new(UP, None).status(),
            ConnectionStatus::CONNECTED
        );
    }

    #[test]
    fn contrato_e_tamanho_dos_textos() {
        assert_eq!(
            serde_json::to_value(ConnectionStatus::CONNECTED).unwrap(),
            serde_json::json!({ "message": null })
        );
        for text in [SERVER_DOWN, HOOKS_MISSING] {
            assert!(text.chars().count() <= 110, "{text}");
            assert_eq!(
                serde_json::to_value(ConnectionStatus::down(text)).unwrap(),
                serde_json::json!({ "message": text })
            );
        }
    }
}
