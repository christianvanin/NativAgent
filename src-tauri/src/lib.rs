mod go_runtime;
mod os_terminal;

use serde::Serialize;
use serde_json::Value;
use std::fs;
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::AppHandle;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SandboxResult {
    pub success: bool,
    pub go_available: bool,
    pub exit_code: i32,
    pub stdout: String,
    pub stderr: String,
}

fn build_go_source(user_code: &str, inputs_json: &str) -> String {
    let trimmed = user_code.trim();
    if trimmed.starts_with("package ") {
        return user_code.to_string();
    }

    let escaped_json = inputs_json.replace('\\', "\\\\").replace('"', "\\\"");
    format!(
        r#"package main

import (
	"encoding/json"
	"fmt"
	"os"
)

func main() {{
	var inputs map[string]any
	_ = json.Unmarshal([]byte("{escaped_json}"), &inputs)
	_ = fmt.Sprintf
	_ = os.Getenv
{user_code}
}}
"#
    )
}

#[tauri::command]
async fn ensure_go_runtime(app: AppHandle) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        go_runtime::ensure_go_installed(&app).map(|p| p.to_string_lossy().to_string())
    })
    .await
    .map_err(|e| format!("Errore task installazione Go: {e}"))?
}

#[tauri::command]
async fn run_go_sandbox(
    app: AppHandle,
    code: String,
    inputs: Value,
) -> Result<SandboxResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let go_bin = match go_runtime::ensure_go_installed(&app) {
            Ok(bin) => bin,
            Err(err) => {
                return Ok(SandboxResult {
                    success: false,
                    go_available: false,
                    exit_code: -1,
                    stdout: String::new(),
                    stderr: err,
                });
            }
        };

        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let temp_dir = std::env::temp_dir().join(format!(
            "nativagent_sandbox_{}_{}",
            std::process::id(),
            nanos
        ));

        fs::create_dir_all(&temp_dir)
            .map_err(|e| format!("Impossibile creare directory sandbox: {e}"))?;

        let inputs_json = serde_json::to_string(&inputs).unwrap_or_else(|_| "{}".to_string());
        let go_source = build_go_source(&code, &inputs_json);
        let main_go_path = temp_dir.join("main.go");

        if let Err(e) = fs::write(&main_go_path, go_source) {
            let _ = fs::remove_dir_all(&temp_dir);
            return Err(format!("Impossibile scrivere main.go in sandbox: {e}"));
        }

        let mut cmd = Command::new(&go_bin);
        cmd.arg("run")
            .arg("main.go")
            .current_dir(&temp_dir)
            .env("NATIVAGENT_INPUTS", &inputs_json);
        go_runtime::configure_isolated_env(&mut cmd, &app);

        let output_res = cmd.output();
        let _ = fs::remove_dir_all(&temp_dir);

        match output_res {
            Ok(out) => {
                let exit_code = out.status.code().unwrap_or(-1);
                Ok(SandboxResult {
                    success: out.status.success(),
                    go_available: true,
                    exit_code,
                    stdout: String::from_utf8_lossy(&out.stdout).to_string(),
                    stderr: String::from_utf8_lossy(&out.stderr).to_string(),
                })
            }
            Err(e) => Err(format!("Errore avvio sandbox Go: {e}")),
        }
    })
    .await
    .map_err(|e| format!("Errore task sandbox Go: {e}"))?
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let handle = app.handle().clone();
            tauri::async_runtime::spawn_blocking(move || {
                let _ = go_runtime::ensure_go_installed(&handle);
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            ensure_go_runtime,
            run_go_sandbox,
            os_terminal::open_os_terminal,
            os_terminal::poll_os_terminal_prompt,
            os_terminal::append_os_terminal_log,
            os_terminal::finish_os_terminal_session
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
