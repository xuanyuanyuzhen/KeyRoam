use std::{
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Emitter, LogicalSize, Manager, PhysicalPosition, PhysicalSize, WebviewWindow};

struct Geometry {
    size: PhysicalSize<u32>,
    position: PhysicalPosition<i32>,
    maximized: bool,
}
struct BookmarkAnchor {
    right: i32,
    top: i32,
    work_top: i32,
    work_bottom: i32,
    scale: f64,
    extended: bool,
    tab_offset_y: i32,
}
const TAB_WIDTH: f64 = 26.0;
const TAB_HEIGHT: f64 = 92.0;
const PANEL_WIDTH: f64 = 304.0;
const PANEL_MAX_HEIGHT: f64 = 560.0;
const WORK_MARGIN: f64 = 16.0;
pub struct Desktop {
    pub close_to_bookmark: AtomicBool,
    pub collapsed: Arc<AtomicBool>,
    previous: Mutex<Option<Geometry>>,
    anchor: Mutex<Option<BookmarkAnchor>>,
    preferences: PathBuf,
    position_file: PathBuf,
    bookmark_ratio: Mutex<f64>,
    data_root: PathBuf,
}
impl Desktop {
    pub fn new(root: PathBuf) -> Self {
        let preferences = root.join("desktop.preferences");
        let position_file = root.join("bookmark.position");
        let close = std::fs::read_to_string(&preferences)
            .map(|s| s.trim() != "exit")
            .unwrap_or(true);
        let ratio = std::fs::read_to_string(&position_file)
            .ok()
            .and_then(|s| s.trim().parse::<f64>().ok())
            .filter(|v| v.is_finite() && (0.0..=1.0).contains(v))
            .unwrap_or(0.4);
        Self {
            close_to_bookmark: AtomicBool::new(close),
            collapsed: Arc::new(AtomicBool::new(false)),
            previous: Mutex::new(None),
            anchor: Mutex::new(None),
            preferences,
            position_file,
            bookmark_ratio: Mutex::new(ratio),
            data_root: root,
        }
    }
    pub fn data_dir(&self) -> String {
        self.data_root.to_string_lossy().into_owned()
    }
    pub fn set_close(&self, value: bool) -> Result<(), &'static str> {
        let temp = self.preferences.with_extension("tmp");
        std::fs::write(&temp, if value { "bookmark" } else { "exit" }).map_err(|_| "IO_FAILED")?;
        std::fs::rename(temp, &self.preferences).map_err(|_| "IO_FAILED")?;
        self.close_to_bookmark.store(value, Ordering::SeqCst);
        Ok(())
    }
    fn save_ratio(&self, ratio: f64) -> Result<(), &'static str> {
        let clamped = ratio.clamp(0.0, 1.0);
        let temp = self.position_file.with_extension("tmp");
        std::fs::write(&temp, format!("{clamped:.4}")).map_err(|_| "IO_FAILED")?;
        std::fs::rename(temp, &self.position_file).map_err(|_| "IO_FAILED")?;
        *self.bookmark_ratio.lock().unwrap() = clamped;
        Ok(())
    }
}

fn apply_no_activate(hwnd: windows_sys::Win32::Foundation::HWND, enable: bool) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetWindowLongPtrW, SetWindowLongPtrW, SetWindowPos, GWL_EXSTYLE, SWP_FRAMECHANGED,
        SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, WS_EX_NOACTIVATE,
    };
    unsafe {
        let style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        let next = if enable {
            style | WS_EX_NOACTIVATE as isize
        } else {
            style & !(WS_EX_NOACTIVATE as isize)
        };
        if next != style {
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, next);
            SetWindowPos(
                hwnd,
                std::ptr::null_mut(),
                0,
                0,
                0,
                0,
                SWP_FRAMECHANGED | SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE,
            );
        }
    }
}

fn clear_region(hwnd: windows_sys::Win32::Foundation::HWND) {
    use windows_sys::Win32::Graphics::Gdi::SetWindowRgn;
    unsafe {
        SetWindowRgn(hwnd, std::ptr::null_mut(), 1);
    }
}

