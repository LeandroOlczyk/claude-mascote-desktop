//! Cursor e mouse: amostragem da posição do cursor para os olhos e o teste de pixel do frontend
//! (evento `pointer`), cliques atravessando a janela (`set_click_through`) e o arrasto (`start_drag`).
//!
//! As threads usam só o HWND (número) e chamadas Win32 baratas; nada de `outer_position()` no
//! laço. As decisões (perto ou longe, emitir ou não, aplicar o click-through) são puras.

use std::thread;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, WebviewWindow};

use crate::config::{Change, Settings};
use crate::state::{SettingsStore, WindowState};
use crate::window_pos::{self, Point, Rect, Size};
use crate::{placement, tray, win32, MAIN_WINDOW, MAX_CONTENT};

/// 20 amostras por segundo com a janela visível.
const SAMPLE_INTERVAL: Duration = Duration::from_millis(50);
/// Com a janela oculta, só confere de vez em quando se ela voltou.
const HIDDEN_INTERVAL: Duration = Duration::from_millis(500);
/// Cerca de 60 quadros por segundo durante o arrasto.
const DRAG_INTERVAL: Duration = Duration::from_millis(16);
/// Um arrasto nunca dura mais que isto (se o botão "travar", a thread termina mesmo assim).
const MAX_DRAG: Duration = Duration::from_secs(600);
/// Distância (lógica) até a janela em que o cursor conta como "perto".
const NEAR_DISTANCE: f64 = 400.0;

/// Evento `pointer`: cursor em pixels lógicos relativos ao canto superior esquerdo da janela.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct PointerPayload {
    pub x: f64,
    pub y: f64,
    pub near: bool,
    /// O botão principal do mouse está apertado.
    pub pressed: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
struct DragPayload {
    dragging: bool,
}

/// Uma leitura: cursor e janela em pixels físicos, escala do monitor da janela.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Sample {
    pub cursor: Point,
    pub window: Rect,
    pub scale: f64,
    pub pressed: bool,
}

/// Converte a leitura para o evento (coordenadas lógicas e "perto").
pub fn payload_for(sample: Sample) -> PointerPayload {
    let scale = if sample.scale > 0.0 {
        sample.scale
    } else {
        1.0
    };
    let dx = gap(sample.cursor.x, sample.window.x, sample.window.width);
    let dy = gap(sample.cursor.y, sample.window.y, sample.window.height);
    let distance = f64::from(dx).hypot(f64::from(dy)) / scale;
    PointerPayload {
        x: f64::from(sample.cursor.x - sample.window.x) / scale,
        y: f64::from(sample.cursor.y - sample.window.y) / scale,
        near: distance <= NEAR_DISTANCE,
        pressed: sample.pressed,
    }
}

/// Distância do valor ao intervalo `[start, start + length)` (0 se está dentro).
fn gap(value: i32, start: i32, length: i32) -> i32 {
    let end = start.saturating_add(length);
    if value < start {
        start - value
    } else if value >= end {
        value - end + 1
    } else {
        0
    }
}

/// Decide quando emitir: perto, a cada mudança de posição; ao sair do raio (ou a janela sumir),
/// um último evento com `near: false`; longe, nada.
#[derive(Debug, Default)]
pub struct Tracker {
    last: Option<PointerPayload>,
}

impl Tracker {
    /// `None` na leitura = janela oculta ou leitura indisponível.
    pub fn update(&mut self, sample: Option<Sample>) -> Option<PointerPayload> {
        let previous = self.last;
        let current = sample.map(payload_for);
        self.last = current;
        let was_near = previous.is_some_and(|last| last.near);
        match current {
            Some(now) if now.near => (previous != Some(now)).then_some(now),
            Some(now) => was_near.then_some(now),
            None => previous
                .filter(|last| last.near)
                .map(|last| PointerPayload {
                    near: false,
                    ..last
                }),
        }
    }
}

/// Lê cursor, janela e escala agora.
pub fn read_sample(hwnd: isize) -> Option<Sample> {
    Some(Sample {
        cursor: win32::cursor_pos()?,
        window: win32::window_rect(hwnd)?,
        scale: win32::window_scale(hwnd),
        pressed: win32::primary_button_down(),
    })
}

/// Sobe a thread que amostra o cursor enquanto o app estiver aberto.
pub fn start_sampling(app: AppHandle, hwnd: isize) {
    let spawned = thread::Builder::new()
        .name("claudepet-pointer".into())
        .spawn(move || {
            let mut tracker = Tracker::default();
            loop {
                let visible = win32::is_visible(hwnd);
                let sample = visible.then(|| read_sample(hwnd)).flatten();
                if let Some(payload) = tracker.update(sample) {
                    emit_pointer(&app, payload);
                }
                thread::sleep(if visible {
                    SAMPLE_INTERVAL
                } else {
                    HIDDEN_INTERVAL
                });
            }
        });
    if let Err(error) = spawned {
        log_error!(
            "pointer",
            "Não consegui iniciar a leitura do cursor: {error}. Os olhos não vão seguir o mouse."
        );
    }
}

