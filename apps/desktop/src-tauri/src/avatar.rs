use tauri::{App, AppHandle, Manager, PhysicalPosition};

const LABEL: &str = "avatar";
const EDGE_MARGIN: i32 = 20;

pub fn configure(app: &App) -> Result<(), String> {
    let window = app
        .get_webview_window(LABEL)
        .ok_or_else(|| "Avatar window unavailable".to_string())?;
    window
        .set_ignore_cursor_events(true)
        .map_err(|error| error.to_string())?;
    let monitor = window
        .current_monitor()
        .map_err(|error| error.to_string())?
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

#[tauri::command]
pub fn set_avatar_visible(app: AppHandle, visible: bool) -> Result<(), String> {
    let window = app
        .get_webview_window(LABEL)
        .ok_or_else(|| "Avatar window unavailable".to_string())?;
    if visible {
        window.show()
    } else {
        window.hide()
    }
    .map_err(|error| error.to_string())
}
