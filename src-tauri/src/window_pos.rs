//! Posição do mascote na tela: só cálculo puro (testável sem Tauri nem Win32).
//! Tudo em pixels físicos; as distâncias lógicas (margem, "grudar") são convertidas pela escala
//! do monitor em que a janela está.

use serde::{Serialize, Serializer};

/// Canto da área de trabalho onde o mascote fica.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Corner {
    TopLeft,
    TopRight,
    BottomLeft,
    BottomRight,
}

impl Corner {
    /// Todos os cantos, na ordem do menu da bandeja.
    pub const ALL: [Corner; 4] = [
        Corner::BottomRight,
        Corner::BottomLeft,
        Corner::TopRight,
        Corner::TopLeft,
    ];

    /// Valor gravado no config.json e enviado ao frontend.
    pub fn key(self) -> &'static str {
        match self {
            Corner::TopLeft => "superior-esquerdo",
            Corner::TopRight => "superior-direito",
            Corner::BottomLeft => "inferior-esquerdo",
            Corner::BottomRight => "inferior-direito",
        }
    }

    pub fn from_key(key: &str) -> Option<Corner> {
        Corner::ALL.into_iter().find(|corner| corner.key() == key)
    }

    /// Texto do menu da bandeja.
    pub fn label(self) -> &'static str {
        match self {
            Corner::TopLeft => "Superior esquerdo",
            Corner::TopRight => "Superior direito",
            Corner::BottomLeft => "Inferior esquerdo",
            Corner::BottomRight => "Inferior direito",
        }
    }

    fn is_right(self) -> bool {
        matches!(self, Corner::TopRight | Corner::BottomRight)
    }

    fn is_bottom(self) -> bool {
        matches!(self, Corner::BottomLeft | Corner::BottomRight)
    }
}

impl Serialize for Corner {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(self.key())
    }
}

/// Canto padrão do mascote.
pub const DEFAULT_CORNER: Corner = Corner::BottomRight;

/// Distância do canto, em pixels lógicos.
pub const LOGICAL_MARGIN: f64 = 16.0;

/// Ao soltar a janela a até esta distância (lógica) de um canto, ela gruda nele.
pub const LOGICAL_SNAP_DISTANCE: f64 = 48.0;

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

impl Rect {
    fn right(self) -> i32 {
        self.x.saturating_add(self.width)
    }

    fn bottom(self) -> i32 {
        self.y.saturating_add(self.height)
    }

    pub fn contains(self, point: Point) -> bool {
        (self.x..self.right()).contains(&point.x) && (self.y..self.bottom()).contains(&point.y)
    }

    /// `true` se este retângulo cobre `other` inteiro.
    pub fn covers(self, other: Rect) -> bool {
        self.x <= other.x
            && self.y <= other.y
            && self.right() >= other.right()
            && self.bottom() >= other.bottom()
    }
}

/// Um monitor: área total, área de trabalho (sem a barra de tarefas) e escala.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Display {
    pub bounds: Rect,
    pub work_area: Rect,
    pub scale: f64,
}

/// Converte uma distância lógica em pixels físicos.
pub fn scaled_margin(logical: f64, scale_factor: f64) -> i32 {
    (logical * scale_factor).round() as i32
}