fn emit_pointer(app: &AppHandle, payload: PointerPayload) {
    if let Err(error) = app.emit("pointer", payload) {
        log_error!("pointer", "falha ao emitir pointer: {error}");
    }
}

fn emit_drag(app: &AppHandle, dragging: bool) {
    if let Err(error) = app.emit("drag", DragPayload { dragging }) {
        log_error!("pointer", "falha ao emitir drag: {error}");
    }
}

/// O que fazer com um pedido de click-through: `Some(valor)` para aplicar, `None` para ignorar
/// (já está assim, ou é para atravessar durante o arrasto).
pub fn click_through_change(current: bool, requested: bool, dragging: bool) -> Option<bool> {
    if requested == current || (requested && dragging) {
        None
    } else {
        Some(requested)
    }
}

/// Liga ou desliga os cliques atravessando a janela, só quando o valor muda.
pub fn set_click_through(
    window: &WebviewWindow,
    state: &WindowState,
    ignore: bool,
) -> tauri::Result<()> {
    let Some(ignore) = click_through_change(state.click_through(), ignore, state.is_dragging())
    else {
        return Ok(());
    };
    window.set_ignore_cursor_events(ignore)?;
    state.set_click_through_flag(ignore);
    Ok(())
}

/// Ponto de pega vindo do WebView: só vale se for finito e estiver dentro da janela máxima.
pub fn validate_grab(x: f64, y: f64) -> Option<(f64, f64)> {
    let ok = |v: f64| v.is_finite() && (0.0..=MAX_CONTENT).contains(&v);
    (ok(x) && ok(y)).then_some((x, y))
}

/// Distância (física) entre o canto da janela e o cursor, mantida durante o arrasto. Com o ponto
/// de pega, a janela não "pula" a distância que o cursor andou até o arrasto começar; sem ele,
/// usa a posição atual do cursor.
fn drag_offset(grab: Option<(f64, f64)>, scale: f64, cursor: Point, start: Point) -> Point {
    match grab {
        Some((x, y)) => Point {
            x: (x * scale).round() as i32,
            y: (y * scale).round() as i32,
        },
        None => Point {
            x: cursor.x - start.x,
            y: cursor.y - start.y,
        },
    }
}

/// Começa a arrastar a janela: uma thread segue o cursor até o botão ser solto. Um segundo
/// pedido durante o arrasto é ignorado.
pub fn start_drag(app: &AppHandle, grab: Option<(f64, f64)>) -> Result<(), String> {
    let window = main_window(app)?;
    let state = app.state::<WindowState>();
    if !state.begin_drag() {
        return Ok(());
    }
    let failed = |error: &dyn std::fmt::Display| {
        state.end_drag();
        format!("Não consegui arrastar o mascote: {error}. Tente de novo.")
    };
    // A janela precisa continuar recebendo o mouse enquanto é arrastada.
    if let Err(error) = force_interactive(&window, &state) {
        return Err(failed(&error));
    }
    emit_drag(app, true);
    let hwnd = state.hwnd;
    let thread_app = app.clone();
    let spawned = thread::Builder::new()
        .name("claudepet-drag".into())
        .spawn(move || {
            let last = follow_cursor(&window, hwnd, grab);
            finish_drag(&thread_app, &window, hwnd, last);
        });
    if let Err(error) = spawned {
        emit_drag(app, false);
        return Err(failed(&error));
    }
    Ok(())
}

fn main_window(app: &AppHandle) -> Result<WebviewWindow, String> {
    app.get_webview_window(MAIN_WINDOW)
        .ok_or_else(|| "A janela do mascote não foi encontrada. Reabra o ClaudePet.".to_owned())
}

fn force_interactive(window: &WebviewWindow, state: &WindowState) -> tauri::Result<()> {
    if state.click_through() {
        window.set_ignore_cursor_events(false)?;
        state.set_click_through_flag(false);
    }
    Ok(())
}

