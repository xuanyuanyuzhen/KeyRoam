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
    scale: f64,
}
pub struct Desktop {
    pub close_to_bookmark: AtomicBool,
    pub collapsed: Arc<AtomicBool>,
    previous: Mutex<Option<Geometry>>,
    anchor: Mutex<Option<BookmarkAnchor>>,
    preferences: PathBuf,
}
impl Desktop {
    pub fn new(root: PathBuf) -> Self {
        let preferences = root.join("desktop.preferences");
        let close = std::fs::read_to_string(&preferences)
            .map(|s| s.trim() != "exit")
            .unwrap_or(true);
        Self {
            close_to_bookmark: AtomicBool::new(close),
            collapsed: Arc::new(AtomicBool::new(false)),
            previous: Mutex::new(None),
            anchor: Mutex::new(None),
            preferences,
        }
    }
    pub fn set_close(&self, value: bool) -> Result<(), &'static str> {
        let temp = self.preferences.with_extension("tmp");
        std::fs::write(&temp, if value { "bookmark" } else { "exit" }).map_err(|_| "IO_FAILED")?;
        std::fs::rename(temp, &self.preferences).map_err(|_| "IO_FAILED")?;
        self.close_to_bookmark.store(value, Ordering::SeqCst);
        Ok(())
    }
}

pub fn collapse(window: &WebviewWindow) -> tauri::Result<()> {
    let state = window.state::<Desktop>();
    if state.collapsed.load(Ordering::SeqCst) {
        // A second request also restores a hidden/minimized or externally lowered bookmark.
        window.unminimize()?;
        window.show()?;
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
    let scale = monitor.scale_factor();
    *state.anchor.lock().unwrap() = Some(BookmarkAnchor {
        right: area.position.x + area.size.width as i32,
        top: area.position.y + ((area.size.height as f64 - 72.0 * scale) * 0.4).max(0.0) as i32,
        scale,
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
    peek(window, false)?;
    window.set_skip_taskbar(true)?;
    window.set_always_on_top(true)?;
    window.show()?;
    pin(window)?;
    crate::set_memory_mode(window, true);
    Ok(())
}

pub fn peek(window: &WebviewWindow, extended: bool) -> tauri::Result<bool> {
    let state = window.state::<Desktop>();
    if !state.collapsed.load(Ordering::SeqCst) {
        return Ok(false);
    }
    if let Some(anchor) = state.anchor.lock().unwrap().as_ref() {
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            SetWindowPos, SWP_NOACTIVATE, SWP_NOZORDER,
        };
        let width = ((if extended { 64.0 } else { 36.0 }) * anchor.scale).round() as i32;
        let height = (72.0 * anchor.scale).round() as i32;
        // Move the left edge and resize together so a stationary pointer stays on the ribbon.
        if unsafe {
            SetWindowPos(
                window.hwnd()?.0,
                std::ptr::null_mut(),
                anchor.right - width,
                anchor.top,
                width,
                height,
                SWP_NOACTIVATE | SWP_NOZORDER,
            )
        } == 0
        {
            return Err(std::io::Error::last_os_error().into());
        }
    }
    pin(window)?;
    Ok(extended)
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
