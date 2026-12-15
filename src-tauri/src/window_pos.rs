//! Posição do mascote na tela: cálculo puro (testável) e leitura da área de trabalho.

/// Canto da área de trabalho onde o mascote fica.
// Os outros cantos já têm teste; o menu "Canto" da bandeja (Fase 2) passa a usá-los.
#[cfg_attr(not(test), allow(dead_code))]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Corner {
    TopLeft,
    TopRight,
    BottomLeft,
    BottomRight,
}

/// Canto padrão do mascote.
pub const DEFAULT_CORNER: Corner = Corner::BottomRight;

/// Distância do canto, em pixels lógicos.
pub const LOGICAL_MARGIN: f64 = 16.0;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Point {
    pub x: i32,
    pub y: i32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Size {
    pub width: i32,
    pub height: i32,
}

/// Retângulo em pixels físicos; a origem pode ser diferente de 0 (barra de tarefas, monitor secundário).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Rect {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

/// Converte a margem lógica em pixels físicos.
pub fn scaled_margin(logical: f64, scale_factor: f64) -> i32 {
    (logical * scale_factor).round() as i32
}

/// Posição do canto superior esquerdo da janela para ela ficar no `corner` da área de trabalho.
/// Se a janela não couber, ela fica encostada na borda esquerda/superior da área.
pub fn compute_position(work_area: Rect, window: Size, corner: Corner, margin: i32) -> Point {
    let left = work_area.x + margin;
    let top = work_area.y + margin;
    let right = work_area.x + work_area.width - window.width - margin;
    let bottom = work_area.y + work_area.height - window.height - margin;
    let (x, y) = match corner {
        Corner::TopLeft => (left, top),
        Corner::TopRight => (right, top),
        Corner::BottomLeft => (left, bottom),
        Corner::BottomRight => (right, bottom),
    };
    Point {
        x: x.max(work_area.x),
        y: y.max(work_area.y),
    }
}

/// Área de trabalho do monitor (exclui a barra de tarefas), em pixels físicos.
pub fn work_area_of(monitor: &tauri::Monitor) -> Rect {
    let area = monitor.work_area();
    Rect {
        x: area.position.x,
        y: area.position.y,
        width: i32::try_from(area.size.width).unwrap_or(i32::MAX),
        height: i32::try_from(area.size.height).unwrap_or(i32::MAX),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const WINDOW: Size = Size {
        width: 260,
        height: 240,
    };
    const FULL: Rect = Rect {
        x: 0,
        y: 0,
        width: 1920,
        height: 1040,
    };

    #[test]
    fn four_corners_on_origin_zero() {
        let pos = |c| compute_position(FULL, WINDOW, c, 16);
        assert_eq!(pos(Corner::TopLeft), Point { x: 16, y: 16 });
        assert_eq!(pos(Corner::TopRight), Point { x: 1644, y: 16 });
        assert_eq!(pos(Corner::BottomLeft), Point { x: 16, y: 784 });
        assert_eq!(pos(Corner::BottomRight), Point { x: 1644, y: 784 });
    }

    #[test]
    fn taskbar_on_top_shifts_origin_y() {
        let area = Rect {
            x: 0,
            y: 40,
            width: 1920,
            height: 1040,
        };
        let p = compute_position(area, WINDOW, Corner::BottomRight, 16);
        assert_eq!(p, Point { x: 1644, y: 824 });
        let p = compute_position(area, WINDOW, Corner::TopLeft, 16);
        assert_eq!(p, Point { x: 16, y: 56 });
    }

    #[test]
    fn taskbar_on_left_shifts_origin_x() {
        let area = Rect {
            x: 60,
            y: 0,
            width: 1860,
            height: 1080,
        };
        let p = compute_position(area, WINDOW, Corner::BottomLeft, 16);
        assert_eq!(p, Point { x: 76, y: 824 });
    }

    #[test]
    fn secondary_monitor_with_negative_x() {
        let area = Rect {
            x: -1920,
            y: 0,
            width: 1920,
            height: 1080,
        };
        let p = compute_position(area, WINDOW, Corner::BottomRight, 16);
        assert_eq!(p, Point { x: -276, y: 824 });
    }

    #[test]
    fn window_larger_than_area_stays_inside_origin() {
        let area = Rect {
            x: 100,
            y: 50,
            width: 200,
            height: 100,
        };
        let p = compute_position(area, WINDOW, Corner::BottomRight, 16);
        assert_eq!(p, Point { x: 100, y: 50 });
    }

    #[test]
    fn margin_follows_scale_factor() {
        assert_eq!(scaled_margin(LOGICAL_MARGIN, 1.0), 16);
        assert_eq!(scaled_margin(LOGICAL_MARGIN, 1.5), 24);
        assert_eq!(scaled_margin(LOGICAL_MARGIN, 1.25), 20);
    }
}