/// Move a janela junto com o cursor (mantendo o ponto em que foi pega) até o botão ser solto.
/// Devolve a última posição da janela, ou `None` se não deu para ler a posição inicial.
fn follow_cursor(window: &WebviewWindow, hwnd: isize, grab: Option<(f64, f64)>) -> Option<Point> {
    let start = win32::window_rect(hwnd)?;
    let cursor = win32::cursor_pos()?;
    // Sem a escala, o ponto de pega não vira pixels físicos: usa a posição atual do cursor.
    let (grab, scale) = match window.scale_factor() {
        Ok(scale) => (grab, scale),
        Err(error) => {
            log_error!("drag", "não consegui ler a escala da tela: {error}");
            (None, 1.0)
        }
    };
    let offset = drag_offset(
        grab,
        scale,
        cursor,
        Point {
            x: start.x,
            y: start.y,
        },
    );
    let mut last = Point {
        x: start.x,
        y: start.y,
    };
    let deadline = Instant::now() + MAX_DRAG;
    while win32::primary_button_down() && Instant::now() < deadline {
        if let Some(cursor) = win32::cursor_pos() {
            let target = Point {
                x: cursor.x - offset.x,
                y: cursor.y - offset.y,
            };
            if target != last {
                if let Err(error) = window.set_position(PhysicalPosition::new(target.x, target.y)) {
                    log_error!("drag", "falha ao mover a janela: {error}");
                }
                last = target;
            }
        }
        thread::sleep(DRAG_INTERVAL);
    }
    Some(last)
}

/// O que avisar ao frontend quando o arrasto termina, em ordem: as preferências salvas (o canto
/// pode ter mudado, e o layout depende dele), o fim do arrasto e a posição do cursor (para ele
/// refazer o teste de pixel).
#[derive(Debug, Clone, PartialEq)]
pub enum AfterDrop {
    SettingsChanged(Settings),
    DragEnded,
    Pointer(PointerPayload),
}

pub fn after_drop(saved: Option<Settings>, pointer: Option<PointerPayload>) -> Vec<AfterDrop> {
    saved
        .map(AfterDrop::SettingsChanged)
        .into_iter()
        .chain([AfterDrop::DragEnded])
        .chain(pointer.map(AfterDrop::Pointer))
        .collect()
}

/// Ao soltar: gruda ou traz para dentro da área de trabalho, salva, avisa o frontend e libera
/// novos arrastos.
fn finish_drag(app: &AppHandle, window: &WebviewWindow, hwnd: isize, last: Option<Point>) {
    let saved = last.and_then(|position| {
        settle(app, window, hwnd, position)
            .map_err(|error| {
                log_error!("drag", "Não consegui ajustar a posição ao soltar: {error}")
            })
            .ok()
            .flatten()
    });
    app.state::<WindowState>().end_drag();
    let pointer = read_sample(hwnd).map(payload_for);
    for event in after_drop(saved, pointer) {
        match event {
            AfterDrop::SettingsChanged(settings) => tray::emit_settings_changed(app, &settings),
            AfterDrop::DragEnded => emit_drag(app, false),
            AfterDrop::Pointer(payload) => emit_pointer(app, payload),
        }
    }
}

