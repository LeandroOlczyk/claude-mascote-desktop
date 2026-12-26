//! Aniversário do dono, escolhido no menu da bandeja: só o dia e o mês. Quem decide quando
//! comemorar é o frontend (`src/calendar.ts`).

use serde::Serialize;

/// Os meses, na ordem do menu da bandeja.
pub const MONTHS: [&str; 12] = [
    "Janeiro",
    "Fevereiro",
    "Março",
    "Abril",
    "Maio",
    "Junho",
    "Julho",
    "Agosto",
    "Setembro",
    "Outubro",
    "Novembro",
    "Dezembro",
];

/// Gravado no config.json e enviado ao frontend como `{ "dia": 15, "mes": 3 }`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Birthday {
    dia: u8,
    mes: u8,
}

/// Quantos dias o mês (1 a 12) pode ter. 29 de fevereiro também é aniversário de alguém.
pub fn days_in(month: u8) -> u8 {
    match month {
        2 => 29,
        4 | 6 | 9 | 11 => 30,
        _ => 31,
    }
}

impl Birthday {
    /// `None` se o dia não existe.
    pub fn new(day: u64, month: u64) -> Option<Self> {
        let mes = u8::try_from(month).ok().filter(|m| (1..=12).contains(m))?;
        let dia = u8::try_from(day)
            .ok()
            .filter(|d| (1..=days_in(mes)).contains(d))?;
        Some(Self { dia, mes })
    }

    /// Parte do id do item do menu ("15-3").
    pub fn from_key(key: &str) -> Option<Self> {
        let (day, month) = key.split_once('-')?;
        Self::new(day.parse().ok()?, month.parse().ok()?)
    }

    pub fn key(self) -> String {
        format!("{}-{}", self.dia, self.mes)
    }

    /// "15 de março"; o primeiro dia do mês é "1º".
    pub fn label(self) -> String {
        let ordinal = if self.dia == 1 { "º" } else { "" };
        let month = MONTHS[usize::from(self.mes) - 1].to_lowercase();
        format!("{}{ordinal} de {month}", self.dia)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn so_dias_que_existem() {
        for (day, month) in [(1, 1), (31, 12), (29, 2), (30, 4)] {
            assert!(Birthday::new(day, month).is_some(), "{day}/{month}");
        }
        for (day, month) in [(0, 1), (32, 1), (30, 2), (31, 4), (1, 0), (1, 13), (300, 1)] {
            assert_eq!(Birthday::new(day, month), None, "{day}/{month}");
        }
    }

    #[test]
    fn chave_ida_e_volta() {
        let birthday = Birthday::new(15, 3).unwrap();
        assert_eq!(birthday.key(), "15-3");
        assert_eq!(Birthday::from_key("15-3"), Some(birthday));
        for invalid in ["", "15", "15-", "-3", "31-2", "15-3-1", "a-b"] {
            assert_eq!(Birthday::from_key(invalid), None, "{invalid}");
        }
    }

    #[test]
    fn por_extenso_em_portugues() {
        assert_eq!(Birthday::new(15, 3).unwrap().label(), "15 de março");
        assert_eq!(Birthday::new(1, 12).unwrap().label(), "1º de dezembro");
    }
}
