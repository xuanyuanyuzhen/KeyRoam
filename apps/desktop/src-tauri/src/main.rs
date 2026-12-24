#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::sync::atomic::{AtomicBool, AtomicU8, Ordering};
use tauri::Manager;
use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW,
    COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
};
use windows_core::Interface;
mod autostart;
mod desktop;
mod kdf;
mod store;

#[tauri::command]
fn desktop_settings(
    window: tauri::WebviewWindow,
    close_to_bookmark: Option<bool>,
    autostart: Option<bool>,
) -> store::StoreResult<(bool, bool, String)> {
    trusted(&window)?;
    let state = window.state::<desktop::Desktop>();
    if let Some(value) = autostart {
        autostart::set(value)?;
    }
    if let Some(value) = close_to_bookmark {
        state.set_close(value)?;
    }
    Ok((
        state.close_to_bookmark.load(Ordering::SeqCst),
        autostart::enabled()?,
        state.data_dir(),
    ))
}
#[tauri::command]
fn desktop_expand(window: tauri::WebviewWindow) -> store::StoreResult<()> {
    trusted(&window)?;
    desktop::expand(&window).map_err(|_| "IO_FAILED")
}
#[tauri::command]
fn desktop_peek(
    window: tauri::WebviewWindow,
    extended: bool,
    scale: f64,
) -> store::StoreResult<f64> {
    trusted(&window)?;
    desktop::peek(&window, extended, scale).map_err(|_| "IO_FAILED")
}
#[tauri::command]
fn desktop_drag_bookmark(
    window: tauri::WebviewWindow,
    delta_y: f64,
    scale: f64,
) -> store::StoreResult<f64> {
    trusted(&window)?;
    desktop::drag_bookmark(&window, delta_y, scale).map_err(|_| "IO_FAILED")
}
#[tauri::command]
fn desktop_save_bookmark_position(window: tauri::WebviewWindow) -> store::StoreResult<()> {
    trusted(&window)?;
    desktop::save_bookmark_position(&window)
}
#[tauri::command]
fn desktop_focus_search(window: tauri::WebviewWindow) -> store::StoreResult<()> {
    trusted(&window)?;
    window.set_focus().map_err(|_| "IO_FAILED")
}
#[tauri::command]
fn desktop_ready(window: tauri::WebviewWindow) -> store::StoreResult<bool> {
    trusted(&window)?;
    if std::env::args().any(|arg| arg == "--bookmark") {
        desktop::collapse(&window).map_err(|_| "IO_FAILED")?;
    }
    Ok(window
        .state::<desktop::Desktop>()
        .collapsed
        .load(Ordering::SeqCst))
}

#[tauri::command]
async fn derive_key(
    window: tauri::WebviewWindow,
    request: tauri::ipc::Request<'_>,
) -> store::StoreResult<tauri::ipc::Response> {
    trusted(&window)?;
    let bytes = match request.body() {
        tauri::ipc::InvokeBody::Raw(bytes) if bytes.len() <= 1040 => {
            zeroize::Zeroizing::new(bytes.clone())
        }
        _ => return Err("INVALID_FORMAT"),
    };
    let job = kdf::begin()?;
    let key = tauri::async_runtime::spawn_blocking(move || job.derive(bytes))
        .await
        .map_err(|_| "IO_FAILED")??;
    Ok(tauri::ipc::Response::new(key))
}
#[tauri::command]
fn cancel_derivation(window: tauri::WebviewWindow) -> store::StoreResult<()> {
    trusted(&window)?;
    kdf::cancel();
    Ok(())
}

struct Storage {
    store: store::Store,
    _instance: std::fs::File,
}

fn trusted_url(url: &tauri::Url) -> bool {
    let local =
        url.scheme() == "http" && url.host_str() == Some("tauri.localhost") && url.port().is_none();
    let development = cfg!(debug_assertions)
        && url.scheme() == "http"
        && url.host_str() == Some("127.0.0.1")
        && url.port() == Some(1420);
    (local || development)
        && matches!(url.path(), "/" | "/index.html")
        && url.query().is_none()
        && url.fragment().is_none()
}

