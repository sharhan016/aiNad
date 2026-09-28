use serde_json::{json, Value};
use std::{
    collections::HashMap,
    path::Path,
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc,
    },
};
use tauri::{AppHandle, Emitter};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    process::{Child, ChildStdin, Command},
    sync::{oneshot, Mutex},
};

type Reply = Result<Value, String>;
pub struct Backend {
    child: Mutex<Child>,
    stdin: Mutex<ChildStdin>,
    pending: Mutex<HashMap<String, oneshot::Sender<Reply>>>,
    sequence: AtomicU64,
}
impl Backend {
    pub async fn start(
        app: AppHandle,
        root: &Path,
        audio: &Path,
        browser_profile: &Path,
        intent_cache: &Path,
        browser_diagnostics: &Path,
    ) -> Result<Arc<Self>, String> {
        let mut child = Command::new(std::env::var("AINAD_NODE").unwrap_or_else(|_| "node".into()))
            .arg(root.join("apps/backend/dist/main.mjs"))
            .current_dir(root)
            .env("AINAD_AUDIO_ROOT", audio)
            .env("AINAD_BROWSER_PROFILE_DIR", browser_profile)
            .env("AINAD_INTENT_CACHE_PATH", intent_cache)
            .env("AINAD_BROWSER_DIAGNOSTICS_DIR", browser_diagnostics)
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .kill_on_drop(true)
            .spawn()
            .map_err(|_| {
                "Could not start Node. Install Node 24 and run npm run build:backend.".to_string()
            })?;
        let stdin = child.stdin.take().ok_or("Backend stdin unavailable")?;
        let stdout = child.stdout.take().ok_or("Backend stdout unavailable")?;
        let stderr = child.stderr.take().ok_or("Backend stderr unavailable")?;
        let backend = Arc::new(Self {
            child: Mutex::new(child),
            stdin: Mutex::new(stdin),
            pending: Mutex::new(HashMap::new()),
            sequence: AtomicU64::new(0),
        });
        let reader = backend.clone();
        tauri::async_runtime::spawn(async move {
            let mut lines = BufReader::new(stdout).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                if line.len() > 1_000_000 {
                    break;
                }
                let Ok(message) = serde_json::from_str::<Value>(&line) else {
                    break;
                };
                if message["v"] != 1 {
                    break;
                }
                if message["event"] == "state" {
                    let _ = app.emit("ainad-state", &message["snapshot"]);
                }
                if let Some(id) = message["id"].as_str() {
                    if let Some(reply) = reader.pending.lock().await.remove(id) {
                        let result = if message["ok"] == true {
                            Ok(message["result"].clone())
                        } else {
                            Err(message["error"]["message"]
                                .as_str()
                                .unwrap_or("Backend request failed.")
                                .to_string())
                        };
                        let _ = reply.send(result);
                    }
                }
            }
            for (_, reply) in reader.pending.lock().await.drain() {
                let _ = reply.send(Err("The backend stopped. Restart aiNad.".into()));
            }
            let _ = app.emit("ainad-host-error", "The backend stopped. Restart aiNad.");
            let _ = reader.child.lock().await.kill().await;
        });
        // Drain diagnostics without forwarding arbitrary provider/process output to the UI.
        tauri::async_runtime::spawn(async move {
            let mut lines = BufReader::new(stderr).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                #[cfg(debug_assertions)]
                eprintln!("[ainad-backend] {line}");
            }
        });
        Ok(backend)
    }
    pub async fn call(&self, method: &str, params: Value) -> Reply {
        let id = self.sequence.fetch_add(1, Ordering::SeqCst).to_string();
        let (tx, rx) = oneshot::channel();
        self.pending.lock().await.insert(id.clone(), tx);
        let message = format!(
            "{}\n",
            json!({"v":1,"id":id,"method":method,"params":params})
        );
        if self
            .stdin
            .lock()
            .await
            .write_all(message.as_bytes())
            .await
            .is_err()
        {
            self.pending.lock().await.remove(&id);
            return Err("Could not contact backend. Restart aiNad.".into());
        }
        let timeout = if method == "initialize" {
            620
        } else if method == "transcribe" {
            780
        } else {
            75
        };
        match tokio::time::timeout(std::time::Duration::from_secs(timeout), rx).await {
            Ok(Ok(result)) => result,
            _ => {
                self.pending.lock().await.remove(&id);
                Err("The operation timed out. Cancel and retry.".into())
            }
        }
    }
    pub async fn close(&self) {
        let _ = self.stdin.lock().await.shutdown().await;
        let mut child = self.child.lock().await;
        if tokio::time::timeout(std::time::Duration::from_secs(3), child.wait())
            .await
            .is_err()
        {
            let _ = child.kill().await;
        }
    }
}
