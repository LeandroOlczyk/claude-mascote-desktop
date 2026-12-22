//! Janela em primeiro plano: achar e trazer a janela que espera a resposta do usuário (clique na
//! lâmpada) e devolver o primeiro plano depois do menu do botão direito.
//!
//! A regra de escolha é pura: título com o nome do projeto > terminal, VS Code ou Claude mais
//! recente (a ordem Z do Windows: a primeira é a mais à frente).

use std::sync::{Mutex, PoisonError};
use std::time::{Duration, Instant};

use crate::{server, win32};

/// Intervalo mínimo entre dois pedidos de `focus_waiting_window` vindos do WebView.
pub const FOCUS_MIN_INTERVAL: Duration = Duration::from_millis(500);

/// Executáveis de terminal (Windows Terminal, console clássico, Git Bash e outros).
const TERMINAL_EXES: [&str; 12] = [
    "windowsterminal.exe",
    "wt.exe",
    "openconsole.exe",
    "conhost.exe",
    "cmd.exe",
    "powershell.exe",
    "pwsh.exe",
    "mintty.exe",
    "alacritty.exe",
    "wezterm-gui.exe",
    "tabby.exe",
    "hyper.exe",
];
/// Classes de janela de terminal, para quando o processo não pode ser lido (outro usuário, elevado).
const TERMINAL_CLASSES: [&str; 3] = [
    "ConsoleWindowClass",
    "CASCADIA_HOSTING_WINDOW_CLASS",
    "mintty",
];
/// Editores da família VS Code.
const EDITOR_EXES: [&str; 5] = [
    "code.exe",
    "code - insiders.exe",
    "vscodium.exe",
    "cursor.exe",
    "windsurf.exe",
];
const CLAUDE_EXES: [&str; 1] = ["claude.exe"];

/// Tamanho máximo do nome do projeto vindo do WebView (o mesmo do evento `claude-event`).
const MAX_PROJECT_CHARS: usize = 120;

/// Onde o Claude Code pode estar esperando.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AppKind {
    Terminal,
    Editor,
    Claude,
}

/// Uma janela de nível superior, na ordem Z.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Candidate {
    pub hwnd: isize,
    pub title: String,
    pub kind: Option<AppKind>,
}

/// Classifica a janela pelo executável (sem diferenciar maiúsculas). A classe da janela só é
/// usada quando o executável não pôde ser lido (outro usuário, processo elevado): qualquer app
/// pode registrar uma classe com o nome da de um terminal.
pub fn classify(exe: Option<&str>, class: &str) -> Option<AppKind> {
    let Some(exe) = exe.map(str::to_ascii_lowercase) else {
        return TERMINAL_CLASSES
            .contains(&class)
            .then_some(AppKind::Terminal);
    };
    let exe = exe.as_str();
    if TERMINAL_EXES.contains(&exe) {
        Some(AppKind::Terminal)
    } else if EDITOR_EXES.contains(&exe) {
        Some(AppKind::Editor)
    } else if CLAUDE_EXES.contains(&exe) {
        Some(AppKind::Claude)
    } else {
        None
    }
}

/// Limita a frequência de um pedido: passa no máximo um a cada `interval`.
#[derive(Debug, Default)]
pub struct Throttle {
    last: Mutex<Option<Instant>>,
}

impl Throttle {
    /// `true` se o pedido pode seguir agora (e marca a hora dele).
    pub fn try_pass(&self, now: Instant, interval: Duration) -> bool {
        let mut last = self.last.lock().unwrap_or_else(PoisonError::into_inner);
        let allowed = is_allowed(*last, now, interval);
        if allowed {
            *last = Some(now);
        }
        allowed
    }
}

fn is_allowed(last: Option<Instant>, now: Instant, interval: Duration) -> bool {
    last.is_none_or(|last| now.saturating_duration_since(last) >= interval)
}

/// A janela a trazer: entre terminais, editores e o Claude, a mais à frente cujo título contém o
/// nome do projeto; senão, a mais à frente delas.
pub fn choose(candidates: &[Candidate], project: Option<&str>) -> Option<isize> {
    let mut known = candidates.iter().filter(|c| c.kind.is_some());
    let needle = project
        .map(str::to_lowercase)
        .filter(|name| !name.is_empty());
    if let Some(needle) = needle {
        let by_title = known
            .clone()
            .find(|c| c.title.to_lowercase().contains(&needle));
        if let Some(found) = by_title {
            return Some(found.hwnd);
        }
    }
    known.next().map(|c| c.hwnd)
}

/// Nome do projeto vindo do WebView: higienizado e truncado como os textos do servidor.
pub fn clean_project(project: Option<&str>) -> Option<String> {
    project.and_then(|raw| server::sanitize(raw, MAX_PROJECT_CHARS))
}

/// Acha e traz para a frente a janela que espera o usuário. `false` se não achou ou o Windows
/// não deixou.
pub fn focus_waiting_window(own: isize, project: Option<&str>) -> bool {
    let project = clean_project(project);
    let Some(target) = choose(&candidates(own), project.as_deref()) else {
        log_error!(
            "foco",
            "Nenhuma janela de terminal, VS Code ou Claude encontrada."
        );
        return false;
    };
    let brought = win32::bring_to_front(target);
    if !brought {
        log_error!(
            "foco",
            "O Windows não deixou trazer a janela para a frente."
        );
    }
    brought
}

