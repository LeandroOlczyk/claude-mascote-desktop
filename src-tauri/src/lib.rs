//! ClaudePet: mascote em pixel art que reage aos hooks do Claude Code.

mod config;
pub mod hooks_installer;
mod server;
mod window_pos;

use tauri::menu::{Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Manager, PhysicalPosition, State, WebviewWindow};

use server::ServerStatus;

/// Porta padrão do servidor local que recebe os hooks.
pub const DEFAULT_PORT: u16 = 47823;

const MAIN_WINDOW: &str = "main";
const MENU_TOGGLE: &str = "toggle";
const MENU_QUIT: &str = "quit";
const TEXT_HIDE: &str = "Ocultar mascote";
const TEXT_SHOW: &str = "Mostrar mascote";

type SetupResult = Result<(), Box<dyn std::error::Error>>;

/// Estado do servidor, para o frontend consultar na inicialização (um evento emitido antes de ele
/// começar a escutar se perderia).
#[tauri::command]
fn server_status(status: State<'_, ServerStatus>) -> ServerStatus {
    status.inner().clone()
}

/// Ponto de entrada: trata a linha de comando de hooks e, se não for o caso, abre o mascote.
pub fn run() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if !args.is_empty() {
        attach_parent_console();
        if let Some(code) = hooks_installer::run_cli(&args) {
            std::process::exit(code);
        }
    }
    run_app();
}

/// O release usa `windows_subsystem = "windows"` (sem console); anexa ao terminal de quem chamou
/// para a saída do instalador de hooks aparecer.
#[cfg(windows)]
fn attach_parent_console() {
    use windows_sys::Win32::System::Console::{AttachConsole, ATTACH_PARENT_PROCESS};
    // SAFETY: chamada simples da API do Windows, sem ponteiros; falhar (sem terminal pai) é aceitável.
    unsafe {
        AttachConsole(ATTACH_PARENT_PROCESS);
    }
}

#[cfg(not(windows))]
fn attach_parent_console() {}

fn run_app() {
    let result = tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![server_status])
        .setup(|app| {
            let window = app
                .get_webview_window(MAIN_WINDOW)
                .ok_or("A janela do mascote não foi encontrada.")?;
            // Cliques atravessam o mascote: ele nunca atrapalha o uso do PC.
            window.set_ignore_cursor_events(true)?;
            place_in_corner(&window)?;
            window.show()?;
            setup_tray(app.handle(), window)?;
            let port = config::configured_port(config::process_env);
            let status = server::start(app.handle().clone(), port);
            app.manage(status);
            Ok(())
        })
        .run(tauri::generate_context!());
    if let Err(err) = result {
        eprintln!("Erro ao iniciar o ClaudePet: {err}");
        std::process::exit(1);
    }
}

/// Posiciona a janela no canto padrão da área de trabalho (sem a barra de tarefas), em pixels físicos.
fn place_in_corner(window: &WebviewWindow) -> SetupResult {
    let monitor = window
        .primary_monitor()?
        .ok_or("Nenhum monitor encontrado para posicionar o mascote.")?;
    let size = window.outer_size()?;
    let margin = window_pos::scaled_margin(window_pos::LOGICAL_MARGIN, monitor.scale_factor());
    let point = window_pos::compute_position(
        window_pos::work_area_of(&monitor),
        window_pos::Size {
            width: i32::try_from(size.width)?,
            height: i32::try_from(size.height)?,
        },
        window_pos::DEFAULT_CORNER,
        margin,
    );
    window.set_position(PhysicalPosition::new(point.x, point.y))?;
    Ok(())
}

/// Ícone da bandeja com "Ocultar/Mostrar mascote" (o texto acompanha o estado) e "Sair".
fn setup_tray(app: &AppHandle, window: WebviewWindow) -> SetupResult {
    let toggle = MenuItem::with_id(app, MENU_TOGGLE, TEXT_HIDE, true, None::<&str>)?;
    let quit = MenuItem::with_id(app, MENU_QUIT, "Sair", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&toggle, &quit])?;
    let icon = app
        .default_window_icon()
        .cloned()
        .ok_or("O ícone do aplicativo não foi encontrado. Gere os ícones antes de compilar.")?;

    TrayIconBuilder::new()
        .icon(icon)
        .tooltip("ClaudePet")
        .menu(&menu)
        .on_menu_event(move |app, event| match event.id().as_ref() {
            MENU_TOGGLE => {
                if let Err(err) = toggle_mascot(&window, &toggle) {
                    eprintln!("Não foi possível alternar o mascote: {err}");
                }
            }
            MENU_QUIT => app.exit(0),
            _ => {}
        })
        .build(app)?;
    Ok(())
}

fn toggle_mascot(window: &WebviewWindow, item: &MenuItem<tauri::Wry>) -> SetupResult {
    if window.is_visible()? {
        window.hide()?;
        item.set_text(TEXT_SHOW)?;
    } else {
        window.show()?;
        item.set_text(TEXT_HIDE)?;
    }
    Ok(())
}
