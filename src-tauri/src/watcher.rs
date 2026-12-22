//! Vigia a tela a cada 1,5 s: esconde o mascote quando um app em tela cheia está em primeiro
//! plano no monitor dele (e mostra de novo depois) e o reposiciona quando a resolução, a barra de
//! tarefas ou os monitores mudam. As decisões são puras; o "Ocultar" do usuário é uma marca
//! separada e nunca é desfeito por aqui.

use std::thread;
use std::time::Duration;

use tauri::{AppHandle, Manager, WebviewWindow};
use windows_sys::Win32::UI::Shell::{
    QUNS_BUSY, QUNS_PRESENTATION_MODE, QUNS_RUNNING_D3D_FULL_SCREEN,
};

use crate::state::{SettingsStore, WindowState};
use crate::window_pos::{Display, Rect};
use crate::{placement, win32, MAIN_WINDOW};

const CHECK_INTERVAL: Duration = Duration::from_millis(1500);

/// Janelas do próprio Windows que cobrem a tela sem ser "tela cheia" (área de trabalho e barra).
const SHELL_CLASSES: [&str; 3] = ["Progman", "WorkerW", "Shell_TrayWnd"];

/// A janela em primeiro plano, como o watcher a enxerga.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Foreground {
    pub class: String,
    pub rect: Rect,
    pub is_own: bool,
}

/// Há um app em tela cheia em primeiro plano no monitor do mascote?
/// A geometria (a janela cobre o monitor inteiro, fora as janelas do Windows) decide o monitor; o
/// estado do Windows confirma que é tela cheia (ocupado, Direct3D em tela cheia ou modo
/// apresentação). Se a consulta falha, vale só a geometria. Os demais estados, inclusive o
/// "horário silencioso" do Windows, não escondem.
pub fn is_fullscreen_here(
    state: Option<i32>,
    foreground: Option<&Foreground>,
    our_monitor: Option<Rect>,
) -> bool {
    let covers = match (foreground, our_monitor) {
        (Some(window), Some(monitor)) => {
            !window.is_own
                && !SHELL_CLASSES.contains(&window.class.as_str())
                && window.rect.covers(monitor)
        }
        _ => false,
    };
    let windows_says_fullscreen = match state {
        Some(state) => matches!(
            state,
            QUNS_BUSY | QUNS_RUNNING_D3D_FULL_SCREEN | QUNS_PRESENTATION_MODE
        ),
        None => true,
    };
    covers && windows_says_fullscreen
}

/// Monitores mudaram desde a última leitura (a primeira leitura não conta como mudança).
pub fn displays_changed(previous: Option<&[Display]>, now: &[Display]) -> bool {
    previous.is_some_and(|previous| previous != now)
}

/// Sobe a thread do vigia.
pub fn start(app: AppHandle) {
    let spawned = thread::Builder::new()
        .name("claudepet-watcher".into())
        .spawn(move || {
            let Some(window) = app.get_webview_window(MAIN_WINDOW) else {
                log_error!(
                    "vigia",
                    "A janela do mascote não foi encontrada; o vigia não vai rodar."
                );
                return;
            };
            let mut known_displays: Option<Vec<Display>> = None;
            loop {
                check_fullscreen(&app, &window);
                check_displays(&app, &window, &mut known_displays);
                thread::sleep(CHECK_INTERVAL);
            }
        });
    if let Err(error) = spawned {
        log_error!(
            "vigia",
            "Não consegui iniciar o vigia de tela cheia e monitores: {error}."
        );
    }
}

fn check_fullscreen(app: &AppHandle, window: &WebviewWindow) {
    let state = app.state::<WindowState>();
    let fullscreen = fullscreen_now(state.hwnd);
    state.update_visibility(
        |flags| flags.hidden_by_fullscreen = fullscreen,
        |show| apply_visibility(window, show),
    );
}

/// Há agora um app em tela cheia em primeiro plano no monitor do mascote?
pub fn fullscreen_now(own: isize) -> bool {
    is_fullscreen_here(
        win32::notification_state(),
        read_foreground(own).as_ref(),
        win32::monitor_rect(own),
    )
}

/// Mostra (de volta por cima de tudo) ou esconde a janela, com log se falhar.
pub fn apply_visibility(window: &WebviewWindow, show: bool) {
    let result = if show {
        window.show().and_then(|()| window.set_always_on_top(true))
    } else {
        window.hide()
    };
    if let Err(error) = result {
        log_error!(
            "janela",
            "Não consegui esconder ou mostrar o mascote: {error}"
        );
    }
}

