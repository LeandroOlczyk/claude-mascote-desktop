//! ClaudePet: mascote em pixel art que reage aos hooks do Claude Code.
//!
//! Aqui ficam a linha de comando, a montagem do app e os comandos chamados pelo frontend
//! (`invoke`). Cada comando valida a entrada e chama o serviço do módulo responsável.

#[cfg(not(windows))]
compile_error!("O ClaudePet v1 só roda no Windows.");

// Primeiro: as macros `log_error!`/`log_info!` valem nos módulos declarados depois.
#[macro_use]
mod app_log;
mod autostart;
mod backups;
mod birthday;
mod color;
mod config;
mod connection;
mod focus;
mod fs_atomic;
pub mod hooks_installer;
mod placement;
mod pointer;
mod progress_style;
mod server;
mod single_instance;
mod skins;
mod state;
mod steps;
mod tray;
mod usage;
mod watcher;
mod win32;
mod window_pos;

use std::path::{Path, PathBuf};
use std::time::{Duration, Instant, SystemTime};

use tauri::{AppHandle, Manager, State, WebviewWindow};

use config::Settings;
use connection::{Connection, ConnectionStatus};
use skins::{Roots, SkinPayload};
use state::{SettingsStore, WindowState};
use tray::TrayMenu;
use usage::Transcripts;

/// Porta padrão do servidor local que recebe os hooks.
pub const DEFAULT_PORT: u16 = 47823;

pub(crate) const MAIN_WINDOW: &str = "main";

/// Limites do tamanho do conteúdo da janela, em pixels lógicos. O máximo também limita o ponto
/// de pega do arrasto (que fica dentro da janela).
const MIN_CONTENT: f64 = 96.0;
pub(crate) const MAX_CONTENT: f64 = 640.0;

type SetupResult = Result<(), Box<dyn std::error::Error>>;

/// Se há ligação com o Claude Code, para o frontend consultar na inicialização (um evento emitido
/// antes de ele começar a escutar se perderia).
#[tauri::command]
fn connection_status(connection: State<'_, Connection>) -> ConnectionStatus {
    connection.status()
}

#[tauri::command]
fn get_settings(store: State<'_, SettingsStore>) -> Settings {
    store.get()
}

/// Lê o personagem fora da thread principal (até 8 MB de imagem).
#[tauri::command]
async fn load_skin(nome: String, roots: State<'_, Roots>) -> Result<SkinPayload, String> {
    skins::load(&roots, &nome).map_err(|error| {
        log_error!("skins", "Não consegui abrir o personagem: {error}.");
        format!("Não consegui abrir o personagem: {error}.")
    })
}

#[tauri::command]
fn set_click_through(
    ignore: bool,
    window: WebviewWindow,
    state: State<'_, WindowState>,
) -> Result<(), String> {
    pointer::set_click_through(&window, &state, ignore).map_err(|error| {
        log_error!("pointer", "falha ao mudar o click-through: {error}");
        format!("Não consegui mudar os cliques do mascote: {error}.")
    })
}

/// `grab_x`/`grab_y`: ponto (lógico, relativo à janela) em que o mascote foi pego.
#[tauri::command]
fn start_drag(app: AppHandle, grab_x: f64, grab_y: f64) -> Result<(), String> {
    let grab = pointer::validate_grab(grab_x, grab_y);
    if grab.is_none() {
        log_error!(
            "drag",
            "ponto de pega fora da janela; arrastando pela posição atual do cursor"
        );
    }
    pointer::start_drag(&app, grab)
}

/// Abre o menu da bandeja no cursor. Espera (fora da thread principal) o menu fechar e então
/// devolve o primeiro plano à janela que o tinha antes, na thread principal (que tem fila de
/// mensagens, como o `AttachThreadInput` do plano B exige).
#[tauri::command]
async fn open_menu(
    window: WebviewWindow,
    menu: State<'_, TrayMenu>,
    state: State<'_, WindowState>,
) -> Result<(), String> {
    let previous = win32::foreground_window();
    window.popup_menu(&menu.menu).map_err(|error| {
        log_error!("bandeja", "falha ao abrir o menu: {error}");
        format!("Não consegui abrir o menu: {error}. Use o ícone da bandeja.")
    })?;
    let own = state.hwnd;
    window
        .run_on_main_thread(move || focus::restore_foreground(previous, own))
        .map_err(|error| {
            log_error!("foco", "falha ao devolver o primeiro plano: {error}");
            format!("Não consegui devolver o foco à janela anterior: {error}.")
        })
}

