use tauri::{App, AppHandle, LogicalSize, Manager, PhysicalPosition};

const LABEL: &str = "avatar";
const MAIN_LABEL: &str = "main";
const EDGE_MARGIN: i32 = 20;
const AVATAR_WIDTH: f64 = 240.0;
const AVATAR_HEIGHT: f64 = 360.0;
const AVATAR_WITH_FEEDBACK_WIDTH: f64 = 340.0;
// Total expanded window height. Smaller values place the character lower.
const AVATAR_WITH_FEEDBACK_HEIGHT: f64 = 440.0;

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
        let work_area = monitor.work_area();
        let monitor_position = &work_area.position;
        let monitor_size = &work_area.size;
        let margin = (EDGE_MARGIN as f64 * monitor.scale_factor()).round() as i32;
        let window_size = window.outer_size().map_err(|error| error.to_string())?;
        let x = monitor_position.x + monitor_size.width.saturating_sub(window_size.width) as i32
            - margin;
        let y = monitor_position.y + monitor_size.height.saturating_sub(window_size.height) as i32
            - margin;
        window
            .set_position(PhysicalPosition::new(
                x.max(monitor_position.x),
                y.max(monitor_position.y),
            ))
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
    // Feedback changes must not reset a user-dragged avatar to the corner.
    let previous_position = avatar.outer_position().map_err(|error| error.to_string())?;
    let previous_size = avatar.outer_size().map_err(|error| error.to_string())?;
    let target = LogicalSize::new(
        if visible {
            AVATAR_WITH_FEEDBACK_WIDTH
        } else {
            AVATAR_WIDTH
        },
        if visible {
            AVATAR_WITH_FEEDBACK_HEIGHT
        } else {
            AVATAR_HEIGHT
        },
    );
    // Native resize is queued: outer_size() can still report the old dimensions.
    // Clamp using the requested size so expansion cannot extend behind the Dock.
    let size = target.to_physical::<u32>(avatar.scale_factor().map_err(|error| error.to_string())?);
    avatar.set_size(target).map_err(|error| error.to_string())?;
    let mut x = previous_position.x + (previous_size.width as i32 - size.width as i32) / 2;
    let mut y = previous_position.y;
    if let Some(monitor) = avatar
        .current_monitor()
        .map_err(|error| error.to_string())?
    {
        let area = monitor.work_area();
        let margin = (EDGE_MARGIN as f64 * monitor.scale_factor()).round() as i32;
        let min_x = area.position.x + margin;
        let min_y = area.position.y + margin;
        let max_x =
            (area.position.x + area.size.width as i32 - size.width as i32 - margin).max(min_x);
        let max_y =
            (area.position.y + area.size.height as i32 - size.height as i32 - margin).max(min_y);
        x = x.clamp(min_x, max_x);
        y = y.clamp(min_y, max_y);
    }
    avatar
        .set_position(PhysicalPosition::new(x, y))
        .map_err(|error| error.to_string())
}

pub fn sync_with_main(app: &AppHandle) {
    let Some(main) = app.get_webview_window(MAIN_LABEL) else {
        return;
    };
    let Some(avatar) = app.get_webview_window(LABEL) else {
        return;
    };
    if main.is_minimized().unwrap_or(false) {
        let _ = avatar.show();
    } else {
        let _ = avatar.hide();
    }
}
