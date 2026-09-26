#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod audio;
mod backend;
use serde_json::{json, Value};
use std::{
    path::PathBuf,
    sync::{Arc, Mutex},
};
use tauri::{Emitter, Manager, State};
struct Host {
    backend: Arc<backend::Backend>,
    recording: Mutex<Option<audio::Recording>>,
    audio_dir: tempfile::TempDir,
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
    // Keep the lock while startup completes, so the completion callback cannot outrun registration.
    let started = {
        let mut slot = host.recording.lock().map_err(|_| "Recording unavailable")?;
        match audio::start(host.audio_dir.path(), move |id, result| {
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
            .stop
            .send(true)
            .map_err(|_| "Recording stopped".to_string())
    } else {
        Ok(())
    }
}
#[tauri::command]
async fn cancel(host: State<'_, Host>) -> Result<Value, String> {
    if let Some(recording) = host.recording.lock().unwrap().take() {
        let _ = recording.stop.send(false);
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
    let app = tauri::Builder::default()
        .setup(|app| {
            let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../..");
            let audio_root = app.path().app_cache_dir()?.join("audio");
            std::fs::create_dir_all(&audio_root)?;
            cleanup_stale(&audio_root);
            let audio_dir = tempfile::Builder::new()
                .prefix("session-")
                .tempdir_in(audio_root)?;
            let backend = tauri::async_runtime::block_on(backend::Backend::start(
                app.handle().clone(),
                &root,
                audio_dir.path(),
            ))
            .map_err(std::io::Error::other)?;
            app.manage(Host {
                backend,
                recording: Mutex::new(None),
                audio_dir,
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            initialize,
            snapshot,
            start_recording,
            stop_recording,
            cancel,
            edit_transcript,
            parse_task,
            confirm_task
        ])
        .build(tauri::generate_context!())
        .expect("Could not start aiNad");
    app.run(|handle, event| {
        if let tauri::RunEvent::Exit = event {
            let host = handle.state::<Host>();
            if let Some(recording) = host.recording.lock().unwrap().take() {
                let _ = recording.stop.send(false);
            }
            tauri::async_runtime::block_on(host.backend.close());
        }
    });
}
