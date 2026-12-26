//! Chamadas à API do Windows, cada uma numa função pequena e segura de usar. Nenhuma decisão
//! mora aqui: as regras (grudar, tela cheia, escolha da janela) ficam em funções puras nos módulos
//! que usam estas. Janelas são passadas como `isize` (HWND), para as threads não dependerem do Tauri.

use std::ffi::c_void;
use std::io;
use std::path::Path;

use windows_sys::Win32::Foundation::{
    CloseHandle, GetLastError, ERROR_ALREADY_EXISTS, ERROR_FILE_NOT_FOUND, ERROR_MORE_DATA,
    ERROR_SUCCESS, ERROR_UNSUPPORTED_TYPE, FALSE, HANDLE, HWND, LPARAM, LRESULT, POINT, RECT,
    SYSTEMTIME, TRUE, WAIT_OBJECT_0, WIN32_ERROR, WPARAM,
};
use windows_sys::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED};
use windows_sys::Win32::Graphics::Gdi::{
    GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
};
use windows_sys::Win32::System::Registry::{
    RegDeleteKeyValueW, RegGetValueW, RegSetKeyValueW, HKEY_CURRENT_USER, REG_SZ, RRF_NOEXPAND,
    RRF_RT_REG_EXPAND_SZ, RRF_RT_REG_SZ,
};
use windows_sys::Win32::System::SystemInformation::GetLocalTime;
use windows_sys::Win32::System::Threading::{
    AttachThreadInput, CreateEventW, GetCurrentThreadId, OpenProcess, QueryFullProcessImageNameW,
    SetEvent, WaitForSingleObject, INFINITE, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
};
use windows_sys::Win32::UI::HiDpi::GetDpiForWindow;
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON, VK_RBUTTON};
use windows_sys::Win32::UI::Shell::{
    DefSubclassProc, RemoveWindowSubclass, SHQueryUserNotificationState, SetWindowSubclass,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    BringWindowToTop, EnumWindows, GetClassNameW, GetCursorPos, GetForegroundWindow,
    GetSystemMetrics, GetWindow, GetWindowRect, GetWindowTextW, GetWindowThreadProcessId, IsIconic,
    IsWindowVisible, MessageBoxW, SetForegroundWindow, ShowWindow, GW_OWNER, IDYES, MA_NOACTIVATE,
    MB_DEFBUTTON2, MB_ICONQUESTION, MB_SETFOREGROUND, MB_TOPMOST, MB_YESNO, SM_SWAPBUTTON,
    SW_RESTORE, WM_MOUSEACTIVATE, WM_NCDESTROY,
};

use crate::app_log::Timestamp;
use crate::window_pos::{Point, Rect};

/// DPI de 100% no Windows.
const BASE_DPI: f64 = 96.0;
const MAX_TEXT_CHARS: usize = 512;
const MAX_PATH_CHARS: usize = 1024;
/// Identificador da nossa subclasse da janela do mascote.
const NO_ACTIVATE_SUBCLASS_ID: usize = 0xC1A0;

fn hwnd(value: isize) -> HWND {
    value as HWND
}

fn rect_from(rect: RECT) -> Rect {
    Rect {
        x: rect.left,
        y: rect.top,
        width: rect.right - rect.left,
        height: rect.bottom - rect.top,
    }
}

/// Posição do cursor em pixels físicos da tela.
pub fn cursor_pos() -> Option<Point> {
    let mut point = POINT { x: 0, y: 0 };
    // SAFETY: `point` é uma variável local válida durante a chamada.
    let ok = unsafe { GetCursorPos(&mut point) } != 0;
    ok.then_some(Point {
        x: point.x,
        y: point.y,
    })
}

/// Retângulo da janela em pixels físicos da tela.
pub fn window_rect(window: isize) -> Option<Rect> {
    let mut rect = RECT {
        left: 0,
        top: 0,
        right: 0,
        bottom: 0,
    };
    // SAFETY: `rect` é local; um HWND inválido só faz a função devolver 0.
    let ok = unsafe { GetWindowRect(hwnd(window), &mut rect) } != 0;
    ok.then_some(rect_from(rect))
}

