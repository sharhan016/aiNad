use tauri::{Emitter, Runtime};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

fn push_to_talk() -> Shortcut {
    Shortcut::new(Some(Modifiers::CONTROL), Code::Space)
}

pub fn plugin<R: Runtime>() -> tauri::plugin::TauriPlugin<R> {
    let expected = push_to_talk();
    tauri_plugin_global_shortcut::Builder::new()
        .with_handler(move |app, shortcut, event| {
            if shortcut != &expected {
                return;
            }
            let state = match event.state() {
                ShortcutState::Pressed => "pressed",
                ShortcutState::Released => "released",
            };
            let _ = app.emit("ainad-push-to-talk", state);
        })
        .build()
}

pub fn register<R: Runtime>(app: &tauri::App<R>) -> Result<(), String> {
    app.global_shortcut()
        .register(push_to_talk())
        .map_err(|_| "Could not register Control+Space as the push-to-talk shortcut.".to_string())
}