fn candidates(own: isize) -> Vec<Candidate> {
    win32::top_level_windows()
        .into_iter()
        .filter(|&hwnd| hwnd != own && win32::is_user_window(hwnd))
        .map(|hwnd| Candidate {
            hwnd,
            title: win32::window_title(hwnd),
            kind: classify(
                win32::process_name(hwnd).as_deref(),
                &win32::window_class(hwnd),
            ),
        })
        .filter(|candidate| !candidate.title.is_empty())
        .collect()
}

/// Depois do menu: devolve o primeiro plano à janela de antes só se o menu deixou a nossa janela
/// (ou nenhuma) na frente; se a opção escolhida trouxe outra janela, ela fica.
pub fn should_restore(previous: isize, current: isize, own: isize) -> bool {
    previous != 0 && previous != own && (current == own || current == 0)
}

pub fn restore_foreground(previous: isize, own: isize) {
    if should_restore(previous, win32::foreground_window(), own) && !win32::bring_to_front(previous)
    {
        log_error!(
            "foco",
            "Não consegui devolver o primeiro plano à janela anterior."
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn window(hwnd: isize, title: &str, kind: Option<AppKind>) -> Candidate {
        Candidate {
            hwnd,
            title: title.to_owned(),
            kind,
        }
    }

    #[test]
    fn classifica_pelo_executavel_ou_pela_classe() {
        assert_eq!(
            classify(Some("WindowsTerminal.exe"), "x"),
            Some(AppKind::Terminal)
        );
        assert_eq!(
            classify(Some("Code.exe"), "Chrome_WidgetWin_1"),
            Some(AppKind::Editor)
        );
        assert_eq!(classify(Some("claude.exe"), "x"), Some(AppKind::Claude));
        assert_eq!(
            classify(None, "ConsoleWindowClass"),
            Some(AppKind::Terminal)
        );
        assert_eq!(classify(Some("chrome.exe"), "Chrome_WidgetWin_1"), None);
        assert_eq!(classify(None, "Notepad"), None);
    }

    #[test]
    fn classe_de_terminal_so_conta_sem_o_executavel() {
        // Um app qualquer com classe de console não vira terminal.
        assert_eq!(classify(Some("malicioso.exe"), "ConsoleWindowClass"), None);
        assert_eq!(classify(Some("chrome.exe"), "mintty"), None);
        assert_eq!(classify(None, "mintty"), Some(AppKind::Terminal));
        assert_eq!(
            classify(None, "CASCADIA_HOSTING_WINDOW_CLASS"),
            Some(AppKind::Terminal)
        );
    }

    #[test]
    fn foco_no_maximo_uma_vez_a_cada_500_ms() {
        let throttle = Throttle::default();
        let start = Instant::now();
        let at = |ms| start + Duration::from_millis(ms);
        assert!(throttle.try_pass(at(0), FOCUS_MIN_INTERVAL));
        assert!(!throttle.try_pass(at(100), FOCUS_MIN_INTERVAL));
        assert!(!throttle.try_pass(at(499), FOCUS_MIN_INTERVAL));
        assert!(throttle.try_pass(at(500), FOCUS_MIN_INTERVAL));
        assert!(!throttle.try_pass(at(900), FOCUS_MIN_INTERVAL));
        assert!(throttle.try_pass(at(1000), FOCUS_MIN_INTERVAL));
    }

    #[test]
    fn titulo_com_o_projeto_vence_a_ordem() {
        let windows = [
            window(1, "meu-app - Google Chrome", None),
            window(2, "PowerShell", Some(AppKind::Terminal)),
            window(
                3,
                "app.ts - Meu-App - Visual Studio Code",
                Some(AppKind::Editor),
            ),
            window(4, "claude: meu-app", Some(AppKind::Terminal)),
        ];
        assert_eq!(choose(&windows, Some("meu-app")), Some(3));
    }

    #[test]
    fn sem_titulo_com_o_projeto_fica_a_mais_recente_conhecida() {
        let windows = [
            window(1, "Explorador de Arquivos", None),
            window(2, "Claude", Some(AppKind::Claude)),
            window(3, "PowerShell", Some(AppKind::Terminal)),
        ];
        assert_eq!(choose(&windows, Some("outro")), Some(2));
        assert_eq!(choose(&windows, None), Some(2));
        assert_eq!(choose(&windows, Some("")), Some(2));
    }

    #[test]
    fn sem_janela_conhecida_nao_escolhe_nada() {
        let windows = [window(1, "meu-app", None)];
        assert_eq!(choose(&windows, Some("meu-app")), None);
        assert_eq!(choose(&[], None), None);
    }

    #[test]
    fn projeto_do_webview_e_higienizado() {
        assert_eq!(
            clean_project(Some(" meu\u{0007}-app ")).as_deref(),
            Some("meu-app")
        );
        assert_eq!(clean_project(Some("\u{200B}")), None);
        assert_eq!(clean_project(None), None);
        let long = "p".repeat(500);
        assert_eq!(
            clean_project(Some(&long)).map(|p| p.chars().count()),
            Some(MAX_PROJECT_CHARS)
        );
    }

    #[test]
    fn devolve_o_primeiro_plano_so_quando_o_menu_o_deixou_conosco() {
        let own = 10;
        assert!(should_restore(5, own, own));
        assert!(should_restore(5, 0, own));
        // A opção escolhida trouxe outra janela: ela fica.
        assert!(!should_restore(5, 7, own));
        assert!(!should_restore(0, own, own));
        assert!(!should_restore(own, own, own));
    }
}