// Restrict both painting and hit-testing to the panel and tab shapes so transparent gaps
// (including outside this process) pass mouse clicks straight through to underlying apps.
unsafe fn apply_region(
    hwnd: windows_sys::Win32::Foundation::HWND,
    panel_w: i32,
    height: i32,
    tab_offset_y: i32,
    scale: f64,
    extended: bool,
    border_left: i32,
    border_top: i32,
) -> std::io::Result<()> {
    use windows_sys::Win32::Graphics::Gdi::SetWindowRgn;
    use windows_sys::Win32::Graphics::Gdi::{CombineRgn, CreateRoundRectRgn, DeleteObject, RGN_OR};
    let tab_w = (TAB_WIDTH * scale).round() as i32;
    let tab_h = (TAB_HEIGHT * scale).round() as i32;
    if !extended {
        let d = ((20.0 * scale).round() as i32).max(2);
        let rgn = CreateRoundRectRgn(
            border_left,
            border_top,
            border_left + panel_w,
            border_top + height,
            d,
            d,
        );
        if rgn.is_null() {
            return Err(std::io::Error::last_os_error());
        }
        if SetWindowRgn(hwnd, rgn, 1) == 0 {
            DeleteObject(rgn);
            return Err(std::io::Error::last_os_error());
        }
        return Ok(());
    }
    let panel_d = ((24.0 * scale).round() as i32).max(2);
    let tab_d = ((18.0 * scale).round() as i32).max(2);
    let panel_rgn = CreateRoundRectRgn(
        border_left,
        border_top,
        border_left + panel_w,
        border_top + height,
        panel_d,
        panel_d,
    );
    let tab_rgn = CreateRoundRectRgn(
        (border_left + panel_w - 6).max(0),
        border_top + tab_offset_y,
        border_left + panel_w + tab_w,
        border_top + tab_offset_y + tab_h,
        tab_d,
        tab_d,
    );
    if panel_rgn.is_null() || tab_rgn.is_null() {
        if !panel_rgn.is_null() {
            DeleteObject(panel_rgn);
        }
        if !tab_rgn.is_null() {
            DeleteObject(tab_rgn);
        }
        return Err(std::io::Error::last_os_error());
    }
    let union_rgn = CreateRoundRectRgn(0, 0, 0, 0, 1, 1);
    if union_rgn.is_null() {
        DeleteObject(panel_rgn);
        DeleteObject(tab_rgn);
        return Err(std::io::Error::last_os_error());
    }
    let combined = CombineRgn(union_rgn, panel_rgn, tab_rgn, RGN_OR);
    DeleteObject(panel_rgn);
    DeleteObject(tab_rgn);
    if combined == 0 {
        DeleteObject(union_rgn);
        return Err(std::io::Error::last_os_error());
    }
    if SetWindowRgn(hwnd, union_rgn, 1) == 0 {
        DeleteObject(union_rgn);
        return Err(std::io::Error::last_os_error());
    }
    Ok(())
}

