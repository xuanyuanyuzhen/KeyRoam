use std::{
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Emitter, LogicalSize, Manager, PhysicalPosition, PhysicalSize, WebviewWindow};

struct Geometry {
    size: PhysicalSize<u32>,
    position: PhysicalPosition<i32>,
}
pub struct Desktop {
    pub close_to_bookmark: AtomicBool,
    pub collapsed: AtomicBool,
    previous: Mutex<Option<Geometry>>,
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
            collapsed: AtomicBool::new(false),
            previous: Mutex::new(None),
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
        return Ok(());
    }
    let monitor = window
        .current_monitor()?
        .or(window.primary_monitor()?)
        .ok_or_else(|| std::io::Error::other("No monitor"))?;
    let geometry = Geometry {
        size: window.inner_size()?,
        position: window.outer_position()?,
    };
    *state.previous.lock().unwrap() = Some(geometry);
    state.collapsed.store(true, Ordering::SeqCst);
    window.emit("desktop-mode", "bookmark")?;
    window.hide()?;
    window.set_min_size(None::<LogicalSize<f64>>)?;
    window.set_resizable(false)?;
    window.set_decorations(false)?;
    window.set_shadow(false)?;
    window.set_background_color(Some(tauri::window::Color(0, 0, 0, 0)))?;
    window.set_size(LogicalSize::new(38.0, 108.0))?;
    let scale = monitor.scale_factor();
    window.set_position(PhysicalPosition::new(
        monitor.position().x + monitor.size().width as i32 - (40.0 * scale) as i32,
        monitor.position().y + (monitor.size().height as f64 * 0.4) as i32,
    ))?;
    window.set_skip_taskbar(true)?;
    window.set_always_on_top(true)?;
    window.show()?;
    crate::set_memory_mode(window, true);
    Ok(())
}
pub fn expand(window: &WebviewWindow) -> tauri::Result<()> {
    let state = window.state::<Desktop>();
    state.collapsed.store(false, Ordering::SeqCst);
    window.hide()?;
    window.set_decorations(true)?;
    window.set_shadow(true)?;
    window.set_resizable(true)?;
    window.set_min_size(Some(LogicalSize::new(380.0, 540.0)))?;
    window.set_background_color(Some(tauri::window::Color(18, 25, 31, 255)))?;
    if let Some(geometry) = state.previous.lock().unwrap().take() {
        window.set_size(geometry.size)?;
        window.set_position(geometry.position)?;
    } else {
        window.set_size(LogicalSize::new(1000.0, 760.0))?;
        window.center()?;
    }
    window.set_skip_taskbar(false)?;
    window.set_always_on_top(true)?;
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
