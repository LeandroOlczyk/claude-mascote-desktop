//! Menu da bandeja, o mesmo aberto pelo botão direito no mascote. Um único tratador
//! (`on_menu_event`) atende os dois. Cada opção vale na hora, é salva no config.json e avisada
//! ao frontend (`settings-changed`); os itens marcáveis sempre refletem as preferências.
//! "Iniciar com o Windows" é a exceção: não vai para o config.json, a marca é lida do registro
//! (`autostart`). A interpretação do id do item é pura e testada.

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};

use serde::Serialize;
use tauri::menu::{
    CheckMenuItem, IsMenuItem, Menu, MenuEvent, MenuItem, PredefinedMenuItem, Submenu,
};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Emitter, Manager, Wry};

use crate::autostart::{self, RegistryRunEntry};
use crate::birthday::{self, Birthday};
use crate::color::BodyColor;
use crate::config::{self, Change, Settings, SCALES};
use crate::connection::{self, Connection};
use crate::progress_style::ProgressStyle;
use crate::skins::Roots;
use crate::state::{SettingsStore, WindowState};
use crate::window_pos::Corner;
use crate::{hooks_installer, placement, skins, watcher, win32, MAIN_WINDOW};

/// Opções de "Minutos até dormir".
const SLEEP_OPTIONS: [u8; 6] = [1, 2, 5, 10, 15, 30];

const ID_TOGGLE: &str = "toggle";
const ID_QUIT: &str = "quit";
const ID_CATALOG: &str = "catalogo";
const ID_HOOKS: &str = "hooks";
const ID_BUBBLE: &str = "balao";
const ID_DND: &str = "nao-perturbe";
const ID_AUTOSTART: &str = "iniciar-com-windows";
const PREFIX_CHARACTER: &str = "personagem:";
const PREFIX_COLOR: &str = "cor:";
const PREFIX_SCALE: &str = "escala:";
const PREFIX_CORNER: &str = "canto:";
const PREFIX_SLEEP: &str = "dormir:";
const PREFIX_PROGRESS: &str = "andamento:";
const PREFIX_BIRTHDAY: &str = "aniversario:";
/// O resto do id de "Nenhum" em "Meu aniversário".
const NO_BIRTHDAY: &str = "nenhum";

/// Evento com as preferências novas (depois do menu ou do arrasto).
const SETTINGS_CHANGED: &str = "settings-changed";
/// Evento `{ok, message}` que o frontend mostra como aviso no balão. Nasceu para "Reinstalar
/// hooks" e é o único aviso da bandeja que o frontend escuta; a falha de "Iniciar com o Windows" e
/// a escolha do aniversário usam o mesmo.
const NOTICE_EVENT: &str = "hooks-reinstalled";

const TEXT_HIDE: &str = "Ocultar mascote";
const TEXT_SHOW: &str = "Mostrar mascote";

type SetupResult = Result<(), Box<dyn std::error::Error>>;

/// O que um item do menu pede.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum MenuAction {
    Character(String),
    Color(BodyColor),
    Scale(u8),
    Corner(Corner),
    SleepMinutes(u8),
    Progress(ProgressStyle),
    Birthday(Option<Birthday>),
    ToggleBubble,
    ToggleDoNotDisturb,
    ToggleAutostart,
    Catalog,
    ReinstallHooks,
    ToggleVisibility,
    Quit,
}

impl MenuAction {
    /// A mudança de preferência que a ação causa (`None` para ações que não são preferência).
    pub fn change(&self, current: &Settings) -> Option<Change> {
        Some(match self {
            MenuAction::Character(name) => Change::Character(name.clone()),
            MenuAction::Color(color) => Change::Color(*color),
            MenuAction::Scale(scale) => Change::Scale(*scale),
            MenuAction::Corner(corner) => Change::Corner(*corner),
            MenuAction::SleepMinutes(minutes) => Change::SleepMinutes(*minutes),
            MenuAction::Progress(style) => Change::Progress(*style),
            MenuAction::Birthday(birthday) => Change::Birthday(*birthday),
            MenuAction::ToggleBubble => Change::Bubble(!current.balao),
            MenuAction::ToggleDoNotDisturb => Change::DoNotDisturb(!current.nao_perturbe),
            _ => return None,
        })
    }
}