fn trusted(window: &tauri::WebviewWindow) -> store::StoreResult<()> {
    if window.label() == "main" && trusted_url(&window.url().map_err(|_| "PERMISSION_DENIED")?) {
        Ok(())
    } else {
        Err("PERMISSION_DENIED")
    }
}

#[tauri::command]
fn store_read(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, Storage>,
    backup: bool,
) -> store::StoreResult<tauri::ipc::Response> {
    trusted(&window)?;
    Ok(tauri::ipc::Response::new(
        state.store.read(backup)?.unwrap_or_default(),
    ))
}

#[tauri::command]
fn store_commit(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, Storage>,
    request: tauri::ipc::Request<'_>,
) -> store::StoreResult<String> {
    trusted(&window)?;
    let expected = request
        .headers()
        .get("x-keyroam-revision")
        .and_then(|v| v.to_str().ok())
        .ok_or("INVALID_FORMAT")?;
    if expected != "none"
        && (expected.len() != 64
            || !expected
                .bytes()
                .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase()))
    {
        return Err("INVALID_FORMAT");
    }
    match request.body() {
        tauri::ipc::InvokeBody::Raw(bytes) => state.store.commit(
            if expected == "none" {
                None
            } else {
                Some(expected)
            },
            bytes,
        ),
        _ => Err("INVALID_FORMAT"),
    }
}

static MEMORY_MODE: AtomicU8 = AtomicU8::new(0);
static VAULT_ACTIVE: AtomicBool = AtomicBool::new(false);

#[tauri::command]
fn vault_activity(window: tauri::WebviewWindow, active: bool) -> store::StoreResult<()> {
    trusted(&window)?;
    VAULT_ACTIVE.store(active, Ordering::Relaxed);
    set_memory_mode(
        &window,
        !active
            || window
                .state::<desktop::Desktop>()
                .collapsed
                .load(Ordering::SeqCst)
            || window.is_minimized().unwrap_or(false),
    );
    Ok(())
}

fn set_memory_mode(window: &tauri::WebviewWindow, minimized: bool) {
    let _ = window.with_webview(move |webview| {
        // Optional performance hint. Unsupported runtimes retain their normal behavior.
        let result = unsafe {
            webview.controller().CoreWebView2().and_then(|view| {
                let control: ICoreWebView2_19 = view.cast()?;
                control.SetMemoryUsageTargetLevel(if minimized {
                    COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW
                } else {
                    COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL
                })
            })
        };
        MEMORY_MODE.store(
            if result.is_ok() {
                if minimized {
                    2
                } else {
                    1
                }
            } else {
                0
            },
            Ordering::Relaxed,
        );
    });
}

#[tauri::command]
fn memory_mode() -> &'static str {
    match MEMORY_MODE.load(Ordering::Relaxed) {
        1 => "normal",
        2 => "low",
        _ => "unavailable",
    }
}

#[tauri::command]
fn store_recovery_token(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, Storage>,
) -> store::StoreResult<String> {
    trusted(&window)?;
    state.store.recovery_token()
}
#[tauri::command]
fn store_recover(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, Storage>,
    current_token: String,
    backup_revision: String,
) -> store::StoreResult<String> {
    trusted(&window)?;
    state.store.recover(&current_token, &backup_revision)
}

#[tauri::command]
fn runtime_version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