/// Posiciona a janela solta e salva `canto`/`posicao`; devolve as preferências salvas.
fn settle(
    app: &AppHandle,
    window: &WebviewWindow,
    hwnd: isize,
    position: Point,
) -> tauri::Result<Option<Settings>> {
    let Some(rect) = win32::window_rect(hwnd) else {
        return Ok(None);
    };
    let size = Size {
        width: rect.width,
        height: rect.height,
    };
    let Some(drop) = window_pos::drop_position(position, size, &placement::displays(window)?)
    else {
        return Ok(None);
    };
    window.set_position(PhysicalPosition::new(drop.position.x, drop.position.y))?;
    let settings = app.state::<SettingsStore>().change(&Change::Dropped {
        corner: drop.corner,
        position: drop.position,
    });
    tray::sync_checks(app, &settings);
    Ok(Some(settings))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ponto_de_pega_valido_so_dentro_da_janela_maxima() {
        assert_eq!(validate_grab(12.5, 300.0), Some((12.5, 300.0)));
        assert_eq!(validate_grab(0.0, MAX_CONTENT), Some((0.0, MAX_CONTENT)));
        assert_eq!(validate_grab(-1.0, 10.0), None);
        assert_eq!(validate_grab(10.0, MAX_CONTENT + 1.0), None);
        assert_eq!(validate_grab(f64::NAN, 10.0), None);
        assert_eq!(validate_grab(10.0, f64::INFINITY), None);
    }

    #[test]
    fn deslocamento_do_arrasto_usa_o_ponto_de_pega_em_pixels_fisicos() {
        let start = Point { x: 1439, y: 700 };
        // O cursor já andou 56 px desde a pega; com o ponto de pega, isso não conta.
        let cursor = Point {
            x: 1439 + 300 + 56,
            y: 700 + 200,
        };
        let offset = drag_offset(Some((240.0, 160.0)), 1.25, cursor, start);
        assert_eq!(offset, Point { x: 300, y: 200 });
    }

    #[test]
    fn sem_ponto_de_pega_usa_o_cursor_atual() {
        let start = Point { x: 100, y: 50 };
        let cursor = Point { x: 130, y: 90 };
        assert_eq!(
            drag_offset(None, 1.5, cursor, start),
            Point { x: 30, y: 40 }
        );
    }

    const WINDOW: Rect = Rect {
        x: 1000,
        y: 500,
        width: 200,
        height: 100,
    };

    fn sample(x: i32, y: i32, scale: f64) -> Sample {
        Sample {
            cursor: Point { x, y },
            window: WINDOW,
            scale,
            pressed: false,
        }
    }

    #[test]
    fn coordenadas_sao_logicas_e_relativas_a_janela() {
        let p = payload_for(sample(1100, 550, 1.0));
        assert_eq!((p.x, p.y, p.near), (100.0, 50.0, true));
        let p = payload_for(sample(1100, 550, 2.0));
        assert_eq!((p.x, p.y), (50.0, 25.0));
        let p = payload_for(sample(900, 450, 1.0));
        assert_eq!((p.x, p.y), (-100.0, -50.0));
    }

    #[test]
    fn perto_e_ate_400_px_logicos_da_janela() {
        // À direita: a borda direita é 1199; 1199 + 400 = 1599.
        assert!(payload_for(sample(1599, 550, 1.0)).near);
        assert!(!payload_for(sample(1601, 550, 1.0)).near);
        // Com escala 2, 400 lógicos são 800 físicos.
        assert!(payload_for(sample(1999, 550, 2.0)).near);
        assert!(!payload_for(sample(2001, 550, 2.0)).near);
        // Na diagonal conta a distância real.
        assert!(!payload_for(sample(1000 - 300, 500 - 300, 1.0)).near);
        assert!(payload_for(sample(1000 - 200, 500 - 200, 1.0)).near);
    }

    #[test]
    fn emite_so_quando_muda_e_avisa_ao_sair_do_raio() {
        let mut tracker = Tracker::default();
        assert!(
            tracker.update(Some(sample(3000, 550, 1.0))).is_none(),
            "longe e parado"
        );
        let first = tracker.update(Some(sample(1100, 550, 1.0))).unwrap();
        assert!(first.near);
        assert!(
            tracker.update(Some(sample(1100, 550, 1.0))).is_none(),
            "parado"
        );
        assert!(tracker.update(Some(sample(1101, 550, 1.0))).is_some());
        let pressed = Sample {
            pressed: true,
            ..sample(1101, 550, 1.0)
        };
        assert!(tracker.update(Some(pressed)).unwrap().pressed);
        let leaving = tracker.update(Some(sample(3000, 550, 1.0))).unwrap();
        assert!(!leaving.near);
        assert!(
            tracker.update(Some(sample(3100, 550, 1.0))).is_none(),
            "longe"
        );
    }

    #[test]
    fn janela_oculta_encerra_com_near_false_uma_vez() {
        let mut tracker = Tracker::default();
        tracker.update(Some(sample(1100, 550, 1.0)));
        let hidden = tracker.update(None).unwrap();
        assert_eq!(
            hidden,
            PointerPayload {
                x: 100.0,
                y: 50.0,
                near: false,
                pressed: false
            }
        );
        assert!(tracker.update(None).is_none());
        assert!(tracker.update(Some(sample(1100, 550, 1.0))).is_some());
    }

    #[test]
    fn click_through_so_muda_quando_precisa() {
        assert_eq!(click_through_change(true, true, false), None);
        assert_eq!(click_through_change(true, false, false), Some(false));
        assert_eq!(click_through_change(false, true, false), Some(true));
        // Durante o arrasto, atravessar é ignorado; capturar continua valendo.
        assert_eq!(click_through_change(false, true, true), None);
        assert_eq!(click_through_change(true, false, true), Some(false));
    }

    #[test]
    fn distancia_ao_intervalo() {
        assert_eq!(gap(5, 10, 10), 5);
        assert_eq!(gap(10, 10, 10), 0);
        assert_eq!(gap(19, 10, 10), 0);
        assert_eq!(gap(20, 10, 10), 1);
    }

    #[test]
    fn ao_soltar_avisa_as_preferencias_antes_do_fim_do_arrasto() {
        let settings = Settings {
            canto: None,
            ..Settings::default()
        };
        let pointer = payload_for(sample(1100, 550, 1.0));
        assert_eq!(
            after_drop(Some(settings.clone()), Some(pointer)),
            [
                AfterDrop::SettingsChanged(settings),
                AfterDrop::DragEnded,
                AfterDrop::Pointer(pointer)
            ]
        );
        // Sem posição salva (leitura falhou), o arrasto ainda termina.
        assert_eq!(after_drop(None, None), [AfterDrop::DragEnded]);
    }
}