/// Escala do monitor em que a janela está (1,0 = 100%).
pub fn window_scale(window: isize) -> f64 {
    // SAFETY: sem ponteiros; um HWND inválido devolve 0.
    let dpi = unsafe { GetDpiForWindow(hwnd(window)) };
    if dpi == 0 {
        1.0
    } else {
        f64::from(dpi) / BASE_DPI
    }
}

pub fn is_visible(window: isize) -> bool {
    // SAFETY: sem ponteiros; um HWND inválido devolve 0.
    unsafe { IsWindowVisible(hwnd(window)) != 0 }
}

/// O botão principal do mouse está pressionado agora (respeita a troca de botões para canhotos).
pub fn primary_button_down() -> bool {
    // SAFETY: sem ponteiros.
    let swapped = unsafe { GetSystemMetrics(SM_SWAPBUTTON) } != 0;
    let button = if swapped { VK_RBUTTON } else { VK_LBUTTON };
    // SAFETY: sem ponteiros; o bit mais alto indica o botão pressionado.
    let state = unsafe { GetAsyncKeyState(i32::from(button)) };
    state < 0
}

/// Janela em primeiro plano, ou 0.
pub fn foreground_window() -> isize {
    // SAFETY: sem argumentos.
    unsafe { GetForegroundWindow() as isize }
}

/// Janelas de nível superior, da mais à frente para a mais atrás.
pub fn top_level_windows() -> Vec<isize> {
    let mut windows: Vec<isize> = Vec::new();
    // SAFETY: o ponteiro para `windows` vale durante toda a chamada (EnumWindows é síncrona) e o
    // callback só o usa enquanto ela roda.
    unsafe {
        EnumWindows(
            Some(collect_window),
            &mut windows as *mut Vec<isize> as LPARAM,
        );
    }
    windows
}

unsafe extern "system" fn collect_window(window: HWND, list: LPARAM) -> i32 {
    // SAFETY: `list` é o `&mut Vec<isize>` passado por `top_level_windows`, vivo durante o EnumWindows.
    let list = unsafe { &mut *(list as *mut Vec<isize>) };
    list.push(window as isize);
    TRUE
}

/// Janela que aparece na barra de tarefas/Alt+Tab: visível, sem dona e não "escondida" pelo DWM
/// (apps da Store suspensos e janelas de outras áreas de trabalho virtuais ficam "cloaked").
pub fn is_user_window(window: isize) -> bool {
    // SAFETY: sem ponteiros; um HWND inválido devolve 0/nulo.
    let visible = unsafe { IsWindowVisible(hwnd(window)) } != 0;
    // SAFETY: idem.
    let owned = !unsafe { GetWindow(hwnd(window), GW_OWNER) }.is_null();
    visible && !owned && !is_cloaked(window)
}

fn is_cloaked(window: isize) -> bool {
    let mut cloaked: u32 = 0;
    // SAFETY: `cloaked` é local e tem exatamente o tamanho informado.
    let result = unsafe {
        DwmGetWindowAttribute(
            hwnd(window),
            DWMWA_CLOAKED as u32,
            &mut cloaked as *mut u32 as *mut c_void,
            std::mem::size_of::<u32>() as u32,
        )
    };
    result == 0 && cloaked != 0
}

/// Título da janela (vazio se não tem).
pub fn window_title(window: isize) -> String {
    let mut buffer = [0u16; MAX_TEXT_CHARS];
    // SAFETY: o buffer local tem o tamanho informado; janelas de outros processos não recebem
    // mensagem (o texto vem do sistema), então a chamada não trava.
    let len = unsafe { GetWindowTextW(hwnd(window), buffer.as_mut_ptr(), buffer.len() as i32) };
    utf16_prefix(&buffer, len)
}

/// Classe da janela (por exemplo `ConsoleWindowClass`).
pub fn window_class(window: isize) -> String {
    let mut buffer = [0u16; MAX_TEXT_CHARS];
    // SAFETY: o buffer local tem o tamanho informado.
    let len = unsafe { GetClassNameW(hwnd(window), buffer.as_mut_ptr(), buffer.len() as i32) };
    utf16_prefix(&buffer, len)
}

fn utf16_prefix(buffer: &[u16], len: i32) -> String {
    let len = usize::try_from(len).unwrap_or(0).min(buffer.len());
    String::from_utf16_lossy(&buffer[..len])
}

