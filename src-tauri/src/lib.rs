mod go_runtime;
mod ollama_runtime;
mod os_terminal;

use serde::Serialize;
use serde_json::Value;
use std::fs;
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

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

#[tauri::command]
async fn ensure_ollama_runtime(app: AppHandle) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        ollama_runtime::ensure_ollama_installed(&app).map(|p| p.to_string_lossy().to_string())
    })
    .await
    .map_err(|e| format!("Errore task installazione Ollama: {e}"))?
}

#[tauri::command]
async fn list_hf_quantizations(
    hf_url: String,
) -> Result<Vec<ollama_runtime::HfQuantOption>, String> {
    tauri::async_runtime::spawn_blocking(move || ollama_runtime::list_hf_quantizations(&hf_url))
        .await
        .map_err(|e| format!("Errore lettura quantizzazioni HF: {e}"))?
}

#[tauri::command]
async fn install_hf_model(
    app: AppHandle,
    hf_url: String,
    node_id: String,
    project_id: Option<String>,
) -> Result<ollama_runtime::LocalAiInstallResult, String> {
    let pid = project_id.unwrap_or_else(|| "default-project".to_string());
    tauri::async_runtime::spawn_blocking(move || {
        ollama_runtime::install_hf_model(&app, &hf_url, &node_id, &pid)
    })
    .await
    .map_err(|e| format!("Errore task download modello HF: {e}"))?
}

#[tauri::command]
async fn list_local_models(
    app: AppHandle,
    project_id: Option<String>,
) -> Result<Vec<String>, String> {
    let pid = project_id.unwrap_or_else(|| "default-project".to_string());
    tauri::async_runtime::spawn_blocking(move || ollama_runtime::list_installed_models(&app, &pid))
        .await
        .map_err(|e| format!("Errore lista modelli locali: {e}"))?
}

#[tauri::command]
async fn check_local_model_status(
    app: AppHandle,
    model_name: String,
    project_id: Option<String>,
) -> Result<bool, String> {
    let pid = project_id.unwrap_or_else(|| "default-project".to_string());
    tauri::async_runtime::spawn_blocking(move || {
        ollama_runtime::check_model_installed(&app, &model_name, &pid)
    })
    .await
    .map_err(|e| format!("Errore verifica modello locale: {e}"))?
}

#[tauri::command]
async fn check_model_thinking_support(
    app: AppHandle,
    model_name: String,
    project_id: Option<String>,
) -> Result<bool, String> {
    let pid = project_id.unwrap_or_else(|| "default-project".to_string());
    tauri::async_runtime::spawn_blocking(move || {
        ollama_runtime::check_model_supports_thinking(&app, &model_name, &pid)
    })
    .await
    .map_err(|e| format!("Errore verifica thinking modello: {e}"))?
}

#[tauri::command]
async fn run_local_ai_inference(
    app: AppHandle,
    model_name: String,
    prompt: String,
    think: Option<bool>,
    system: Option<String>,
    project_id: Option<String>,
) -> Result<String, String> {
    let pid = project_id.unwrap_or_else(|| "default-project".to_string());
    tauri::async_runtime::spawn_blocking(move || {
        ollama_runtime::run_inference(&app, &model_name, &prompt, think, system, &pid)
    })
    .await
    .map_err(|e| format!("Errore inferenza AI locale: {e}"))?
}

#[tauri::command]
async fn pick_skill_file() -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            let script = r#"
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class DpiHelper {
    [DllImport("user32.dll")]
    public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
    [DllImport("user32.dll")]
    public static extern bool SetProcessDPIAware();
}
"@
try {
    if (-not [DpiHelper]::SetProcessDpiAwarenessContext([IntPtr]::new(-4))) {
        [void][DpiHelper]::SetProcessDPIAware()
    }
} catch {
    try { [void][DpiHelper]::SetProcessDPIAware() } catch {}
}
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.Application]::EnableVisualStyles()
$dialog = New-Object System.Windows.Forms.OpenFileDialog
$dialog.Title = "Seleziona file Skill"
$dialog.Filter = "File Skill (*.skill;*.md;*.txt)|*.skill;*.md;*.txt|Tutti i file (*.*)|*.*"
$dialog.CheckFileExists = $true
if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
  [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
  Write-Output $dialog.FileName
}
"#;
            let out = Command::new("powershell")
                .args(["-NoProfile", "-STA", "-Command", script])
                .creation_flags(CREATE_NO_WINDOW)
                .output()
                .map_err(|e| format!("Impossibile aprire il selettore file: {e}"))?;

            if !out.status.success() {
                return Ok(None);
            }
            let selected = String::from_utf8_lossy(&out.stdout).trim().to_string();
            if selected.is_empty() {
                Ok(None)
            } else {
                Ok(Some(selected))
            }
        }
        #[cfg(not(target_os = "windows"))]
        {
            Ok(None)
        }
    })
    .await
    .map_err(|e| format!("Errore selezione file skill: {e}"))?
}