fn read_foreground(own: isize) -> Option<Foreground> {
    let hwnd = win32::foreground_window();
    if hwnd == 0 {
        return None;
    }
    Some(Foreground {
        class: win32::window_class(hwnd),
        rect: win32::window_rect(hwnd)?,
        is_own: hwnd == own,
    })
}

fn check_displays(app: &AppHandle, window: &WebviewWindow, known: &mut Option<Vec<Display>>) {
    let now = match placement::displays(window) {
        Ok(now) => now,
        Err(error) => {
            log_error!("vigia", "Não consegui ler os monitores: {error}");
            return;
        }
    };
    let dragging = app.state::<WindowState>().is_dragging();
    if displays_changed(known.as_deref(), &now) && !dragging {
        let corner = app.state::<SettingsStore>().get().canto;
        if let Err(error) = placement::reposition(window, corner) {
            log_error!("vigia", "Não consegui reposicionar o mascote: {error}");
        }
    }
    *known = Some(now);
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows_sys::Win32::UI::Shell::{
        QUNS_ACCEPTS_NOTIFICATIONS, QUNS_APP, QUNS_NOT_PRESENT, QUNS_QUIET_TIME,
    };

    const MONITOR: Rect = Rect {
        x: 0,
        y: 0,
        width: 1920,
        height: 1080,
    };

    fn foreground(class: &str, rect: Rect, is_own: bool) -> Foreground {
        Foreground {
            class: class.to_owned(),
            rect,
            is_own,
        }
    }

    #[test]
    fn tela_cheia_precisa_cobrir_o_monitor_do_mascote() {
        let game = foreground("UnityWndClass", MONITOR, false);
        for state in [
            Some(QUNS_BUSY),
            Some(QUNS_RUNNING_D3D_FULL_SCREEN),
            Some(QUNS_PRESENTATION_MODE),
        ] {
            assert!(
                is_fullscreen_here(state, Some(&game), Some(MONITOR)),
                "{state:?}"
            );
        }
        // Tela cheia em outro monitor.
        let other = Rect { x: 1920, ..MONITOR };
        assert!(!is_fullscreen_here(
            Some(QUNS_BUSY),
            Some(&game),
            Some(other)
        ));
        // Janela maximizada (sem cobrir a barra de tarefas).
        let maximized = foreground(
            "Chrome_WidgetWin_1",
            Rect {
                x: -8,
                y: -8,
                width: 1936,
                height: 1048,
            },
            false,
        );
        assert!(!is_fullscreen_here(
            Some(QUNS_BUSY),
            Some(&maximized),
            Some(MONITOR)
        ));
    }

    #[test]
    fn o_estado_do_windows_confirma_e_o_horario_silencioso_nao_conta() {
        let big = foreground("Chrome_WidgetWin_1", MONITOR, false);
        for state in [
            QUNS_ACCEPTS_NOTIFICATIONS,
            QUNS_APP,
            QUNS_NOT_PRESENT,
            QUNS_QUIET_TIME,
        ] {
            assert!(
                !is_fullscreen_here(Some(state), Some(&big), Some(MONITOR)),
                "{state}"
            );
        }
        // Sem a resposta do Windows, vale a geometria.
        assert!(is_fullscreen_here(None, Some(&big), Some(MONITOR)));
    }

    #[test]
    fn area_de_trabalho_barra_e_o_proprio_mascote_nao_sao_tela_cheia() {
        for class in SHELL_CLASSES {
            let shell = foreground(class, MONITOR, false);
            assert!(!is_fullscreen_here(
                Some(QUNS_BUSY),
                Some(&shell),
                Some(MONITOR)
            ));
        }
        let own = foreground("Tauri Window", MONITOR, true);
        assert!(!is_fullscreen_here(
            Some(QUNS_BUSY),
            Some(&own),
            Some(MONITOR)
        ));
        assert!(!is_fullscreen_here(Some(QUNS_BUSY), None, Some(MONITOR)));
        let game = foreground("Game", MONITOR, false);
        assert!(!is_fullscreen_here(Some(QUNS_BUSY), Some(&game), None));
    }

    #[test]
    fn mudanca_de_monitores() {
        let one = [Display {
            bounds: MONITOR,
            work_area: Rect {
                height: 1040,
                ..MONITOR
            },
            scale: 1.0,
        }];
        let taskbar_moved = [Display {
            work_area: Rect {
                y: 40,
                height: 1040,
                ..MONITOR
            },
            ..one[0]
        }];
        assert!(!displays_changed(None, &one));
        assert!(!displays_changed(Some(&one), &one));
        assert!(displays_changed(Some(&one), &taskbar_moved));
        assert!(displays_changed(Some(&one), &[]));
    }
}