/// Interpreta o id do item. Ids desconhecidos ou com valor fora das regras viram `None`.
pub fn parse_menu_id(id: &str) -> Option<MenuAction> {
    let number = |text: &str| text.parse::<u64>().ok();
    match id {
        ID_TOGGLE => Some(MenuAction::ToggleVisibility),
        ID_QUIT => Some(MenuAction::Quit),
        ID_CATALOG => Some(MenuAction::Catalog),
        ID_HOOKS => Some(MenuAction::ReinstallHooks),
        ID_BUBBLE => Some(MenuAction::ToggleBubble),
        ID_DND => Some(MenuAction::ToggleDoNotDisturb),
        ID_AUTOSTART => Some(MenuAction::ToggleAutostart),
        _ => {
            if let Some(name) = id.strip_prefix(PREFIX_CHARACTER) {
                skins::is_valid_name(name).then(|| MenuAction::Character(name.to_owned()))
            } else if let Some(key) = id.strip_prefix(PREFIX_COLOR) {
                BodyColor::from_key(key).map(MenuAction::Color)
            } else if let Some(value) = id.strip_prefix(PREFIX_SCALE) {
                number(value)
                    .and_then(config::valid_scale)
                    .map(MenuAction::Scale)
            } else if let Some(key) = id.strip_prefix(PREFIX_CORNER) {
                Corner::from_key(key).map(MenuAction::Corner)
            } else if let Some(value) = id.strip_prefix(PREFIX_SLEEP) {
                number(value)
                    .and_then(config::valid_sleep_minutes)
                    .map(MenuAction::SleepMinutes)
            } else if let Some(key) = id.strip_prefix(PREFIX_PROGRESS) {
                ProgressStyle::from_key(key).map(MenuAction::Progress)
            } else if let Some(key) = id.strip_prefix(PREFIX_BIRTHDAY) {
                match key {
                    NO_BIRTHDAY => Some(MenuAction::Birthday(None)),
                    _ => Birthday::from_key(key).map(|date| MenuAction::Birthday(Some(date))),
                }
            } else {
                None
            }
        }
    }
}

/// Um personagem do menu: a pasta (id) e o nome mostrado.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Character {
    pub name: String,
    pub label: String,
}

/// Texto do item de "Minutos até dormir".
fn sleep_label(minutes: u8) -> String {
    match minutes {
        1 => "1 minuto".to_owned(),
        n => format!("{n} minutos"),
    }
}

/// O item do menu diz a data escolhida: com um item por dia do ano, uma marca ficaria escondida.
fn birthday_title(birthday: Option<Birthday>) -> String {
    match birthday {
        Some(date) => format!("Meu aniversário: {}", date.label()),
        None => "Meu aniversário".to_owned(),
    }
}

/// O balão depois da escolha: errar de dia num menu desse tamanho é fácil.
fn birthday_notice(birthday: Option<Birthday>) -> String {
    match birthday {
        Some(date) => format!("Anotado! Seu aniversário é {}", date.label()),
        None => "Pronto, sem data de aniversário".to_owned(),
    }
}

/// Só a troca de personagem precisa de conferência: a skin tem de abrir antes de ser salva (senão
/// a marca do menu ficaria num personagem que não carrega).
fn accept_change(change: &Change, skin_opens: impl Fn(&str) -> bool) -> bool {
    match change {
        Change::Character(name) => skin_opens(name),
        _ => true,
    }
}

/// Uma tarefa por vez: um segundo pedido enquanto a primeira roda é ignorado.
#[derive(Debug, Default)]
struct OneAtATime(AtomicBool);

impl OneAtATime {
    fn try_start(&self) -> bool {
        !self.0.swap(true, Ordering::SeqCst)
    }

