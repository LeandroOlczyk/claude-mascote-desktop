//! Liga o cálculo puro de `window_pos` à janela real: lê os monitores pelo Tauri e move ou
//! redimensiona a janela do mascote.

use tauri::{Monitor, PhysicalPosition, PhysicalSize, WebviewWindow};

use crate::window_pos::{self, Corner, Display, Point, Rect, Size};

/// Monitores atuais, com o primário primeiro (é ele o reserva quando nenhum contém a janela).
pub fn displays(window: &WebviewWindow) -> tauri::Result<Vec<Display>> {
    let primary = window
        .primary_monitor()?
        .map(|monitor| display_of(&monitor));
    let mut displays: Vec<Display> = window
        .available_monitors()?
        .iter()
        .map(display_of)
        .filter(|display| Some(*display) != primary)
        .collect();
    if let Some(primary) = primary {
        displays.insert(0, primary);
    }
    Ok(displays)
}

fn display_of(monitor: &Monitor) -> Display {
    let area = monitor.work_area();
    Display {
        bounds: rect(*monitor.position(), *monitor.size()),
        work_area: rect(area.position, area.size),
        scale: monitor.scale_factor(),
    }
}

fn rect(position: PhysicalPosition<i32>, size: PhysicalSize<u32>) -> Rect {
    Rect {
        x: position.x,
        y: position.y,
        width: i32::try_from(size.width).unwrap_or(i32::MAX),
        height: i32::try_from(size.height).unwrap_or(i32::MAX),
    }
}

/// Posição e tamanho atuais da janela (pixels físicos).
pub fn current_bounds(window: &WebviewWindow) -> tauri::Result<(Point, Size)> {
    let position = window.outer_position()?;
    let size = window.outer_size()?;
    Ok((
        Point {
            x: position.x,
            y: position.y,
        },
        Size {
            width: i32::try_from(size.width).unwrap_or(i32::MAX),
            height: i32::try_from(size.height).unwrap_or(i32::MAX),
        },
    ))
}

/// Põe a janela no `corner` do monitor que contém `reference` (ou, sem canto, em `reference`
/// trazida para dentro da área de trabalho). Na abertura, `reference` é a posição salva; depois,
/// a posição atual da janela.
pub fn place(
    window: &WebviewWindow,
    corner: Option<Corner>,
    reference: Option<Point>,
) -> tauri::Result<()> {
    let (_, size) = current_bounds(window)?;
    match window_pos::target_position(corner, reference, size, &displays(window)?) {
        Some(point) => window.set_position(PhysicalPosition::new(point.x, point.y)),
        None => {
            log_error!(
                "janela",
                "Nenhum monitor encontrado para posicionar o mascote."
            );
            Ok(())
        }
    }
}

/// Recoloca a janela onde as preferências mandam, partindo da posição atual.
pub fn reposition(window: &WebviewWindow, corner: Option<Corner>) -> tauri::Result<()> {
    let (position, _) = current_bounds(window)?;
    place(window, corner, Some(position))
}

/// Troca o tamanho mantendo o canto ancorado e a janela dentro da área de trabalho.
pub fn resize(
    window: &WebviewWindow,
    corner: Option<Corner>,
    logical_width: f64,
    logical_height: f64,
) -> tauri::Result<()> {
    let scale = window.scale_factor()?;
    let new = Size {
        width: (logical_width * scale).round() as i32,
        height: (logical_height * scale).round() as i32,
    };
    let (position, old) = current_bounds(window)?;
    if new == old {
        return Ok(());
    }
    let target = window_pos::anchored_resize(position, old, new, corner, &displays(window)?);
    window.set_size(PhysicalSize::new(new.width as u32, new.height as u32))?;
    window.set_position(PhysicalPosition::new(target.x, target.y))
}
