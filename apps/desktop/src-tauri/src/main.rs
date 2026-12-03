#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod audio;
mod avatar;
mod backend;
#[cfg(any(target_os = "macos", windows, target_os = "linux"))]
mod hotkey;
use serde_json::{json, Value};
use std::{
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
};
use tauri::{Emitter, Manager, State};
struct Host {
    backend: Arc<backend::Backend>,
    recording: Mutex<Option<audio::Recording>>,
    recording_starting: AtomicBool,
    audio_dir: tempfile::TempDir,
}

#[derive(Debug)]
struct RecordingStartGuard<'a>(&'a AtomicBool);

impl Drop for RecordingStartGuard<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

fn claim_recording_start(starting: &AtomicBool) -> Result<RecordingStartGuard<'_>, String> {
    starting
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .map(|_| RecordingStartGuard(starting))
        .map_err(|_| "Already recording".to_string())
}
#[tauri::command]
async fn initialize(host: State<'_, Host>) -> Result<Value, String> {
    host.backend.call("initialize", json!({})).await
}
#[tauri::command]
async fn snapshot(host: State<'_, Host>) -> Result<Value, String> {
    host.backend.call("snapshot", json!({})).await
}
#[tauri::command]
async fn start_recording(
    app: tauri::AppHandle,
    host: State<'_, Host>,
    language: String,
) -> Result<(), String> {
    if !["auto", "en", "ml"].contains(&language.as_str()) {
        return Err("Invalid language".into());
    }
    // Starting the backend session and native input stream spans an await. Claim startup
    // before checking the recording slot so duplicate shortcut/listener events stay idempotent.
    let _starting = claim_recording_start(&host.recording_starting)?;
    if host
        .recording
        .lock()
        .map_err(|_| "Recording unavailable")?
        .is_some()
    {
        return Err("Already recording".into());
    }
    host.backend
        .call("begin", json!({"language":language}))
        .await?;
    let handle = app.clone();
    let meter = app.clone();
    // Keep the lock while startup completes, so the completion callback cannot outrun registration.
    let started = {
        let mut slot = host.recording.lock().map_err(|_| "Recording unavailable")?;
        let level = move |rms: f32| {
            let _ = meter.emit("ainad-mic-level", rms);
        };
        match audio::start(host.audio_dir.path(), level, move |id, result| {
            let app = handle.clone();
            tauri::async_runtime::spawn(async move {
                let state = app.state::<Host>();
                let active = {
                    let mut slot = state.recording.lock().unwrap();
                    if slot.as_ref().map(|r| r.id.as_str()) == Some(id.as_str()) {
                        slot.take();
                        true
                    } else {
                        false
                    }
                };
                if !active {
                    if let Ok(Some(path)) = result {
                        let _ = std::fs::remove_file(path);
                    }
                    return;
                }
                match result {
                    Ok(Some(path)) => {
                        let response = state
                            .backend
                            .call("transcribe", json!({"audioPath":path}))
                            .await;
                        let _ = std::fs::remove_file(path);
                        if let Err(message) = response {
                            let _ = app.emit("ainad-host-error", message);
                        }
                    }
                    Err(code) => {
                        let _ = state
                            .backend
                            .call("capture_error", json!({"code":code}))
                            .await;
                    }
                    Ok(None) => {}
                }
            });
        }) {
            Ok(recording) => {
                *slot = Some(recording);
                Ok(())
            }
            Err(e) => Err(e),
        }
    };
    if let Err(code) = started {
        host.backend
            .call("capture_error", json!({"code":code}))
            .await?;
        return Err(
            "Microphone unavailable. Check microphone permission and your input device.".into(),
        );
    }
    Ok(())
}
#[tauri::command]
fn stop_recording(host: State<'_, Host>) -> Result<(), String> {
    let recording = host.recording.lock().map_err(|_| "Recording unavailable")?;
    if let Some(recording) = recording.as_ref() {
        recording
            .commands
            .send(audio::Command::Finish)
            .map_err(|_| "Recording stopped".to_string())
    } else {
        Ok(())
    }
}
#[tauri::command]
fn hands_free(host: State<'_, Host>) -> Result<(), String> {
    let recording = host.recording.lock().map_err(|_| "Recording unavailable")?;
    if let Some(recording) = recording.as_ref() {
        recording
            .commands
            .send(audio::Command::HandsFree)
            .map_err(|_| "Recording stopped".to_string())
    } else {
        Ok(())
    }
}
#[tauri::command]
async fn cancel(host: State<'_, Host>) -> Result<Value, String> {
    if let Some(recording) = host.recording.lock().unwrap().take() {
        let _ = recording.commands.send(audio::Command::Discard);
    }
    host.backend.call("cancel", json!({})).await
}
#[tauri::command]
async fn edit_transcript(host: State<'_, Host>, text: String) -> Result<Value, String> {
    if text.len() > 80000 {
        return Err("Transcript too long".into());
    }
    host.backend.call("edit", json!({"text":text})).await
}
#[tauri::command]
async fn parse_task(host: State<'_, Host>) -> Result<Value, String> {
    host.backend.call("parse", json!({})).await
}
#[tauri::command]
async fn confirm_task(host: State<'_, Host>, revision: u64) -> Result<Value, String> {
    host.backend
        .call("confirm", json!({"revision":revision}))
        .await
}
#[tauri::command]
async fn resume_automation(host: State<'_, Host>) -> Result<Value, String> {
    host.backend.call("resume_automation", json!({})).await
}
#[tauri::command]
async fn provide_otp(
    host: State<'_, Host>,
    task_id: String,
    code: String,
    submit: bool,
) -> Result<Value, String> {
    if code.len() != 4 || !code.bytes().all(|c| c.is_ascii_alphanumeric()) {
        return Err("Enter the four-character OTP.".into());
    }
    host.backend
        .call(
            "provide_otp",
            json!({"taskId":task_id,"code":code,"submit":submit}),
        )
        .await
}
fn cleanup_stale(root: &std::path::Path) {
    if let Ok(entries) = std::fs::read_dir(root) {
        for entry in entries.flatten() {
            if entry.file_name().to_string_lossy().starts_with("session-")
                && entry.file_type().map(|t| t.is_dir()).unwrap_or(false)
                && entry
                    .metadata()
                    .and_then(|m| m.modified())
                    .ok()
                    .and_then(|t| t.elapsed().ok())
                    .map(|a| a.as_secs() > 86400)
                    .unwrap_or(false)
            {
                let _ = std::fs::remove_dir_all(entry.path());
            }
        }
    }
}
fn main() {
    let builder = tauri::Builder::default();
    #[cfg(any(target_os = "macos", windows, target_os = "linux"))]
    let builder = builder.plugin(hotkey::plugin());
    let app = builder
        .setup(|app| {
            let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../..");
            let audio_root = app.path().app_cache_dir()?.join("audio");
            let browser_profile = app.path().app_data_dir()?.join("browser-profile");
            let intent_cache = app.path().app_data_dir()?.join("intent-cache.json");
            let browser_diagnostics = app.path().app_cache_dir()?.join("browser-diagnostics");
            std::fs::create_dir_all(&audio_root)?;
            std::fs::create_dir_all(&browser_profile)?;
            std::fs::create_dir_all(&browser_diagnostics)?;
            cleanup_stale(&audio_root);
            let audio_dir = tempfile::Builder::new()
                .prefix("session-")
                .tempdir_in(audio_root)?;
            let backend = tauri::async_runtime::block_on(backend::Backend::start(
                app.handle().clone(),
                &root,
                audio_dir.path(),
                &browser_profile,
                &intent_cache,
                &browser_diagnostics,
            ))
            .map_err(std::io::Error::other)?;
            app.manage(Host {
                backend,
                recording: Mutex::new(None),
                recording_starting: AtomicBool::new(false),
                audio_dir,
            });
            avatar::configure(app).map_err(std::io::Error::other)?;
            avatar::watch_main(app.handle().clone());
            #[cfg(any(target_os = "macos", windows, target_os = "linux"))]
            if let Err(message) = hotkey::register(app) {
                let handle = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(std::time::Duration::from_secs(1)).await;
                    let _ = handle.emit("ainad-host-error", message);
                });
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            initialize,
            snapshot,
            start_recording,
            stop_recording,
            hands_free,
            cancel,
            edit_transcript,
            parse_task,
            confirm_task,
            resume_automation,
            provide_otp,
            avatar::enter_companion_mode,
            avatar::restore_full_mode,
            avatar::start_avatar_drag,
            avatar::set_avatar_feedback_visible
        ])
        .build(tauri::generate_context!())
        .expect("Could not start aiNad");
    app.run(|handle, event| match event {
        tauri::RunEvent::WindowEvent { label, event, .. } if label == "main" => {
            if matches!(
                event,
                tauri::WindowEvent::Resized(_) | tauri::WindowEvent::Focused(true)
            ) {
                avatar::sync_with_main(handle);
            }
        }
        tauri::RunEvent::Exit => {
            let host = handle.state::<Host>();
            if let Some(recording) = host.recording.lock().unwrap().take() {
                let _ = recording.commands.send(audio::Command::Discard);
            }
            tauri::async_runtime::block_on(host.backend.close());
        }
        _ => {}
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recording_start_can_only_be_claimed_once() {
        let starting = AtomicBool::new(false);
        let guard = claim_recording_start(&starting).unwrap();

        assert_eq!(
            claim_recording_start(&starting).unwrap_err(),
            "Already recording"
        );
        drop(guard);
        assert!(claim_recording_start(&starting).is_ok());
    }
}