fn layout_and_apply(window: &WebviewWindow, extended: bool) -> tauri::Result<f64> {
    use windows_sys::Win32::Foundation::{POINT, RECT};
    use windows_sys::Win32::Graphics::Gdi::ClientToScreen;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetClientRect, GetWindowRect, SetWindowPos, SWP_NOACTIVATE, SWP_NOZORDER,
    };
    let state = window.state::<Desktop>();
    let hwnd = window.hwnd()?.0;
    let (client_x, client_y, client_w, client_h, tab_offset_y, scale, panel_w) = {
        let mut guard = state.anchor.lock().unwrap();
        let Some(anchor) = guard.as_mut() else {
            return Ok(0.0);
        };
        let scale = anchor.scale;
        let tab_w = (TAB_WIDTH * scale).round() as i32;
        let tab_h = (TAB_HEIGHT * scale).round() as i32;
        anchor.extended = extended;
        if !extended {
            anchor.tab_offset_y = 0;
            anchor.top = anchor.top.clamp(
                anchor.work_top,
                (anchor.work_bottom - tab_h).max(anchor.work_top),
            );
            (
                anchor.right - tab_w,
                anchor.top,
                tab_w,
                tab_h,
                0,
                scale,
                tab_w,
            )
        } else {
            let panel_w = (PANEL_WIDTH * scale).round() as i32;
            let margin = (WORK_MARGIN * scale).round() as i32;
            let full_h = (PANEL_MAX_HEIGHT * scale).round() as i32;
            let max_h = (anchor.work_bottom - anchor.work_top - 2 * margin).max(tab_h);
            let height = full_h.min(max_h);
            let width = panel_w + tab_w;
            let min_top = anchor.work_top
                + margin.min((anchor.work_bottom - anchor.work_top - height).max(0) / 2);
            let max_top = (anchor.work_bottom - height - margin).max(min_top);
            let tab_center = anchor.top + tab_h / 2;
            let top = (tab_center - height / 2).clamp(min_top, max_top);
            anchor.tab_offset_y = anchor.top - top;
            (
                anchor.right - width,
                top,
                width,
                height,
                anchor.tab_offset_y,
                scale,
                panel_w,
            )
        }
    };
    unsafe {
        // SetWindowPos sets outer bounds; measure non-client borders so WebView2's client area
        // receives the exact target size and right-edge position.
        let mut wr: RECT = std::mem::zeroed();
        let mut cr: RECT = std::mem::zeroed();
        GetWindowRect(hwnd, &mut wr);
        GetClientRect(hwnd, &mut cr);
        let mut origin = POINT { x: 0, y: 0 };
        ClientToScreen(hwnd, &mut origin);
        let border_left = origin.x - wr.left;
        let border_top = origin.y - wr.top;
        let nonclient_w = (wr.right - wr.left) - (cr.right - cr.left);
        let nonclient_h = (wr.bottom - wr.top) - (cr.bottom - cr.top);
        if SetWindowPos(
            hwnd,
            std::ptr::null_mut(),
            client_x - border_left,
            client_y - border_top,
            client_w + nonclient_w,
            client_h + nonclient_h,
            SWP_NOACTIVATE | SWP_NOZORDER,
        ) == 0
        {
            return Err(std::io::Error::last_os_error().into());
        }
        apply_region(
            hwnd,
            panel_w,
            client_h,
            tab_offset_y,
            scale,
            extended,
            border_left,
            border_top,
        )?;
        apply_region(
            hwnd,
            panel_w,
            client_h,
            tab_offset_y,
            scale,
            extended,
            border_left,
            border_top,
        )?;
    }
    pin(window)?;
    Ok(tab_offset_y as f64 / scale)
}

pub fn collapse(window: &WebviewWindow) -> tauri::Result<()> {
    let state = window.state::<Desktop>();
    if state.collapsed.load(Ordering::SeqCst) {
        // A second request also restores a hidden/minimized or externally lowered bookmark.
        window.unminimize()?;
        window.show()?;
        apply_no_activate(window.hwnd()?.0, true);
        return pin(window);
    }
    let monitor = window
        .current_monitor()?
        .or(window.primary_monitor()?)
        .ok_or_else(|| std::io::Error::other("No monitor"))?;
    // Never save the iconic window's tiny client area as the restore geometry.
    window.unminimize()?;
    let geometry = Geometry {
        size: window.inner_size()?,
        position: window.outer_position()?,
        maximized: window.is_maximized()?,
    };
    *state.previous.lock().unwrap() = Some(geometry);
    let area = monitor.work_area();
    // Query HWND DPI directly via Win32; Tao's cached scale factor can be 1.0 on custom-scale setups.
    let dpi = unsafe { windows_sys::Win32::UI::HiDpi::GetDpiForSystem() };
    let scale = if dpi > 0 {
        dpi as f64 / 96.0
    } else {
        window.scale_factor()?
    }
    .max(0.5);
    let height = (TAB_HEIGHT * scale).round() as i32;
    let work_top = area.position.y;
    let work_bottom = area.position.y + area.size.height as i32;
    let usable = (work_bottom - work_top - height).max(0) as f64;
    let ratio = *state.bookmark_ratio.lock().unwrap();
    *state.anchor.lock().unwrap() = Some(BookmarkAnchor {
        right: area.position.x + area.size.width as i32,
        top: work_top + (usable * ratio).round() as i32,
        work_top,
        work_bottom,
        scale,
        extended: false,
        tab_offset_y: 0,
    });
    state.collapsed.store(true, Ordering::SeqCst);
    window.emit("desktop-mode", "bookmark")?;
    window.hide()?;
    window.unminimize()?;
    window.unmaximize()?;
    window.set_min_size(None::<LogicalSize<f64>>)?;
    window.set_resizable(false)?;
    window.set_decorations(false)?;
    window.set_shadow(false)?;
    window.set_background_color(Some(tauri::window::Color(0, 0, 0, 0)))?;
    apply_no_activate(window.hwnd()?.0, true);
    peek(window, false, scale)?;
    window.set_skip_taskbar(true)?;
    window.set_always_on_top(true)?;
    window.show()?;
    pin(window)?;
    crate::set_memory_mode(window, true);
    Ok(())
}