#[tauri::command]
fn read_skill_file(path: String) -> Result<String, String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("Nessun file skill selezionato.".to_string());
    }
    fs::read_to_string(trimmed).map_err(|e| format!("Impossibile leggere il file skill: {e}"))
}

#[tauri::command]
async fn pick_project_folder() -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            let script = r#"
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class DpiHelper {
    [DllImport("user32.dll")]
    public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
    [DllImport("user32.dll")]
    public static extern bool SetProcessDPIAware();
}
"@
try {
    if (-not [DpiHelper]::SetProcessDpiAwarenessContext([IntPtr]::new(-4))) {
        [void][DpiHelper]::SetProcessDPIAware()
    }
} catch {
    try { [void][DpiHelper]::SetProcessDPIAware() } catch {}
}
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.Application]::EnableVisualStyles()
$sentinel = "__SELEZIONA_CARTELLA__"
$dialog = New-Object System.Windows.Forms.OpenFileDialog
$dialog.Title = "Seleziona una cartella o un file di testo"
$dialog.Filter = "Tutti i file (*.*)|*.*|File di testo e codice|*.txt;*.md;*.json;*.ts;*.tsx;*.js;*.jsx;*.py;*.go;*.rs;*.c;*.cpp;*.h;*.html;*.css;*.xml;*.yaml;*.yml;*.csv;*.log;*.ini;*.toml;*.env;*.sh;*.bat;*.ps1"
$dialog.ValidateNames = $false
$dialog.CheckFileExists = $false
$dialog.CheckPathExists = $true
$dialog.FileName = $sentinel
if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
  $chosen = $dialog.FileName
  if ([System.IO.Path]::GetFileName($chosen) -eq $sentinel) {
    $chosen = [System.IO.Path]::GetDirectoryName($chosen)
  }
  [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
  Write-Output $chosen
}
"#;
            let out = Command::new("powershell")
                .args(["-NoProfile", "-STA", "-Command", script])
                .creation_flags(CREATE_NO_WINDOW)
                .output()
                .map_err(|e| format!("Impossibile aprire il selettore cartella: {e}"))?;

            if !out.status.success() {
                return Ok(None);
            }
            let selected = String::from_utf8_lossy(&out.stdout).trim().to_string();
            if selected.is_empty() {
                Ok(None)
            } else {
                Ok(Some(selected))
            }
        }
        #[cfg(not(target_os = "windows"))]
        {
            Ok(None)
        }
    })
    .await
    .map_err(|e| format!("Errore selezione cartella: {e}"))?
}

#[tauri::command]
async fn open_chat_window(app: AppHandle) -> Result<(), String> {
    if let Some(existing) = app.get_webview_window("chat") {
        let _ = existing.unminimize();
        let _ = existing.show();
        let _ = existing.set_focus();
        return Ok(());
    }

    WebviewWindowBuilder::new(&app, "chat", WebviewUrl::App("chat.html".into()))
        .title("NativAgent Chat")
        .inner_size(940.0, 680.0)
        .min_inner_size(640.0, 480.0)
        .decorations(false)
        .center()
        .build()
        .map_err(|e| format!("Impossibile aprire la finestra Chat: {e}"))?;

    Ok(())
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
            ensure_ollama_runtime,
            list_hf_quantizations,
            install_hf_model,
            list_local_models,
            check_local_model_status,
            check_model_thinking_support,
            run_local_ai_inference,
            pick_project_folder,
            pick_skill_file,
            read_skill_file,
            open_chat_window,
            os_terminal::open_os_terminal,
            os_terminal::poll_os_terminal_prompt,
            os_terminal::append_os_terminal_log,
            os_terminal::finish_os_terminal_session
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|_app_handle, event| {
            if let tauri::RunEvent::Exit = event {
                ollama_runtime::shutdown_ollama_server();
            }
        });
}
