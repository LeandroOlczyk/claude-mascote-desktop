//! Cor do corpo do mascote, escolhida no menu da bandeja. Aqui ficam só o nome e o texto do menu; os
//! tons são do frontend (`src/palette.ts`).

use serde::{Serialize, Serializer};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BodyColor {
    Terracotta,
    Blue,
    Green,
    Lilac,
    Pink,
}

/// Cor padrão: a arte como ela foi desenhada.
pub const DEFAULT_COLOR: BodyColor = BodyColor::Terracotta;

impl BodyColor {
    /// Todas as cores, na ordem do menu da bandeja.
    pub const ALL: [BodyColor; 5] = [
        BodyColor::Terracotta,
        BodyColor::Blue,
        BodyColor::Green,
        BodyColor::Lilac,
        BodyColor::Pink,
    ];

    /// Valor gravado no config.json e enviado ao frontend.
    pub fn key(self) -> &'static str {
        match self {
            BodyColor::Terracotta => "terracota",
            BodyColor::Blue => "azul",
            BodyColor::Green => "verde",
            BodyColor::Lilac => "lilas",
            BodyColor::Pink => "rosa",
        }
    }

    pub fn from_key(key: &str) -> Option<BodyColor> {
        BodyColor::ALL.into_iter().find(|color| color.key() == key)
    }

    /// Texto do menu da bandeja.
    pub fn label(self) -> &'static str {
        match self {
            BodyColor::Terracotta => "Terracota (original)",
            BodyColor::Blue => "Azul",
            BodyColor::Green => "Verde",
            BodyColor::Lilac => "Lilás",
            BodyColor::Pink => "Rosa",
        }
    }
}

impl Serialize for BodyColor {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(self.key())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chave_ida_e_volta() {
        for color in BodyColor::ALL {
            assert_eq!(BodyColor::from_key(color.key()), Some(color));
            assert_eq!(serde_json::to_value(color).unwrap(), color.key());
        }
        for invalid in ["", "Azul", "lilás", "#5B9BD5"] {
            assert_eq!(BodyColor::from_key(invalid), None, "{invalid}");
        }
    }
}
