//! Como o mascote mostra o andamento da tarefa, escolhido no menu da bandeja. Aqui ficam só o nome e o
//! texto do menu; o desenho é do frontend (`src/progressBar.ts`).

use serde::{Serialize, Serializer};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProgressStyle {
    Blocks,
    Count,
    Percent,
    Hidden,
}

pub const DEFAULT_PROGRESS: ProgressStyle = ProgressStyle::Blocks;

impl ProgressStyle {
    /// Todas as opções, na ordem do menu da bandeja.
    pub const ALL: [ProgressStyle; 4] = [
        ProgressStyle::Blocks,
        ProgressStyle::Count,
        ProgressStyle::Percent,
        ProgressStyle::Hidden,
    ];

    /// Valor gravado no config.json e enviado ao frontend.
    pub fn key(self) -> &'static str {
        match self {
            ProgressStyle::Blocks => "blocos",
            ProgressStyle::Count => "contagem",
            ProgressStyle::Percent => "porcentagem",
            ProgressStyle::Hidden => "nenhum",
        }
    }

    pub fn from_key(key: &str) -> Option<ProgressStyle> {
        ProgressStyle::ALL
            .into_iter()
            .find(|style| style.key() == key)
    }

    /// Texto do menu da bandeja.
    pub fn label(self) -> &'static str {
        match self {
            ProgressStyle::Blocks => "Blocos",
            ProgressStyle::Count => "Contagem (2/3)",
            ProgressStyle::Percent => "Porcentagem (33%)",
            ProgressStyle::Hidden => "Não mostrar",
        }
    }
}

impl Serialize for ProgressStyle {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(self.key())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chave_ida_e_volta() {
        for style in ProgressStyle::ALL {
            assert_eq!(ProgressStyle::from_key(style.key()), Some(style));
            assert_eq!(serde_json::to_value(style).unwrap(), style.key());
        }
        for invalid in ["", "Blocos", "barra", "33%"] {
            assert_eq!(ProgressStyle::from_key(invalid), None, "{invalid}");
        }
    }
}