/// Traz para a frente a janela que espera o usuário (clique na lâmpada). Roda na thread
/// principal: é rápido e o plano B (`AttachThreadInput`) precisa de uma thread com fila de
/// mensagens. No máximo uma vez a cada 500 ms (os pedidos a mais devolvem `false`).
#[tauri::command]
fn focus_waiting_window(
    project: Option<String>,
    state: State<'_, WindowState>,
    throttle: State<'_, focus::Throttle>,
) -> bool {
    if !throttle.try_pass(Instant::now(), focus::FOCUS_MIN_INTERVAL) {
        return false;
    }
    focus::focus_waiting_window(state.hwnd, project.as_deref())
}

/// Tokens novos da tarefa que começou há `ago_ms`; `None` se não der para contar.
#[tauri::command]
async fn task_tokens(session_id: String, ago_ms: u64, app: AppHandle) -> Option<u64> {
    let since = SystemTime::now().checked_sub(Duration::from_millis(ago_ms))?;
    count_tokens(app, move |all| all.task_tokens(&session_id, since)).await
}

/// O tamanho da conversa, em tokens; `None` se não der para saber.
#[tauri::command]
async fn conversation_tokens(session_id: String, app: AppHandle) -> Option<u64> {
    count_tokens(app, move |all| all.conversation_tokens(&session_id)).await
}

/// Lê os arquivos (podem ter dezenas de MB) numa thread própria para isso.
async fn count_tokens(
    app: AppHandle,
    count: impl FnOnce(&Transcripts) -> Option<u64> + Send + 'static,
) -> Option<u64> {
    let counting = tauri::async_runtime::spawn_blocking(move || count(&app.state::<Transcripts>()));
    counting.await.unwrap_or_else(|error| {
        log_error!("tokens", "a contagem parou no meio: {error}");
        None
    })
}

/// Ajusta a janela ao conteúdo (sprite, objetos e balão), mantendo o canto ancorado.
#[tauri::command]
fn set_content_size(
    width: f64,
    height: f64,
    window: WebviewWindow,
    store: State<'_, SettingsStore>,
) -> Result<(), String> {
    let (Some(width), Some(height)) = (clamp_content(width), clamp_content(height)) else {
        return Err("Tamanho inválido para a janela do mascote.".to_owned());
    };
    placement::resize(&window, store.get().canto, width, height).map_err(|error| {
        log_error!("janela", "falha ao redimensionar: {error}");
        format!("Não consegui ajustar o tamanho do mascote: {error}.")
    })
}

/// Limita a 96–640 px lógicos; valor que não é número finito é recusado.
fn clamp_content(value: f64) -> Option<f64> {
    value
        .is_finite()
        .then(|| value.clamp(MIN_CONTENT, MAX_CONTENT))
}

/// Ponto de entrada: trata a linha de comando de hooks e, se não for o caso, abre o mascote.
pub fn run() {
    app_log::init(
        config::app_data_dir(config::process_env),
        config::process_env("USERPROFILE"),
    );
    let args: Vec<String> = std::env::args().skip(1).collect();
    if !args.is_empty() {
        attach_parent_console();
        if let Some(code) = hooks_installer::run_cli(&args) {
            std::process::exit(code);
        }
    }
    match single_instance::acquire() {
        Ok(single_instance::Launch::AlreadyRunning) => {
            log_info!("app", "já havia um ClaudePet aberto; este fechou");
        }
        Ok(single_instance::Launch::First(instance)) => run_app(Some(instance)),
        Err(error) => {
            log_error!(
                "app",
                "não consegui conferir se já havia um ClaudePet aberto: {error}"
            );
            run_app(None);
        }
    }
}

/// O release usa `windows_subsystem = "windows"` (sem console); anexa ao terminal de quem chamou
/// para a saída do instalador de hooks aparecer.
fn attach_parent_console() {
    use windows_sys::Win32::System::Console::{AttachConsole, ATTACH_PARENT_PROCESS};
    // SAFETY: chamada simples da API do Windows, sem ponteiros; falhar (sem terminal pai) é aceitável.
    unsafe {
        AttachConsole(ATTACH_PARENT_PROCESS);
    }
}