pub fn peek(window: &WebviewWindow, extended: bool, scale: f64) -> tauri::Result<f64> {
    let state = window.state::<Desktop>();
    if !state.collapsed.load(Ordering::SeqCst) {
        return Ok(0.0);
    }
    if scale.is_finite() && (0.5..=4.0).contains(&scale) {
        if let Some(anchor) = state.anchor.lock().unwrap().as_mut() {
            anchor.scale = scale;
        }
    }
    layout_and_apply(window, extended)
}

pub fn drag_bookmark(window: &WebviewWindow, delta_y: f64, scale: f64) -> tauri::Result<f64> {
    let state = window.state::<Desktop>();
    if !state.collapsed.load(Ordering::SeqCst) || !delta_y.is_finite() {
        return Ok(0.0);
    }
    if let Some(anchor) = state.anchor.lock().unwrap().as_mut() {
        if scale.is_finite() && (0.5..=4.0).contains(&scale) {
            anchor.scale = scale;
        }
        let tab_h = (TAB_HEIGHT * anchor.scale).round() as i32;
        let max_top = (anchor.work_bottom - tab_h).max(anchor.work_top);
        let shift = (delta_y * anchor.scale).round() as i32;
        anchor.top = (anchor.top + shift).clamp(anchor.work_top, max_top);
    }
    let extended = state
        .anchor
        .lock()
        .unwrap()
        .as_ref()
        .map(|a| a.extended)
        .unwrap_or(false);
    layout_and_apply(window, extended)
}

pub fn save_bookmark_position(window: &WebviewWindow) -> Result<(), &'static str> {
    let state = window.state::<Desktop>();
    let ratio = state.anchor.lock().unwrap().as_ref().map(|anchor| {
        let height = (TAB_HEIGHT * anchor.scale).round() as i32;
        let usable = (anchor.work_bottom - anchor.work_top - height).max(1) as f64;
        ((anchor.top - anchor.work_top) as f64 / usable).clamp(0.0, 1.0)
    });
    if let Some(ratio) = ratio {
        state.save_ratio(ratio)?;
    }
    Ok(())
}

pub fn pin(window: &WebviewWindow) -> tauri::Result<()> {
    // The shell or another app can change native z-order while Tao still caches ALWAYS_ON_TOP.
    // Repeating set_always_on_top(true) alone then does nothing. Reassert native z-order without
    // activating the window; no timer, focus stealing, or second WebView is needed.
    pin_handle(window.hwnd()?.0).map_err(Into::into)
}

fn pin_handle(handle: windows_sys::Win32::Foundation::HWND) -> std::io::Result<()> {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetWindowLongPtrW, SetWindowPos, GWL_EXSTYLE, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE,
        SWP_NOSIZE, WS_EX_TOPMOST,
    };
    unsafe {
        if GetWindowLongPtrW(handle, GWL_EXSTYLE) & WS_EX_TOPMOST as isize == 0
            && SetWindowPos(
                handle,
                HWND_TOPMOST,
                0,
                0,
                0,
                0,
                SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE,
            ) == 0
        {
            return Err(std::io::Error::last_os_error());
        }
    }
    Ok(())
}

pub fn watch_bookmark(window: &WebviewWindow) -> tauri::Result<()> {
    use windows_sys::Win32::UI::Shell::SetWindowSubclass;
    let handle = window.hwnd()?.0;
    let collapsed = Arc::into_raw(window.state::<Desktop>().collapsed.clone());
    // Installed on the UI thread. The subclass owns one Arc until WM_NCDESTROY.
    if unsafe { SetWindowSubclass(handle, Some(bookmark_proc), 0x4b52, collapsed as usize) } == 0 {
        unsafe {
            drop(Arc::from_raw(collapsed));
        }
        return Err(std::io::Error::last_os_error().into());
    }
    Ok(())
}