/// Nome do executável dono da janela (por exemplo `WindowsTerminal.exe`), se o sistema permitir ler.
pub fn process_name(window: isize) -> Option<String> {
    let mut pid = 0u32;
    // SAFETY: `pid` é local.
    unsafe { GetWindowThreadProcessId(hwnd(window), &mut pid) };
    if pid == 0 {
        return None;
    }
    // SAFETY: sem ponteiros; o handle é fechado logo abaixo.
    let process = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid) };
    if process.is_null() {
        return None;
    }
    let mut buffer = [0u16; MAX_PATH_CHARS];
    let mut len = buffer.len() as u32;
    // SAFETY: buffer e tamanho locais e coerentes; `process` é um handle aberto acima.
    let ok = unsafe {
        QueryFullProcessImageNameW(process, PROCESS_NAME_WIN32, buffer.as_mut_ptr(), &mut len)
    } != 0;
    // SAFETY: fecha o handle aberto acima, uma única vez.
    unsafe { CloseHandle(process) };
    if !ok {
        return None;
    }
    let path = String::from_utf16_lossy(&buffer[..(len as usize).min(buffer.len())]);
    Path::new(&path)
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
}

/// Área total do monitor em que a janela está (`rcMonitor`).
pub fn monitor_rect(window: isize) -> Option<Rect> {
    // SAFETY: sem ponteiros; com DEFAULTTONEAREST sempre há um monitor.
    let monitor = unsafe { MonitorFromWindow(hwnd(window), MONITOR_DEFAULTTONEAREST) };
    if monitor.is_null() {
        return None;
    }
    // SAFETY: MONITORINFO é uma struct C simples; zerada é um valor válido.
    let mut info: MONITORINFO = unsafe { std::mem::zeroed() };
    info.cbSize = std::mem::size_of::<MONITORINFO>() as u32;
    // SAFETY: `info` é local, com `cbSize` preenchido como a API exige.
    let ok = unsafe { GetMonitorInfoW(monitor, &mut info) } != 0;
    ok.then_some(rect_from(info.rcMonitor))
}

/// Estado do usuário segundo o Windows (`QUERY_USER_NOTIFICATION_STATE`), ou `None` se falhar.
pub fn notification_state() -> Option<i32> {
    let mut state = 0;
    // SAFETY: `state` é local.
    let result = unsafe { SHQueryUserNotificationState(&mut state) };
    (result == 0).then_some(state)
}

/// Traz a janela para a frente (restaura se minimizada). Se o Windows recusar, tenta de novo
/// ligando a entrada desta thread à da janela em primeiro plano.
pub fn bring_to_front(window: isize) -> bool {
    let target = hwnd(window);
    // SAFETY: sem ponteiros; um HWND inválido só faz as funções falharem.
    unsafe {
        if IsIconic(target) != 0 {
            ShowWindow(target, SW_RESTORE);
        }
        if SetForegroundWindow(target) != 0 {
            return true;
        }
    }
    bring_to_front_attached(target)
}

fn bring_to_front_attached(target: HWND) -> bool {
    // SAFETY: sem ponteiros (o id do processo não é pedido); a ligação é desfeita antes de sair.
    unsafe {
        let foreground = GetForegroundWindow();
        let their_thread = GetWindowThreadProcessId(foreground, std::ptr::null_mut());
        let our_thread = GetCurrentThreadId();
        let attached = their_thread != 0
            && their_thread != our_thread
            && AttachThreadInput(our_thread, their_thread, TRUE) != 0;
        BringWindowToTop(target);
        let ok = SetForegroundWindow(target) != 0;
        if attached {
            AttachThreadInput(our_thread, their_thread, FALSE);
        }
        ok || GetForegroundWindow() == target
    }
}

/// Faz o clique na janela nunca ativá-la (responde `MA_NOACTIVATE` a `WM_MOUSEACTIVATE`).
/// Precisa rodar na thread dona da janela (a principal).
pub fn prevent_mouse_activation(window: isize) -> bool {
    // SAFETY: a subclasse é uma função estática sem dados; ela se remove no WM_NCDESTROY.
    unsafe {
        SetWindowSubclass(
            hwnd(window),
            Some(no_activate_proc),
            NO_ACTIVATE_SUBCLASS_ID,
            0,
        ) != 0
    }
}