fn resolve_data_root(
    exe_dir: &std::path::Path,
    override_dir: Option<std::ffi::OsString>,
    local_app_data: Option<std::ffi::OsString>,
) -> std::path::PathBuf {
    if let Some(custom) = override_dir.filter(|value| !value.is_empty()) {
        return std::path::PathBuf::from(custom);
    }
    let portable = exe_dir.join("keyroam-data");
    if exe_dir.join("portable.flag").exists() || portable.exists() {
        return portable;
    }
    if let Some(base) = local_app_data.filter(|value| !value.is_empty()) {
        return std::path::PathBuf::from(base).join("KeyRoam");
    }
    portable
}

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            let executable = std::env::current_exe()?;
            let exe_dir = executable.parent().ok_or("Missing application directory")?;
            let root = resolve_data_root(
                exe_dir,
                std::env::var_os("KEYROAM_DATA_DIR"),
                std::env::var_os("LOCALAPPDATA"),
            );
            let store = store::Store::new(root.join("vault")).map_err(std::io::Error::other)?;
            let instance = store.instance_lock().map_err(std::io::Error::other)?;
            app.manage(Storage {
                store,
                _instance: instance,
            });
            app.manage(desktop::Desktop::new(root.clone()));
            let window =
                tauri::WebviewWindowBuilder::from_config(app, &app.config().app.windows[0])?
                    .data_directory(root.join("webview2"))
                    .on_navigation(trusted_url)
                    .build()?;
            desktop::watch_bookmark(&window)?;
            desktop::tray(app)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if window
                    .state::<desktop::Desktop>()
                    .close_to_bookmark
                    .load(Ordering::SeqCst)
                {
                    api.prevent_close();
                    if let Some(webview) = window.get_webview_window(window.label()) {
                        if desktop::collapse(&webview).is_err() {
                            let _ = desktop::expand(&webview);
                        }
                    }
                }
            }
            if matches!(
                event,
                tauri::WindowEvent::Resized(_) | tauri::WindowEvent::Focused(true)
            ) {
                if let Some(webview) = window.get_webview_window(window.label()) {
                    set_memory_mode(
                        &webview,
                        webview
                            .state::<desktop::Desktop>()
                            .collapsed
                            .load(Ordering::SeqCst)
                            || !VAULT_ACTIVE.load(Ordering::Relaxed)
                            || window.is_minimized().unwrap_or(false),
                    );
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            runtime_version,
            memory_mode,
            store_read,
            store_commit,
            store_recovery_token,
            store_recover,
            vault_activity,
            derive_key,
            cancel_derivation,
            desktop_settings,
            desktop_expand,
            desktop_peek,
            desktop_drag_bookmark,
            desktop_save_bookmark_position,
            desktop_focus_search,
            desktop_ready
        ])
        .run(tauri::generate_context!())
        .expect("KeyRoam runtime failed");
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::ffi::OsString;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_dir(label: &str) -> std::path::PathBuf {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let path = std::env::temp_dir().join(format!(
            "keyroam-root-{label}-{}-{unique}",
            std::process::id()
        ));
        std::fs::create_dir_all(&path).unwrap();
        path
    }

    #[test]
    fn resolves_stable_user_dir_by_default_and_preserves_portable_mode() {
        let exe_dir = temp_dir("default");
        let local = temp_dir("local");
        assert_eq!(
            resolve_data_root(&exe_dir, None, Some(OsString::from(&local))),
            local.join("KeyRoam")
        );
        let custom = temp_dir("custom");
        assert_eq!(
            resolve_data_root(
                &exe_dir,
                Some(OsString::from(&custom)),
                Some(OsString::from(&local))
            ),
            custom
        );
        std::fs::write(exe_dir.join("portable.flag"), b"").unwrap();
        assert_eq!(
            resolve_data_root(&exe_dir, None, Some(OsString::from(&local))),
            exe_dir.join("keyroam-data")
        );
        let legacy_dir = temp_dir("legacy");
        std::fs::create_dir_all(legacy_dir.join("keyroam-data")).unwrap();
        assert_eq!(
            resolve_data_root(&legacy_dir, None, Some(OsString::from(&local))),
            legacy_dir.join("keyroam-data")
        );
        let _ = std::fs::remove_dir_all(exe_dir);
        let _ = std::fs::remove_dir_all(local);
        let _ = std::fs::remove_dir_all(custom);
        let _ = std::fs::remove_dir_all(legacy_dir);
    }
}