/// Posição do canto superior esquerdo da janela para ela ficar no `corner` da área de trabalho.
/// Se a janela não couber, ela fica encostada na borda esquerda/superior da área.
pub fn compute_position(work_area: Rect, window: Size, corner: Corner, margin: i32) -> Point {
    let left = work_area.x + margin;
    let top = work_area.y + margin;
    let right = work_area.right() - window.width - margin;
    let bottom = work_area.bottom() - window.height - margin;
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

/// Traz a janela para dentro da área de trabalho (encostada à esquerda/em cima se não couber).
pub fn clamp_to_area(position: Point, window: Size, area: Rect) -> Point {
    let max_x = (area.right() - window.width).max(area.x);
    let max_y = (area.bottom() - window.height).max(area.y);
    Point {
        x: position.x.clamp(area.x, max_x),
        y: position.y.clamp(area.y, max_y),
    }
}

/// Canto em que a janela está a até `distance` pixels das duas bordas, se houver.
pub fn snap_corner(position: Point, window: Size, area: Rect, distance: i32) -> Option<Corner> {
    let near_left = position.x - area.x <= distance;
    let near_top = position.y - area.y <= distance;
    let near_right = area.right() - (position.x + window.width) <= distance;
    let near_bottom = area.bottom() - (position.y + window.height) <= distance;
    Corner::ALL.into_iter().find(|corner| {
        let horizontal = if corner.is_right() {
            near_right
        } else {
            near_left
        };
        let vertical = if corner.is_bottom() {
            near_bottom
        } else {
            near_top
        };
        horizontal && vertical
    })
}

/// Canto da área mais perto do centro da janela (usado como âncora de uma posição livre).
pub fn nearest_corner(position: Point, window: Size, area: Rect) -> Corner {
    let center = center_of(position, window);
    let right = i64::from(center.x) * 2 >= i64::from(area.x) * 2 + i64::from(area.width);
    let bottom = i64::from(center.y) * 2 >= i64::from(area.y) * 2 + i64::from(area.height);
    match (right, bottom) {
        (false, false) => Corner::TopLeft,
        (true, false) => Corner::TopRight,
        (false, true) => Corner::BottomLeft,
        (true, true) => Corner::BottomRight,
    }
}

/// Nova posição ao trocar o tamanho da janela, mantendo o canto `anchor` no mesmo lugar.
pub fn resized_position(position: Point, old: Size, new: Size, anchor: Corner) -> Point {
    Point {
        x: if anchor.is_right() {
            position.x + old.width - new.width
        } else {
            position.x
        },
        y: if anchor.is_bottom() {
            position.y + old.height - new.height
        } else {
            position.y
        },
    }
}

fn center_of(position: Point, window: Size) -> Point {
    Point {
        x: position.x.saturating_add(window.width / 2),
        y: position.y.saturating_add(window.height / 2),
    }
}

/// O monitor que contém o ponto; senão, o primeiro da lista (o primário).
pub fn display_at(displays: &[Display], point: Option<Point>) -> Option<&Display> {
    point
        .and_then(|point| displays.iter().find(|d| d.bounds.contains(point)))
        .or_else(|| displays.first())
}

/// Onde a janela fica conforme o config: no `canto` do monitor que contém `posicao` (sem ela, o
/// primário) ou, sem canto, em `posicao` trazida para dentro da área de trabalho. Sem canto e
/// sem posição, vai para o canto padrão. `None` só se não há monitor.
pub fn target_position(
    corner: Option<Corner>,
    saved: Option<Point>,
    window: Size,
    displays: &[Display],
) -> Option<Point> {
    let display = display_at(displays, saved.map(|point| center_of(point, window)))?;
    Some(match (corner, saved) {
        (None, Some(point)) => clamp_to_area(point, window, display.work_area),
        (corner, _) => compute_position(
            display.work_area,
            window,
            corner.unwrap_or(DEFAULT_CORNER),
            scaled_margin(LOGICAL_MARGIN, display.scale),
        ),
    })
}

/// Resultado de soltar a janela depois de arrastar.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Drop {
    pub corner: Option<Corner>,
    pub position: Point,
}

/// Ao soltar: perto de um canto, gruda nele (com a margem); senão, fica onde foi solta, dentro da
/// área de trabalho do monitor em que está o centro da janela.
pub fn drop_position(position: Point, window: Size, displays: &[Display]) -> Option<Drop> {
    let display = display_at(displays, Some(center_of(position, window)))?;
    let area = display.work_area;
    let inside = clamp_to_area(position, window, area);
    let distance = scaled_margin(LOGICAL_SNAP_DISTANCE, display.scale);
    Some(match snap_corner(inside, window, area, distance) {
        Some(corner) => Drop {
            corner: Some(corner),
            position: compute_position(
                area,
                window,
                corner,
                scaled_margin(LOGICAL_MARGIN, display.scale),
            ),
        },
        None => Drop {
            corner: None,
            position: inside,
        },
    })
}

