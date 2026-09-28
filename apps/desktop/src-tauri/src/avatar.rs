use tauri::{App, AppHandle, LogicalSize, Manager, PhysicalPosition};

const LABEL: &str = "avatar";
const MAIN_LABEL: &str = "main";
const EDGE_MARGIN: i32 = 20;
const AVATAR_WIDTH: f64 = 240.0;
const AVATAR_HEIGHT: f64 = 360.0;
const AVATAR_WITH_FEEDBACK_HEIGHT: f64 = 480.0;

fn position(app: &AppHandle) -> Result<(), String> {
    let window = app
        .get_webview_window(LABEL)
        .ok_or_else(|| "Avatar window unavailable".to_string())?;
    let monitor = app
        .get_webview_window(MAIN_LABEL)
        .and_then(|main| main.current_monitor().ok().flatten())
        .or_else(|| window.current_monitor().ok().flatten())
        .or_else(|| app.primary_monitor().ok().flatten());
    if let Some(monitor) = monitor {
        let monitor_position = monitor.position();
        let monitor_size = monitor.size();
        let window_size = window.outer_size().map_err(|error| error.to_string())?;
        let x = monitor_position.x + monitor_size.width.saturating_sub(window_size.width) as i32
            - EDGE_MARGIN;
        let y = monitor_position.y + monitor_size.height.saturating_sub(window_size.height) as i32
            - EDGE_MARGIN;
        window
            .set_position(PhysicalPosition::new(x, y))
            .map_err(|error| error.to_string())?;
    }
    Ok(())
}

pub fn configure(app: &App) -> Result<(), String> {
    let window = app
        .get_webview_window(LABEL)
        .ok_or_else(|| "Avatar window unavailable".to_string())?;
    window.hide().map_err(|error| error.to_string())?;
    position(app.handle())
}

pub fn watch_main(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut was_minimized = false;
        loop {
            tokio::time::sleep(std::time::Duration::from_millis(200)).await;
            let Some(main) = app.get_webview_window(MAIN_LABEL) else {
                break;
            };
            let minimized = main.is_minimized().unwrap_or(false);
            if minimized != was_minimized {
                sync_with_main(&app);
                was_minimized = minimized;
            }
        }
    });
}

#[tauri::command]
pub fn enter_companion_mode(app: AppHandle) -> Result<(), String> {
    let main = app
        .get_webview_window(MAIN_LABEL)
        .ok_or_else(|| "Main window unavailable".to_string())?;
    let avatar = app
        .get_webview_window(LABEL)
        .ok_or_else(|| "Avatar window unavailable".to_string())?;
    position(&app)?;
    main.minimize().map_err(|error| error.to_string())?;
    avatar.show().map_err(|error| error.to_string())
}

#[tauri::command]
pub fn restore_full_mode(app: AppHandle) -> Result<(), String> {
    let main = app
        .get_webview_window(MAIN_LABEL)
        .ok_or_else(|| "Main window unavailable".to_string())?;
    let avatar = app
        .get_webview_window(LABEL)
        .ok_or_else(|| "Avatar window unavailable".to_string())?;
    avatar.hide().map_err(|error| error.to_string())?;
    main.unminimize().map_err(|error| error.to_string())?;
    main.show().map_err(|error| error.to_string())?;
    main.set_focus().map_err(|error| error.to_string())
}

#[tauri::command]
pub fn start_avatar_drag(app: AppHandle) -> Result<(), String> {
    app.get_webview_window(LABEL)
        .ok_or_else(|| "Avatar window unavailable".to_string())?
        .start_dragging()
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn set_avatar_feedback_visible(app: AppHandle, visible: bool) -> Result<(), String> {
    let avatar = app
        .get_webview_window(LABEL)
        .ok_or_else(|| "Avatar window unavailable".to_string())?;
    avatar
        .set_size(LogicalSize::new(
            AVATAR_WIDTH,
            if visible {
                AVATAR_WITH_FEEDBACK_HEIGHT
            } else {
                AVATAR_HEIGHT
            },
        ))
        .map_err(|error| error.to_string())?;
    position(&app)
}

pub fn sync_with_main(app: &AppHandle) {
    let Some(main) = app.get_webview_window(MAIN_LABEL) else {
        return;
    };
    let Some(avatar) = app.get_webview_window(LABEL) else {
        return;
    };
    if main.is_minimized().unwrap_or(false) {
        let _ = position(app);
        let _ = avatar.show();
    } else {
        let _ = avatar.hide();
    }
}