unsafe extern "system" fn no_activate_proc(
    window: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    _id: usize,
    _data: usize,
) -> LRESULT {
    if message == WM_MOUSEACTIVATE {
        return MA_NOACTIVATE as LRESULT;
    }
    if message == WM_NCDESTROY {
        // SAFETY: remove a própria subclasse, instalada com este id, na thread dona da janela.
        unsafe { RemoveWindowSubclass(window, Some(no_activate_proc), NO_ACTIVATE_SUBCLASS_ID) };
    }
    // SAFETY: repassa a mensagem, com os mesmos argumentos, ao próximo da cadeia.
    unsafe { DefSubclassProc(window, message, wparam, lparam) }
}

/// Data e hora local, para o log.
pub fn local_time() -> Timestamp {
    let mut now = SYSTEMTIME {
        wYear: 0,
        wMonth: 0,
        wDayOfWeek: 0,
        wDay: 0,
        wHour: 0,
        wMinute: 0,
        wSecond: 0,
        wMilliseconds: 0,
    };
    // SAFETY: `now` é uma variável local válida durante a chamada.
    unsafe { GetLocalTime(&mut now) };
    Timestamp {
        year: now.wYear,
        month: now.wMonth,
        day: now.wDay,
        hour: now.wHour,
        minute: now.wMinute,
        second: now.wSecond,
    }
}

/// Caixa "Sim/Não" do Windows; espera a resposta. O padrão é "Não", para um Enter digitado em
/// outro programa quando ela aparece não valer como "Sim".
pub fn ask_yes_no(title: &str, text: &str) -> bool {
    let (title, text) = (wide(title), wide(text));
    // SAFETY: os dois textos terminam em zero e vivem até a chamada voltar; sem janela dona.
    let answer = unsafe {
        MessageBoxW(
            std::ptr::null_mut(),
            text.as_ptr(),
            title.as_ptr(),
            MB_YESNO | MB_ICONQUESTION | MB_DEFBUTTON2 | MB_SETFOREGROUND | MB_TOPMOST,
        )
    };
    answer == IDYES
}

/// Sinal com nome, visto por todos os processos do usuário nesta sessão do Windows. Existe enquanto
/// algum processo o tiver aberto.
pub struct NamedSignal(isize);

impl NamedSignal {
    /// Abre o sinal. O segundo valor diz se ele já existia (outro processo o criou).
    pub fn open(name: &str) -> io::Result<(Self, bool)> {
        let name = wide(name);
        // SAFETY: `name` termina em zero e vive até a chamada voltar; atributos nulos são aceitos.
        // GetLastError vem logo depois, sem outra chamada no meio.
        let (handle, error) = unsafe {
            let handle = CreateEventW(std::ptr::null(), FALSE, FALSE, name.as_ptr());
            (handle, GetLastError())
        };
        if handle.is_null() {
            return Err(io::Error::from_raw_os_error(error as i32));
        }
        Ok((Self(handle as isize), error == ERROR_ALREADY_EXISTS))
    }

    pub fn notify(&self) -> io::Result<()> {
        // SAFETY: o identificador vale enquanto `self` existir.
        match unsafe { SetEvent(self.0 as HANDLE) } {
            FALSE => Err(io::Error::last_os_error()),
            _ => Ok(()),
        }
    }

    /// Espera o próximo aviso, sem prazo.
    pub fn wait(&self) -> io::Result<()> {
        // SAFETY: o identificador vale enquanto `self` existir.
        match unsafe { WaitForSingleObject(self.0 as HANDLE, INFINITE) } {
            WAIT_OBJECT_0 => Ok(()),
            _ => Err(io::Error::last_os_error()),
        }
    }
}

impl Drop for NamedSignal {
    fn drop(&mut self) {
        // SAFETY: o identificador foi aberto em `open` e só é fechado aqui.
        unsafe { CloseHandle(self.0 as HANDLE) };
    }
}

/// Texto UTF-16 terminado em zero, para as APIs `...W`.
fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain(std::iter::once(0)).collect()
}

fn registry_result(code: WIN32_ERROR) -> io::Result<()> {
    match code {
        ERROR_SUCCESS => Ok(()),
        code => Err(io::Error::from_raw_os_error(code as i32)),
    }
}