/// Posição depois de redimensionar: o canto ancorado (o salvo, ou o mais próximo numa posição
/// livre) fica no lugar, e a janela continua dentro da área de trabalho.
pub fn anchored_resize(
    position: Point,
    old: Size,
    new: Size,
    corner: Option<Corner>,
    displays: &[Display],
) -> Point {
    let Some(display) = display_at(displays, Some(center_of(position, old))) else {
        return position;
    };
    let area = display.work_area;
    let anchor = corner.unwrap_or_else(|| nearest_corner(position, old, area));
    clamp_to_area(resized_position(position, old, new, anchor), new, area)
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

    fn display(bounds: Rect, work_area: Rect, scale: f64) -> Display {
        Display {
            bounds,
            work_area,
            scale,
        }
    }

    fn two_monitors() -> Vec<Display> {
        vec![
            display(
                Rect {
                    x: 0,
                    y: 0,
                    width: 1920,
                    height: 1080,
                },
                FULL,
                1.0,
            ),
            display(
                Rect {
                    x: -1920,
                    y: 0,
                    width: 1920,
                    height: 1080,
                },
                Rect {
                    x: -1920,
                    y: 0,
                    width: 1920,
                    height: 1040,
                },
                1.5,
            ),
        ]
    }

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

    #[test]
    fn corner_keys_round_trip_and_serialize() {
        for corner in Corner::ALL {
            assert_eq!(Corner::from_key(corner.key()), Some(corner));
            assert_eq!(
                serde_json::to_value(corner).unwrap(),
                serde_json::json!(corner.key())
            );
        }
        assert_eq!(
            Corner::from_key("inferior-direito"),
            Some(Corner::BottomRight)
        );
        assert_eq!(Corner::from_key("Inferior-Direito"), None);
        assert_eq!(Corner::from_key(""), None);
    }

    #[test]
    fn clamp_brings_the_window_back_inside() {
        let p = |x, y| clamp_to_area(Point { x, y }, WINDOW, FULL);
        assert_eq!(p(-50, -10), Point { x: 0, y: 0 });
        assert_eq!(p(1900, 1000), Point { x: 1660, y: 800 });
        assert_eq!(p(500, 300), Point { x: 500, y: 300 });
        let tiny = Rect {
            x: 10,
            y: 10,
            width: 100,
            height: 100,
        };
        assert_eq!(
            clamp_to_area(Point { x: 500, y: 500 }, WINDOW, tiny),
            Point { x: 10, y: 10 }
        );
    }

    #[test]
    fn snap_only_near_both_edges_of_a_corner() {
        let snap = |x, y| snap_corner(Point { x, y }, WINDOW, FULL, 48);
        assert_eq!(snap(0, 0), Some(Corner::TopLeft));
        assert_eq!(snap(48, 48), Some(Corner::TopLeft));
        assert_eq!(snap(49, 48), None);
        assert_eq!(snap(1660 - 48, 800 - 48), Some(Corner::BottomRight));
        assert_eq!(snap(1660, 0), Some(Corner::TopRight));
        assert_eq!(snap(0, 800), Some(Corner::BottomLeft));
        // Encostado só numa borda (meio da lateral) não gruda.
        assert_eq!(snap(0, 400), None);
        assert_eq!(snap(800, 400), None);
    }

    #[test]
    fn nearest_corner_follows_the_window_center() {
        let near = |x, y| nearest_corner(Point { x, y }, WINDOW, FULL);
        assert_eq!(near(0, 0), Corner::TopLeft);
        assert_eq!(near(1600, 0), Corner::TopRight);
        assert_eq!(near(0, 700), Corner::BottomLeft);
        assert_eq!(near(1600, 700), Corner::BottomRight);
    }

    #[test]
    fn resize_keeps_the_anchored_corner() {
        let start = Point { x: 1644, y: 784 };
        let new = Size {
            width: 360,
            height: 320,
        };
        assert_eq!(
            resized_position(start, WINDOW, new, Corner::BottomRight),
            Point { x: 1544, y: 704 }
        );
        assert_eq!(resized_position(start, WINDOW, new, Corner::TopLeft), start);
        assert_eq!(
            resized_position(start, WINDOW, new, Corner::TopRight),
            Point { x: 1544, y: 784 }
        );
        assert_eq!(
            resized_position(start, WINDOW, new, Corner::BottomLeft),
            Point { x: 1644, y: 704 }
        );
    }

    #[test]
    fn anchored_resize_of_a_free_window_uses_the_nearest_corner_and_stays_inside() {
        let displays = two_monitors();
        let bigger = Size {
            width: 400,
            height: 400,
        };
        // Perto do canto inferior direito: cresce para cima e para a esquerda.
        let p = anchored_resize(Point { x: 1600, y: 780 }, WINDOW, bigger, None, &displays);
        assert_eq!(p, Point { x: 1460, y: 620 });
        // Perto do superior esquerdo, colado na borda: cresce para baixo e para a direita.
        let p = anchored_resize(Point { x: 0, y: 0 }, WINDOW, bigger, None, &displays);
        assert_eq!(p, Point { x: 0, y: 0 });
        // Canto salvo manda, mesmo que outro esteja mais perto.
        let p = anchored_resize(
            Point { x: 16, y: 16 },
            WINDOW,
            bigger,
            Some(Corner::BottomRight),
            &displays,
        );
        assert_eq!(p, Point { x: 0, y: 0 });
    }

    #[test]
    fn display_at_falls_back_to_the_primary() {
        let displays = two_monitors();
        assert_eq!(
            display_at(&displays, Some(Point { x: -100, y: 10 }))
                .unwrap()
                .scale,
            1.5
        );
        assert_eq!(
            display_at(&displays, Some(Point { x: 5000, y: 10 }))
                .unwrap()
                .scale,
            1.0
        );
        assert_eq!(display_at(&displays, None).unwrap().scale, 1.0);
        assert!(display_at(&[], None).is_none());
    }

    #[test]
    fn target_position_follows_the_config() {
        let displays = two_monitors();
        // Canto no primário (sem posição salva).
        assert_eq!(
            target_position(Some(Corner::BottomRight), None, WINDOW, &displays),
            Some(Point { x: 1644, y: 784 })
        );
        // Canto no monitor que contém a posição salva (escala 1,5 → margem 24).
        assert_eq!(
            target_position(
                Some(Corner::TopLeft),
                Some(Point { x: -1000, y: 500 }),
                WINDOW,
                &displays
            ),
            Some(Point { x: -1896, y: 24 })
        );
        // Posição livre fica onde estava, trazida para dentro da área de trabalho.
        assert_eq!(
            target_position(None, Some(Point { x: 700, y: 300 }), WINDOW, &displays),
            Some(Point { x: 700, y: 300 })
        );
        assert_eq!(
            target_position(None, Some(Point { x: 1800, y: 900 }), WINDOW, &displays),
            Some(Point { x: 1660, y: 800 })
        );
        // Monitor desconectado: vai para dentro do primário.
        assert_eq!(
            target_position(None, Some(Point { x: 5000, y: 300 }), WINDOW, &displays),
            Some(Point { x: 1660, y: 300 })
        );
        // Sem canto e sem posição: canto padrão.
        assert_eq!(
            target_position(None, None, WINDOW, &displays),
            Some(Point { x: 1644, y: 784 })
        );
        assert_eq!(target_position(None, None, WINDOW, &[]), None);
    }

    #[test]
    fn drop_snaps_near_a_corner_and_stays_free_elsewhere() {
        let displays = two_monitors();
        // Solto a 30 px do canto inferior direito: gruda com a margem de 16.
        let drop = drop_position(Point { x: 1630, y: 770 }, WINDOW, &displays).unwrap();
        assert_eq!(drop.corner, Some(Corner::BottomRight));
        assert_eq!(drop.position, Point { x: 1644, y: 784 });
        // Solto no meio: fica onde está.
        let drop = drop_position(Point { x: 800, y: 400 }, WINDOW, &displays).unwrap();
        assert_eq!(
            drop,
            Drop {
                corner: None,
                position: Point { x: 800, y: 400 }
            }
        );
        // Solto metade para fora, longe dos cantos: volta para dentro.
        let drop = drop_position(Point { x: 1800, y: 400 }, WINDOW, &displays).unwrap();
        assert_eq!(drop.corner, None);
        assert_eq!(drop.position, Point { x: 1660, y: 400 });
        // No secundário (escala 1,5): grudar vale até 72 px físicos.
        let drop = drop_position(
            Point {
                x: -1920 + 70,
                y: 70,
            },
            WINDOW,
            &displays,
        )
        .unwrap();
        assert_eq!(drop.corner, Some(Corner::TopLeft));
        assert_eq!(drop.position, Point { x: -1896, y: 24 });
    }

    #[test]
    fn covers_compares_whole_rectangles() {
        let monitor = Rect {
            x: 0,
            y: 0,
            width: 1920,
            height: 1080,
        };
        assert!(monitor.covers(monitor));
        assert!(Rect {
            x: -8,
            y: -8,
            width: 1936,
            height: 1096
        }
        .covers(monitor));
        assert!(!FULL.covers(monitor));
    }
}