    fn finish(&self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

/// "Reinstalar hooks" em andamento.
static REINSTALLING: OneAtATime = OneAtATime(AtomicBool::new(false));

/// Os itens que mudam de estado, guardados para marcar/desmarcar conforme as preferências.
pub struct TrayMenu {
    pub menu: Menu<Wry>,
    characters: Vec<(String, CheckMenuItem<Wry>)>,
    colors: Vec<(BodyColor, CheckMenuItem<Wry>)>,
    scales: Vec<(u8, CheckMenuItem<Wry>)>,
    corners: Vec<(Corner, CheckMenuItem<Wry>)>,
    sleep: Vec<(u8, CheckMenuItem<Wry>)>,
    progress: Vec<(ProgressStyle, CheckMenuItem<Wry>)>,
    birthday: Submenu<Wry>,
    bubble: CheckMenuItem<Wry>,
    do_not_disturb: CheckMenuItem<Wry>,
    autostart: CheckMenuItem<Wry>,
    visibility: MenuItem<Wry>,
}

fn check_item(app: &AppHandle, id: String, text: &str) -> tauri::Result<CheckMenuItem<Wry>> {
    CheckMenuItem::with_id(app, id, text, true, false, None::<&str>)
}

fn submenu<T>(
    app: &AppHandle,
    text: &str,
    items: &[(T, CheckMenuItem<Wry>)],
) -> tauri::Result<Submenu<Wry>> {
    let refs: Vec<&dyn IsMenuItem<Wry>> = items
        .iter()
        .map(|(_, item)| item as &dyn IsMenuItem<Wry>)
        .collect();
    Submenu::with_items(app, text, true, &refs)
}

/// "Meu aniversário": um submenu por mês, com os dias dele.
fn birthday_menu(app: &AppHandle) -> tauri::Result<Submenu<Wry>> {
    let item = |key: &str, text: &str| {
        MenuItem::with_id(
            app,
            format!("{PREFIX_BIRTHDAY}{key}"),
            text,
            true,
            None::<&str>,
        )
    };
    let menu = Submenu::with_items(
        app,
        birthday_title(None),
        true,
        &[
            &item(NO_BIRTHDAY, "Nenhum")?,
            &PredefinedMenuItem::separator(app)?,
        ],
    )?;
    for (month, name) in (1..).zip(birthday::MONTHS) {
        let days = Submenu::new(app, name, true)?;
        for day in 1..=birthday::days_in(month) {
            if let Some(date) = Birthday::new(day.into(), month.into()) {
                days.append(&item(&date.key(), &day.to_string())?)?;
            }
        }
        menu.append(&days)?;
    }
    Ok(menu)
}

impl TrayMenu {
    fn build(app: &AppHandle, characters: &[Character]) -> tauri::Result<Self> {
        let characters = characters
            .iter()
            .map(|character| {
                check_item(
                    app,
                    format!("{PREFIX_CHARACTER}{}", character.name),
                    &character.label,
                )
                .map(|item| (character.name.clone(), item))
            })
            .collect::<tauri::Result<Vec<_>>>()?;
        let colors = BodyColor::ALL
            .iter()
            .map(|&c| {
                check_item(app, format!("{PREFIX_COLOR}{}", c.key()), c.label()).map(|i| (c, i))
            })
            .collect::<tauri::Result<Vec<_>>>()?;
        let scales = SCALES
            .iter()
            .map(|&n| {
                check_item(app, format!("{PREFIX_SCALE}{n}"), &format!("{n}×")).map(|i| (n, i))
            })
            .collect::<tauri::Result<Vec<_>>>()?;
        let corners = Corner::ALL
            .iter()
            .map(|&c| {
                check_item(app, format!("{PREFIX_CORNER}{}", c.key()), c.label()).map(|i| (c, i))
            })
            .collect::<tauri::Result<Vec<_>>>()?;
        let sleep = SLEEP_OPTIONS
            .iter()
            .map(|&n| {
                check_item(app, format!("{PREFIX_SLEEP}{n}"), &sleep_label(n)).map(|i| (n, i))
            })
            .collect::<tauri::Result<Vec<_>>>()?;
        let progress = ProgressStyle::ALL
            .iter()
            .map(|&s| {
                check_item(app, format!("{PREFIX_PROGRESS}{}", s.key()), s.label()).map(|i| (s, i))
            })
            .collect::<tauri::Result<Vec<_>>>()?;
        let birthday = birthday_menu(app)?;
        let bubble = check_item(app, ID_BUBBLE.to_owned(), "Balão de fala")?;
        let do_not_disturb = check_item(app, ID_DND.to_owned(), "Não perturbe")?;
        let autostart = check_item(app, ID_AUTOSTART.to_owned(), "Iniciar com o Windows")?;
        let visibility = MenuItem::with_id(app, ID_TOGGLE, TEXT_HIDE, true, None::<&str>)?;

        let character_menu = if characters.is_empty() {
            let none = MenuItem::new(app, "Nenhum personagem encontrado", false, None::<&str>)?;
            Submenu::with_items(app, "Personagem", true, &[&none])?
        } else {
            submenu(app, "Personagem", &characters)?
        };
        let menu = Menu::with_items(
            app,
            &[
                &character_menu,
                &submenu(app, "Cor", &colors)?,
                &submenu(app, "Tamanho", &scales)?,
                &submenu(app, "Canto", &corners)?,
                &submenu(app, "Minutos até dormir", &sleep)?,
                &submenu(app, "Andamento da tarefa", &progress)?,
                &birthday,
                &bubble,
                &do_not_disturb,
                &autostart,
                &PredefinedMenuItem::separator(app)?,
                &MenuItem::with_id(
                    app,
                    ID_CATALOG,
                    "Ver todas as animações",
                    true,
                    None::<&str>,
                )?,
                &MenuItem::with_id(
                    app,
                    ID_HOOKS,
                    "Reinstalar hooks do Claude Code",
                    true,
                    None::<&str>,
                )?,
                &PredefinedMenuItem::separator(app)?,
                &visibility,
                &MenuItem::with_id(app, ID_QUIT, "Sair", true, None::<&str>)?,
            ],
        )?;
        Ok(Self {
            menu,
            characters,
            colors,
            scales,
            corners,
            sleep,
            progress,
            birthday,
            bubble,
            do_not_disturb,
            autostart,
            visibility,
        })
    }

    /// Marca exatamente as opções em vigor (o Windows inverte a marca de quem foi clicado).
    fn sync(&self, settings: &Settings, user_hidden: bool) -> tauri::Result<()> {
        for (name, item) in &self.characters {
            item.set_checked(*name == settings.personagem)?;
        }
        for (color, item) in &self.colors {
            item.set_checked(*color == settings.cor)?;
        }
        for (scale, item) in &self.scales {
            item.set_checked(*scale == settings.escala)?;
        }
        for (corner, item) in &self.corners {
            item.set_checked(Some(*corner) == settings.canto)?;
        }
        for (minutes, item) in &self.sleep {
            item.set_checked(*minutes == settings.minutos_para_dormir)?;
        }
        for (style, item) in &self.progress {
            item.set_checked(*style == settings.andamento)?;
        }
        self.birthday
            .set_text(birthday_title(settings.aniversario))?;
        self.bubble.set_checked(settings.balao)?;
        self.do_not_disturb.set_checked(settings.nao_perturbe)?;
        self.visibility
            .set_text(if user_hidden { TEXT_SHOW } else { TEXT_HIDE })
    }
}

/// Cria o ícone da bandeja com o menu completo e guarda o menu no estado do app (o comando
/// `open_menu` usa o mesmo).
pub fn setup(app: &AppHandle, characters: &[Character]) -> SetupResult {
    let tray_menu = TrayMenu::build(app, characters)?;
    let icon = app
        .default_window_icon()
        .cloned()
        .ok_or("O ícone do aplicativo não foi encontrado. Gere os ícones antes de compilar.")?;
    TrayIconBuilder::new()
        .icon(icon)
        .tooltip("ClaudePet")
        .menu(&tray_menu.menu)
        .on_menu_event(handle_menu_event)
        .build(app)?;
    app.manage(tray_menu);
    sync_checks(app, &app.state::<SettingsStore>().get());
    show_autostart(app, false);
    Ok(())
}

/// Marca "Iniciar com o Windows" conforme o registro. Se ele não puder ser lido, o motivo vai para
/// o log e a marca fica como estava antes: depois de um clique (`after_click`), desfaz a inversão
/// que o Windows já fez; na partida, continua desmarcada.
fn show_autostart(app: &AppHandle, after_click: bool) {
    let Some(menu) = app.try_state::<TrayMenu>() else {
        return;
    };
    let checked = match autostart::is_enabled(&RegistryRunEntry) {
        Ok(enabled) => Ok(enabled),
        Err(error) => {
            log_error!(
                "bandeja",
                "Não consegui ler \"Iniciar com o Windows\" no registro: {error}"
            );
            if !after_click {
                return;
            }
            menu.autostart.is_checked().map(|clicked| !clicked)
        }
    };
    if let Err(error) = checked.and_then(|checked| menu.autostart.set_checked(checked)) {
        log_error!(
            "bandeja",
            "Não consegui marcar \"Iniciar com o Windows\": {error}"
        );
    }
}

/// Na primeira abertura, pergunta se o app deve abrir com o Windows. Roda numa thread própria: a
/// caixa espera a resposta sem parar o mascote.
pub fn ask_autostart(app: AppHandle, config: PathBuf) {
    let spawned = std::thread::Builder::new()
        .name("claudepet-inicio".into())
        .spawn(move || {
            let mut said_yes = false;
            let result = std::env::current_exe()
                .map_err(|error| autostart::AutostartError::ExePath(error.to_string()))
                .and_then(|exe| {
                    autostart::ask_once(
                        &RegistryRunEntry,
                        &exe,
                        || config::mark_once(&config, autostart::ASKED_KEY),
                        || {
                            said_yes = win32::ask_yes_no("ClaudePet", autostart::QUESTION);
                            said_yes
                        },
                    )
                });
            match result {
                Ok(true) => show_autostart(&app, false),
                Ok(false) => {}
                Err(error) => {
                    log_error!(
                        "inicio",
                        "Não consegui configurar \"Iniciar com o Windows\": {error}"
                    );
                    if said_yes {
                        notify(&app, false, autostart::TOGGLE_FAILED.to_owned());
                    }
                }
            }
        });
    if let Err(error) = spawned {
        log_error!("inicio", "Não consegui abrir a pergunta: {error}");
    }
}

/// Liga ou desliga a entrada do registro com o caminho atual do exe; falha vira aviso no balão.
fn toggle_autostart(app: &AppHandle) {
    let result = std::env::current_exe()
        .map_err(|error| autostart::AutostartError::ExePath(error.to_string()))
        .and_then(|exe| autostart::toggle(&RegistryRunEntry, &exe));
    if let Err(error) = result {
        log_error!(
            "bandeja",
            "Não consegui mudar \"Iniciar com o Windows\": {error}"
        );
        notify(app, false, autostart::TOGGLE_FAILED.to_owned());
    }
    show_autostart(app, true);
}

/// Atualiza as marcas do menu (depois de mudar uma preferência por qualquer caminho).
pub fn sync_checks(app: &AppHandle, settings: &Settings) {
    let Some(menu) = app.try_state::<TrayMenu>() else {
        return;
    };
    let user_hidden = app.state::<WindowState>().user_hidden();
    if let Err(error) = menu.sync(settings, user_hidden) {
        log_error!(
            "bandeja",
            "Não consegui atualizar as marcas do menu: {error}"
        );
    }
}

fn handle_menu_event(app: &AppHandle, event: MenuEvent) {
    let Some(action) = parse_menu_id(event.id().as_ref()) else {
        return;
    };
    match action {
        MenuAction::Quit => app.exit(0),
        MenuAction::ToggleVisibility => toggle_visibility(app),
        MenuAction::Catalog => emit(app, "menu-action", MenuActionPayload { action: "catalogo" }),
        MenuAction::ReinstallHooks => reinstall_hooks(app),
        MenuAction::ToggleAutostart => toggle_autostart(app),
        setting => apply_setting(app, &setting),
    }
}

fn apply_setting(app: &AppHandle, action: &MenuAction) {
    let store = app.state::<SettingsStore>();
    let Some(change) = action.change(&store.get()) else {
        return;
    };
    let roots = app.state::<Roots>();
    let skin_opens = |name: &str| match skins::load(&roots, name) {
        Ok(_) => true,
        Err(error) => {
            log_error!(
                "bandeja",
                "O personagem {name} não abre: {error}. Mantive o atual."
            );
            false
        }
    };
    if !accept_change(&change, skin_opens) {
        // Desfaz a marca que o Windows pôs no item clicado.
        sync_checks(app, &store.get());
        return;
    }
    let settings = store.change(&change);
    sync_checks(app, &settings);
    if let Change::Corner(corner) = change {
        reposition_to(app, corner);
    }
    // Antes da mudança: se a data for hoje, a festa espera o aviso sair do balão.
    if let Change::Birthday(birthday) = change {
        notify(app, true, birthday_notice(birthday));
    }
    emit_settings_changed(app, &settings);
}

/// Avisa o frontend das preferências em vigor.
pub fn emit_settings_changed(app: &AppHandle, settings: &Settings) {
    emit(app, SETTINGS_CHANGED, settings);
}

fn reposition_to(app: &AppHandle, corner: Corner) {
    let Some(window) = app.get_webview_window(MAIN_WINDOW) else {
        return;
    };
    if let Err(error) = placement::reposition(&window, Some(corner)) {
        log_error!(
            "bandeja",
            "Não consegui mover o mascote para o canto: {error}"
        );
    }
}

fn toggle_visibility(app: &AppHandle) {
    set_user_hidden(app, |hidden| !hidden);
}

/// Traz o mascote de volta se o usuário o tinha ocultado (ele abriu o ClaudePet de novo).
pub fn show(app: &AppHandle) {
    set_user_hidden(app, |_| false);
}

fn set_user_hidden(app: &AppHandle, change: impl FnOnce(bool) -> bool) {
    let Some(window) = app.get_webview_window(MAIN_WINDOW) else {
        return;
    };
    let state = app.state::<WindowState>();
    let hwnd = state.hwnd;
    state.update_visibility(
        |flags| {
            flags.user_hidden = change(flags.user_hidden);
            if !flags.user_hidden {
                // Reavalia a tela cheia antes de mostrar: "Mostrar" não põe o mascote sobre o jogo.
                flags.hidden_by_fullscreen = watcher::fullscreen_now(hwnd);
            }
        },
        |show| watcher::apply_visibility(&window, show),
    );
    sync_checks(app, &app.state::<SettingsStore>().get());
}

#[derive(Clone, Serialize)]
struct MenuActionPayload {
    action: &'static str,
}

#[derive(Clone, Serialize)]
struct NoticePayload {
    ok: bool,
    message: String,
}

/// Aviso no balão (`error` visual quando `ok` é falso).
fn notify(app: &AppHandle, ok: bool, message: String) {
    emit(app, NOTICE_EVENT, NoticePayload { ok, message });
}

/// Roda a reinstalação fora da thread principal (lê e grava arquivos), uma por vez, e avisa o
/// resultado.
fn reinstall_hooks(app: &AppHandle) {
    if !REINSTALLING.try_start() {
        log_error!("bandeja", "A reinstalação dos hooks já está em andamento.");
        return;
    }
    let port = app.state::<Connection>().port();
    let thread_app = app.clone();
    let spawned = std::thread::Builder::new()
        .name("claudepet-hooks".into())
        .spawn(move || {
            let result = hooks_installer::reinstall(port);
            REINSTALLING.finish();
            // Antes do aviso: a volta da ligação troca o balão, e quem fica é o aviso.
            connection::refresh(&thread_app);
            let (ok, message) =
                reinstall_notice(result, thread_app.state::<Connection>().problem());
            notify(&thread_app, ok, message);
        });
    if let Err(error) = spawned {
        REINSTALLING.finish();
        log_error!(
            "bandeja",
            "Não consegui iniciar a reinstalação dos hooks: {error}"
        );
        notify(app, false, hooks_installer::REINSTALL_FAILED.to_owned());
    }
}

/// O aviso depois de reinstalar. Reinstalar não basta se ainda não há ligação (o servidor local não
/// subiu): aí vale o que fazer (`problem`), e não um "Pronto!".
fn reinstall_notice(result: Result<String, String>, problem: Option<&str>) -> (bool, String) {
    match (result, problem) {
        (Ok(done), None) => (true, done),
        (Ok(_), Some(problem)) => (false, problem.to_owned()),
        (Err(failure), _) => (false, failure),
    }
}

fn emit(app: &AppHandle, event: &str, payload: impl Serialize + Clone) {
    if let Err(error) = app.emit(event, payload) {
        log_error!("bandeja", "falha ao emitir {event}: {error}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reinstalar_so_diz_pronto_se_a_ligacao_voltou() {
        let (done, failed) = (|| Ok("Pronto".to_owned()), || Err("Falhou".to_owned()));
        assert_eq!(reinstall_notice(done(), None), (true, "Pronto".to_owned()));
        assert_eq!(
            reinstall_notice(done(), Some("Reabra")),
            (false, "Reabra".to_owned())
        );
        assert_eq!(
            reinstall_notice(failed(), Some("Reabra")),
            (false, "Falhou".to_owned())
        );
    }

    #[test]
    fn ids_fixos() {
        assert_eq!(parse_menu_id("toggle"), Some(MenuAction::ToggleVisibility));
        assert_eq!(parse_menu_id("quit"), Some(MenuAction::Quit));
        assert_eq!(parse_menu_id("catalogo"), Some(MenuAction::Catalog));
        assert_eq!(parse_menu_id("hooks"), Some(MenuAction::ReinstallHooks));
        assert_eq!(parse_menu_id("balao"), Some(MenuAction::ToggleBubble));
        assert_eq!(
            parse_menu_id("nao-perturbe"),
            Some(MenuAction::ToggleDoNotDisturb)
        );
        assert_eq!(
            parse_menu_id("iniciar-com-windows"),
            Some(MenuAction::ToggleAutostart)
        );
        assert_eq!(parse_menu_id(""), None);
        assert_eq!(parse_menu_id("outro"), None);
    }

    #[test]
    fn ids_com_valor_seguem_as_regras_do_config() {
        assert_eq!(
            parse_menu_id("personagem:pikachu"),
            Some(MenuAction::Character("pikachu".into()))
        );
        assert_eq!(parse_menu_id("personagem:_comum"), None);
        assert_eq!(parse_menu_id("personagem:../x"), None);
        assert_eq!(
            parse_menu_id("cor:azul"),
            Some(MenuAction::Color(BodyColor::Blue))
        );
        assert_eq!(parse_menu_id("cor:dourado"), None);
        assert_eq!(parse_menu_id("escala:4"), Some(MenuAction::Scale(4)));
        assert_eq!(parse_menu_id("escala:5"), None);
        assert_eq!(parse_menu_id("escala:x"), None);
        assert_eq!(
            parse_menu_id("canto:superior-esquerdo"),
            Some(MenuAction::Corner(Corner::TopLeft))
        );
        assert_eq!(parse_menu_id("canto:meio"), None);
        assert_eq!(
            parse_menu_id("dormir:30"),
            Some(MenuAction::SleepMinutes(30))
        );
        assert_eq!(parse_menu_id("dormir:0"), None);
        assert_eq!(
            parse_menu_id("andamento:porcentagem"),
            Some(MenuAction::Progress(ProgressStyle::Percent))
        );
        assert_eq!(parse_menu_id("andamento:barra"), None);
        assert_eq!(
            parse_menu_id("aniversario:29-2"),
            Some(MenuAction::Birthday(Birthday::new(29, 2)))
        );
        assert_eq!(
            parse_menu_id("aniversario:nenhum"),
            Some(MenuAction::Birthday(None))
        );
        for invalid in ["aniversario:", "aniversario:31-2", "aniversario:hoje"] {
            assert_eq!(parse_menu_id(invalid), None, "{invalid}");
        }
    }

    #[test]
    fn todas_as_opcoes_do_menu_sao_aceitas() {
        for n in SCALES {
            assert!(parse_menu_id(&format!("{PREFIX_SCALE}{n}")).is_some());
        }
        for n in SLEEP_OPTIONS {
            assert!(parse_menu_id(&format!("{PREFIX_SLEEP}{n}")).is_some());
        }
        for color in BodyColor::ALL {
            assert!(parse_menu_id(&format!("{PREFIX_COLOR}{}", color.key())).is_some());
        }
        for style in ProgressStyle::ALL {
            assert!(parse_menu_id(&format!("{PREFIX_PROGRESS}{}", style.key())).is_some());
        }
        for corner in Corner::ALL {
            assert!(parse_menu_id(&format!("{PREFIX_CORNER}{}", corner.key())).is_some());
        }
    }

    #[test]
    fn acoes_viram_mudancas_e_os_liga_desliga_invertem() {
        let settings = Settings::default();
        assert_eq!(
            MenuAction::ToggleBubble.change(&settings),
            Some(Change::Bubble(false))
        );
        assert_eq!(
            MenuAction::ToggleDoNotDisturb.change(&settings),
            Some(Change::DoNotDisturb(true))
        );
        assert_eq!(
            MenuAction::Corner(Corner::TopRight).change(&settings),
            Some(Change::Corner(Corner::TopRight))
        );
        assert_eq!(
            MenuAction::Color(BodyColor::Green).change(&settings),
            Some(Change::Color(BodyColor::Green))
        );
        assert_eq!(
            MenuAction::Progress(ProgressStyle::Hidden).change(&settings),
            Some(Change::Progress(ProgressStyle::Hidden))
        );
        assert_eq!(
            MenuAction::Scale(2).change(&settings),
            Some(Change::Scale(2))
        );
        for action in [
            MenuAction::Catalog,
            MenuAction::Quit,
            MenuAction::ReinstallHooks,
            MenuAction::ToggleVisibility,
            MenuAction::ToggleAutostart,
        ] {
            assert_eq!(action.change(&settings), None);
        }
    }

    #[test]
    fn aniversario_aparece_no_menu_e_no_balao() {
        let date = Birthday::new(1, 3);
        assert_eq!(birthday_title(None), "Meu aniversário");
        assert_eq!(birthday_title(date), "Meu aniversário: 1º de março");
        assert_eq!(
            birthday_notice(date),
            "Anotado! Seu aniversário é 1º de março"
        );
        assert_eq!(birthday_notice(None), "Pronto, sem data de aniversário");
        assert_eq!(
            MenuAction::Birthday(date).change(&Settings::default()),
            Some(Change::Birthday(date))
        );
    }

    #[test]
    fn rotulos_de_minutos_ate_dormir() {
        assert_eq!(sleep_label(1), "1 minuto");
        assert_eq!(sleep_label(2), "2 minutos");
        assert_eq!(sleep_label(30), "30 minutos");
    }

    #[test]
    fn troca_de_personagem_so_vale_se_a_skin_abre() {
        let opens = |name: &str| name == "claude";
        assert!(accept_change(&Change::Character("claude".into()), opens));
        assert!(!accept_change(&Change::Character("quebrado".into()), opens));
        assert!(accept_change(&Change::Scale(2), |_| false));
        assert!(accept_change(&Change::Bubble(true), |_| false));
    }

    #[test]
    fn reinstalacao_uma_por_vez() {
        let busy = OneAtATime::default();
        assert!(busy.try_start());
        assert!(!busy.try_start());
        busy.finish();
        assert!(busy.try_start());
    }
}