fn run_app(instance: Option<single_instance::Instance>) {
    let result = tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            connection_status,
            get_settings,
            load_skin,
            set_click_through,
            start_drag,
            open_menu,
            focus_waiting_window,
            task_tokens,
            conversation_tokens,
            set_content_size
        ])
        .setup(move |app| {
            setup(app.handle())?;
            if let Some(instance) = instance {
                let handle = app.handle().clone();
                instance.listen(move || {
                    let app = handle.clone();
                    if let Err(error) = handle.run_on_main_thread(move || tray::show(&app)) {
                        log_error!("app", "não consegui mostrar o mascote: {error}");
                    }
                })?;
            }
            Ok(())
        })
        .run(tauri::generate_context!());
    if let Err(err) = result {
        log_error!("app", "Erro ao iniciar o ClaudePet: {err}");
        std::process::exit(1);
    }
}

fn setup(app: &AppHandle) -> SetupResult {
    let window = app
        .get_webview_window(MAIN_WINDOW)
        .ok_or("A janela do mascote não foi encontrada.")?;
    let hwnd = window.hwnd()?.0 as isize;
    // O clique no mascote nunca ativa a janela (o foco fica no terminal).
    if !win32::prevent_mouse_activation(hwnd) {
        log_error!(
            "janela",
            "Não consegui impedir a ativação pelo clique; o mascote pode pegar o foco."
        );
    }
    // Cliques atravessam o mascote até o frontend pedir o contrário (cursor sobre o corpo).
    window.set_ignore_cursor_events(true)?;
    app.manage(WindowState::new(hwnd));

    let store = SettingsStore::load(config::config_path(config::process_env));
    let settings = store.get();
    app.manage(store);
    placement::place(&window, settings.canto, settings.posicao)?;

    let roots = skin_roots(app);
    let characters: Vec<tray::Character> = skins::list(&roots)
        .into_iter()
        .map(|name| tray::Character {
            label: skins::label(&roots, &name),
            name,
        })
        .collect();
    app.manage(roots);
    app.manage(focus::Throttle::default());

    let claude_settings = hooks_installer::user_settings_path();
    let conversations = claude_settings
        .as_deref()
        .and_then(Path::parent)
        .map(|dir| dir.join("projects"));
    app.manage(Transcripts::new(conversations));
    let port = config::configured_port(config::process_env);
    app.manage(Connection::new(
        server::start(app.clone(), port),
        claude_settings,
    ));

    tray::setup(app, &characters)?;
    window.show()?;
    pointer::start_sampling(app.clone(), hwnd);
    watcher::start(app.clone());
    connection::start(app.clone());
    // Em desenvolvimento não pergunta: o exe de debug não deve abrir com o Windows.
    if !cfg!(debug_assertions) {
        if let Some(path) = config::config_path(config::process_env) {
            tray::ask_autostart(app.clone(), path);
        }
    }
    Ok(())
}

/// Pasta de skins do usuário e a empacotada. Em debug, a empacotada é a do projeto (a cópia em
/// `target/debug` não apaga arquivos removidos).
fn skin_roots(app: &AppHandle) -> Roots {
    let user = config::app_data_dir(config::process_env).map(|dir| dir.join("skins"));
    let bundled = if cfg!(debug_assertions) {
        Some(
            PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                .join("..")
                .join("skins"),
        )
    } else {
        match app.path().resource_dir() {
            Ok(dir) => Some(dir.join("skins")),
            Err(error) => {
                log_error!(
                    "skins",
                    "Pasta de recursos do app indisponível: {error}. Reinstale o ClaudePet."
                );
                None
            }
        }
    };
    Roots {
        user,
        bundled: bundled.into_iter().collect(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tamanho_do_conteudo_fica_entre_96_e_640() {
        assert_eq!(clamp_content(10.0), Some(96.0));
        assert_eq!(clamp_content(300.5), Some(300.5));
        assert_eq!(clamp_content(5000.0), Some(640.0));
        assert_eq!(clamp_content(-1.0), Some(96.0));
        assert_eq!(clamp_content(f64::NAN), None);
        assert_eq!(clamp_content(f64::INFINITY), None);
    }
}