unsafe extern "system" fn bookmark_proc(
    handle: windows_sys::Win32::Foundation::HWND,
    message: u32,
    wparam: usize,
    lparam: isize,
    id: usize,
    data: usize,
) -> isize {
    use windows_sys::Win32::UI::{
        Shell::{DefSubclassProc, RemoveWindowSubclass},
        WindowsAndMessaging::{IsIconic, IsWindowVisible, WM_NCDESTROY, WM_WINDOWPOSCHANGED},
    };
    if message == WM_NCDESTROY {
        RemoveWindowSubclass(handle, Some(bookmark_proc), id);
        drop(Arc::from_raw(data as *const AtomicBool));
        return DefSubclassProc(handle, message, wparam, lparam);
    }
    let result = DefSubclassProc(handle, message, wparam, lparam);
    if message == WM_WINDOWPOSCHANGED
        && (*(data as *const AtomicBool)).load(Ordering::SeqCst)
        && IsWindowVisible(handle) != 0
        && IsIconic(handle) == 0
    {
        // WM_WINDOWPOSCHANGED also arrives for z-order-only changes that Tauri does not expose.
        // pin_handle is a no-op once TOPMOST is set, including the nested message it generates.
        let _ = pin_handle(handle);
    }
    result
}
pub fn expand(window: &WebviewWindow) -> tauri::Result<()> {
    let state = window.state::<Desktop>();
    if !state.collapsed.swap(false, Ordering::SeqCst) {
        window.unminimize()?;
        window.show()?;
        return window.set_focus();
    }
    window.hide()?;
    apply_no_activate(window.hwnd()?.0, false);
    clear_region(window.hwnd()?.0);
    window.set_always_on_top(false)?;
    window.set_decorations(true)?;
    window.set_shadow(true)?;
    window.set_resizable(true)?;
    window.set_min_size(Some(LogicalSize::new(380.0, 540.0)))?;
    window.set_background_color(Some(tauri::window::Color(18, 25, 31, 255)))?;
    if let Some(geometry) = state.previous.lock().unwrap().take() {
        window.set_size(geometry.size)?;
        window.set_position(geometry.position)?;
        if geometry.maximized {
            window.maximize()?;
        }
    } else {
        window.set_size(LogicalSize::new(1000.0, 760.0))?;
        window.center()?;
    }
    window.set_skip_taskbar(false)?;
    window.unminimize()?;
    window.emit("desktop-mode", "expanded")?;
    window.show()?;
    window.set_focus()?;
    Ok(())
}
pub fn tray(app: &tauri::App) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "打开 KeyRoam", true, None::<&str>)?;
    let bookmark = MenuItem::with_id(app, "bookmark", "收起为书签", true, None::<&str>)?;
    let lock = MenuItem::with_id(app, "lock", "锁定密码库", true, None::<&str>)?;
    let exit = MenuItem::with_id(app, "exit", "退出 KeyRoam", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &bookmark, &lock, &exit])?;
    TrayIconBuilder::with_id("keyroam")
        .icon(app.default_window_icon().unwrap().clone())
        .tooltip("KeyRoam · 右键退出")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| {
            if event.id.as_ref() == "exit" {
                crate::kdf::cancel();
                app.exit(0);
                return;
            }
            if let Some(window) = app.get_webview_window("main") {
                match event.id.as_ref() {
                    "open" => {
                        let _ = expand(&window);
                    }
                    "bookmark" => {
                        let _ = collapse(&window);
                    }
                    "lock" => {
                        let _ = window.emit("desktop-lock", ());
                    }
                    _ => {}
                }
            }
        })
        .on_tray_icon_event(|tray, event| {
            if matches!(
                event,
                TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                }
            ) {
                if let Some(window) = tray.app_handle().get_webview_window("main") {
                    let _ = expand(&window);
                }
            }
        })
        .build(app)?;
    Ok(())
}
