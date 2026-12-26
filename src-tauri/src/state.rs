//! Estado compartilhado entre os comandos, o menu e as threads: as preferências em memória (com a
//! gravação no config.json) e as marcas da janela do mascote.

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, PoisonError};

use crate::config::{self, Change, Settings};

/// Preferências do usuário: valem na hora (memória) e são salvas no config.json.
pub struct SettingsStore {
    /// `None` se `APPDATA` não existe: as mudanças valem até fechar o app.
    path: Option<PathBuf>,
    current: Mutex<Settings>,
}

impl SettingsStore {
    pub fn load(path: Option<PathBuf>) -> Self {
        let current = match &path {
            Some(path) => config::load_settings(path),
            None => {
                log_error!(
                    "config",
                    "A variável APPDATA está vazia; usando as preferências padrão sem salvar."
                );
                Settings::default()
            }
        };
        Self {
            path,
            current: Mutex::new(current),
        }
    }

    pub fn get(&self) -> Settings {
        self.lock().clone()
    }

    /// Aplica a mudança e grava só as chaves dela, com o mutex preso: o menu e o arrasto
    /// gravando juntos terminam com o arquivo igual à memória. Se gravar falha, a mudança vale
    /// até fechar o app (o log diz o motivo).
    pub fn change(&self, change: &Change) -> Settings {
        let mut current = self.lock();
        change.apply(&mut current);
        if let Some(path) = &self.path {
            if let Err(error) = config::save_patch(path, &change.patch()) {
                log_error!(
                    "config",
                    "Não salvei a preferência em {}: {error}. Ela vale até fechar o app.",
                    path.display()
                );
            }
        }
        current.clone()
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Settings> {
        // Uma thread que entrou em pânico não deixa as preferências pela metade (só atribuições).
        self.current.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

/// Por que o mascote está escondido. As duas marcas são independentes: sair da tela cheia nunca
/// desfaz o "Ocultar" do usuário, e "Mostrar" durante a tela cheia não o põe sobre o jogo.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Visibility {
    pub user_hidden: bool,
    pub hidden_by_fullscreen: bool,
}

impl Visibility {
    pub fn visible(self) -> bool {
        !self.user_hidden && !self.hidden_by_fullscreen
    }
}

/// O que fazer com a janela ao passar de `before` para `after`: `Some(true)` mostrar,
/// `Some(false)` esconder, `None` nada.
pub fn visibility_change(before: Visibility, after: Visibility) -> Option<bool> {
    (before.visible() != after.visible()).then_some(after.visible())
}

/// A janela do mascote: HWND (guardado como número, para as threads não precisarem do Tauri) e
/// marcas que o menu, os comandos e as threads consultam.
pub struct WindowState {
    pub hwnd: isize,
    /// Cliques atravessando a janela (`set_ignore_cursor_events`); começa ligado.
    click_through: AtomicBool,
    dragging: AtomicBool,
    /// Marcas de visibilidade; o mutex fica preso enquanto a janela é mostrada ou escondida, para
    /// o menu e o vigia de tela cheia não se atropelarem.
    visibility: Mutex<Visibility>,
}

impl WindowState {
    pub fn new(hwnd: isize) -> Self {
        Self {
            hwnd,
            click_through: AtomicBool::new(true),
            dragging: AtomicBool::new(false),
            visibility: Mutex::new(Visibility::default()),
        }
    }

    pub fn click_through(&self) -> bool {
        self.click_through.load(Ordering::SeqCst)
    }

    pub fn set_click_through_flag(&self, ignore: bool) {
        self.click_through.store(ignore, Ordering::SeqCst);
    }

    pub fn is_dragging(&self) -> bool {
        self.dragging.load(Ordering::SeqCst)
    }

    /// Marca o início do arrasto; `false` se já havia um.
    pub fn begin_drag(&self) -> bool {
        !self.dragging.swap(true, Ordering::SeqCst)
    }

    pub fn end_drag(&self) {
        self.dragging.store(false, Ordering::SeqCst);
    }

    pub fn user_hidden(&self) -> bool {
        self.visibility().user_hidden
    }

    fn visibility(&self) -> std::sync::MutexGuard<'_, Visibility> {
        self.visibility
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
    }

    /// Muda as marcas com `update` e, se a janela deve aparecer ou sumir, chama `apply` com o
    /// mutex ainda preso. Devolve as marcas novas.
    pub fn update_visibility(
        &self,
        update: impl FnOnce(&mut Visibility),
        apply: impl FnOnce(bool),
    ) -> Visibility {
        let mut flags = self.visibility();
        let before = *flags;
        update(&mut flags);
        if let Some(show) = visibility_change(before, *flags) {
            apply(show);
        }
        *flags
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::color::BodyColor;
    use crate::window_pos::Corner;
    use tempfile::TempDir;

    #[test]
    fn mudanca_vale_na_memoria_e_no_arquivo() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("config.json");
        let store = SettingsStore::load(Some(path.clone()));

        let updated = store.change(&Change::Corner(Corner::TopLeft));

        assert_eq!(updated.canto, Some(Corner::TopLeft));
        assert_eq!(store.get(), updated);
        assert_eq!(config::load_settings(&path), updated);
    }

    #[test]
    fn a_cor_escolhida_sobrevive_a_reabrir_o_app() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("config.json");
        std::fs::write(&path, r#"{"porta":47900,"escala":2}"#).unwrap();

        SettingsStore::load(Some(path.clone())).change(&Change::Color(BodyColor::Pink));

        let reopened = SettingsStore::load(Some(path.clone())).get();
        assert_eq!((reopened.cor, reopened.escala), (BodyColor::Pink, 2));
        assert_eq!(config::saved_port(&path), Some(47900));
    }

    #[test]
    fn sem_appdata_a_mudanca_vale_so_na_memoria() {
        let store = SettingsStore::load(None);
        assert_eq!(store.change(&Change::Scale(2)).escala, 2);
        assert_eq!(store.get().escala, 2);
    }

    #[test]
    fn marcas_da_janela() {
        let state = WindowState::new(7);
        assert!(state.click_through());
        assert!(state.begin_drag());
        assert!(!state.begin_drag());
        assert!(state.is_dragging());
        state.end_drag();
        assert!(!state.is_dragging());
    }

    #[test]
    fn ocultar_do_usuario_e_tela_cheia_sao_independentes() {
        let state = WindowState::new(7);
        let mut applied = Vec::new();
        let mut step = |update: fn(&mut Visibility)| {
            state.update_visibility(update, |show| applied.push(show));
        };
        step(|v| v.hidden_by_fullscreen = true); // jogo em tela cheia: esconde
        step(|v| v.user_hidden = true); // "Ocultar" durante o jogo: já está escondido
        step(|v| v.hidden_by_fullscreen = false); // jogo fechou: continua oculto pelo usuário
        step(|v| v.hidden_by_fullscreen = true); // outro jogo
        step(|v| v.user_hidden = false); // "Mostrar" durante o jogo: não aparece sobre ele
        step(|v| v.hidden_by_fullscreen = false); // jogo fechou: aparece
        assert_eq!(applied, [false, true]);
        assert!(!state.user_hidden());
    }

    #[test]
    fn decisao_de_mostrar_ou_esconder() {
        let shown = Visibility::default();
        let by_user = Visibility {
            user_hidden: true,
            ..shown
        };
        let by_game = Visibility {
            hidden_by_fullscreen: true,
            ..shown
        };
        let both = Visibility {
            user_hidden: true,
            hidden_by_fullscreen: true,
        };
        assert_eq!(visibility_change(shown, by_user), Some(false));
        assert_eq!(visibility_change(by_game, shown), Some(true));
        assert_eq!(visibility_change(both, by_game), None);
        assert_eq!(visibility_change(by_user, by_game), None);
        assert_eq!(visibility_change(shown, shown), None);
    }

    #[test]
    fn gravacoes_simultaneas_deixam_o_arquivo_igual_a_memoria() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("config.json");
        let store = std::sync::Arc::new(SettingsStore::load(Some(path.clone())));
        let workers: Vec<_> = (0..8)
            .map(|i| {
                let store = store.clone();
                std::thread::spawn(move || {
                    for n in 0..10 {
                        let change = if (i + n) % 2 == 0 {
                            Change::Scale(config::SCALES[n % 3])
                        } else {
                            Change::Dropped {
                                corner: None,
                                position: crate::window_pos::Point {
                                    x: i as i32,
                                    y: n as i32,
                                },
                            }
                        };
                        store.change(&change);
                    }
                })
            })
            .collect();
        for worker in workers {
            worker.join().unwrap();
        }
        assert_eq!(config::load_settings(&path), store.get());
    }
}