/// Valor de texto em `HKEY_CURRENT_USER\<subkey>`. `None` se a chave ou o valor não existem.
/// Um valor de outro tipo (não texto) volta como texto vazio: ele existe, só não é legível aqui.
pub fn read_user_registry_text(subkey: &str, name: &str) -> io::Result<Option<String>> {
    let subkey = wide(subkey);
    let name = wide(name);
    let flags = RRF_RT_REG_SZ | RRF_RT_REG_EXPAND_SZ | RRF_NOEXPAND;
    let mut buffer: Vec<u16> = vec![0; 260];
    loop {
        let mut bytes = (buffer.len() * 2) as u32;
        // SAFETY: os textos terminam em zero e `buffer` tem `bytes` bytes graváveis.
        let code = unsafe {
            RegGetValueW(
                HKEY_CURRENT_USER,
                subkey.as_ptr(),
                name.as_ptr(),
                flags,
                std::ptr::null_mut(),
                buffer.as_mut_ptr().cast::<c_void>(),
                &mut bytes,
            )
        };
        match code {
            ERROR_SUCCESS => {
                let chars = (bytes as usize / 2).min(buffer.len());
                let text = &buffer[..chars];
                let end = text.iter().position(|&c| c == 0).unwrap_or(text.len());
                return Ok(Some(String::from_utf16_lossy(&text[..end])));
            }
            ERROR_MORE_DATA => buffer.resize((bytes as usize).div_ceil(2) + 1, 0),
            ERROR_FILE_NOT_FOUND => return Ok(None),
            ERROR_UNSUPPORTED_TYPE => return Ok(Some(String::new())),
            code => return registry_result(code).map(|()| None),
        }
    }
}

/// Grava um valor de texto (REG_SZ) em `HKEY_CURRENT_USER\<subkey>`, criando a chave se preciso.
pub fn write_user_registry_text(subkey: &str, name: &str, value: &str) -> io::Result<()> {
    let subkey = wide(subkey);
    let name = wide(name);
    let data = wide(value);
    let bytes = u32::try_from(data.len() * 2)
        .map_err(|_| io::Error::new(io::ErrorKind::InvalidInput, "valor grande demais"))?;
    // SAFETY: os textos terminam em zero e `data` tem `bytes` bytes legíveis.
    registry_result(unsafe {
        RegSetKeyValueW(
            HKEY_CURRENT_USER,
            subkey.as_ptr(),
            name.as_ptr(),
            REG_SZ,
            data.as_ptr().cast::<c_void>(),
            bytes,
        )
    })
}

/// Apaga um valor de `HKEY_CURRENT_USER\<subkey>`; se ele já não existe, está feito.
pub fn delete_user_registry_value(subkey: &str, name: &str) -> io::Result<()> {
    let subkey = wide(subkey);
    let name = wide(name);
    // SAFETY: os textos terminam em zero.
    match unsafe { RegDeleteKeyValueW(HKEY_CURRENT_USER, subkey.as_ptr(), name.as_ptr()) } {
        ERROR_FILE_NOT_FOUND => Ok(()),
        code => registry_result(code),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn texto_utf16_respeita_o_tamanho() {
        let buffer: Vec<u16> = "Terminal - meu-app".encode_utf16().collect();
        assert_eq!(utf16_prefix(&buffer, 8), "Terminal");
        assert_eq!(utf16_prefix(&buffer, -1), "");
        assert_eq!(utf16_prefix(&buffer, 999), "Terminal - meu-app");
    }

    #[test]
    fn hwnd_invalido_nao_quebra_nada() {
        assert_eq!(window_rect(0), None);
        assert!(!is_visible(0));
        assert_eq!(window_scale(0), 1.0);
        assert_eq!(window_title(0), "");
        assert_eq!(process_name(0), None);
    }

    #[test]
    fn hora_local_e_plausivel() {
        let now = local_time();
        assert!(now.year >= 2024);
        assert!((1..=12).contains(&now.month));
        assert!((1..=31).contains(&now.day));
    }

    #[test]
    fn leitura_de_valor_inexistente_do_registro_volta_none() {
        // Só leitura, numa chave que não existe: nada é gravado no registro.
        assert_eq!(
            read_user_registry_text(r"Software\ClaudePetTesteQueNaoExiste", "nada").unwrap(),
            None
        );
    }

    #[test]
    fn janelas_do_sistema_sao_listadas() {
        assert!(!top_level_windows().is_empty());
    }
}
