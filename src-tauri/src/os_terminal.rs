use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::PathBuf;
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};

fn session_dir(session_id: &str) -> Result<PathBuf, String> {
    if session_id.is_empty()
        || !session_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
    {
        return Err("ID sessione terminale non valido.".to_string());
    }
    Ok(std::env::temp_dir().join(format!("nativagent_term_{session_id}")))
}

#[cfg(target_os = "windows")]
fn launch_native_terminal(dir: &PathBuf) -> Result<(), String> {
    let script_path = dir.join("run_terminal.ps1");
    let prompt_path = dir.join("prompt.txt").to_string_lossy().replace('\'', "''");
    let log_path = dir.join("stream.log").to_string_lossy().replace('\'', "''");
    let done_path = dir.join("done.flag").to_string_lossy().replace('\'', "''");

    let ps_script = format!(
        r#"$Host.UI.RawUI.WindowTitle = 'NativAgent - Terminale di Sistema'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Write-Host '=== NativAgent Sandbox ===' -ForegroundColor Cyan
Write-Host ''
$userPrompt = Read-Host 'Prompt Utente >'
[System.IO.File]::WriteAllText('{prompt_path}', $userPrompt, [System.Text.UTF8Encoding]::new($false))
Write-Host ''

$lastCount = 0
while ($true) {{
  if (Test-Path '{log_path}') {{
    $lines = [System.IO.File]::ReadAllLines('{log_path}', [System.Text.Encoding]::UTF8)
    while ($lastCount -lt $lines.Length) {{
      Write-Host $lines[$lastCount]
      $lastCount++
    }}
  }}
  if (Test-Path '{done_path}') {{
    if (Test-Path '{log_path}') {{
      $lines = [System.IO.File]::ReadAllLines('{log_path}', [System.Text.Encoding]::UTF8)
      while ($lastCount -lt $lines.Length) {{
        Write-Host $lines[$lastCount]
        $lastCount++
      }}
    }}
    break
  }}
  Start-Sleep -Milliseconds 100
}}
Write-Host ''
Write-Host '=== Fine esecuzione ===' -ForegroundColor Green
"#
    );

    fs::write(&script_path, ps_script)
        .map_err(|e| format!("Impossibile creare script PowerShell: {e}"))?;

    Command::new("cmd")
        .args([
            "/c",
            "start",
            "NativAgent - Terminale di Sistema",
            "powershell",
            "-NoExit",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
        ])
        .arg(&script_path)
        .spawn()
        .map_err(|e| format!("Impossibile aprire il terminale di sistema: {e}"))?;

    Ok(())
}

#[cfg(not(target_os = "windows"))]
fn launch_native_terminal(dir: &PathBuf) -> Result<(), String> {
    let script_path = dir.join("run_terminal.sh");
    let prompt_path = dir.join("prompt.txt").to_string_lossy().to_string();
    let log_path = dir.join("stream.log").to_string_lossy().to_string();
    let done_path = dir.join("done.flag").to_string_lossy().to_string();

    let sh_script = format!(
        r#"#!/usr/bin/env bash
printf "=== NativAgent Sandbox ===\n\n"
printf "Prompt Utente > "
IFS= read -r user_prompt
printf "%s" "$user_prompt" > "{prompt_path}"
printf "\n"
last=0
while true; do
  if [ -f "{log_path}" ]; then
    total=$(wc -l < "{log_path}")
    if [ "$total" -gt "$last" ]; then
      sed -n "$((last + 1)),${{total}}p" "{log_path}"
      last=$total
    fi
  fi
  if [ -f "{done_path}" ]; then
    break
  fi
  sleep 0.1
done
printf "\n=== Fine esecuzione ===\n"
exec "$SHELL"
"#
    );

    fs::write(&script_path, sh_script)
        .map_err(|e| format!("Impossibile creare script terminale: {e}"))?;

    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .args(["-a", "Terminal"])
            .arg(&script_path)
            .spawn()
            .map_err(|e| format!("Impossibile aprire Terminal.app: {e}"))?;
        return Ok(());
    }

    #[cfg(target_os = "linux")]
    {
        let candidates = ["x-terminal-emulator", "gnome-terminal", "konsole", "xterm"];
        for term in candidates {
            let mut cmd = Command::new(term);
            if term == "gnome-terminal" {
                cmd.arg("--").arg("bash").arg(&script_path);
            } else {
                cmd.arg("-e").arg("bash").arg(&script_path);
            }
            if cmd.spawn().is_ok() {
                return Ok(());
            }
        }
        return Err("Nessun emulatore di terminale trovato su Linux.".to_string());
    }
}

#[tauri::command]
pub fn open_os_terminal() -> Result<String, String> {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let session_id = format!("{}_{}", std::process::id(), nanos);
    let dir = session_dir(&session_id)?;

    fs::create_dir_all(&dir)
        .map_err(|e| format!("Impossibile creare sessione terminale: {e}"))?;
    fs::write(dir.join("stream.log"), "")
        .map_err(|e| format!("Impossibile inizializzare stream.log: {e}"))?;

    launch_native_terminal(&dir)?;
    Ok(session_id)
}

#[tauri::command]
pub fn poll_os_terminal_prompt(session_id: String) -> Result<Option<String>, String> {
    let dir = session_dir(&session_id)?;
    let prompt_path = dir.join("prompt.txt");
    if !prompt_path.exists() {
        return Ok(None);
    }
    let content = fs::read_to_string(&prompt_path)
        .map_err(|e| format!("Impossibile leggere prompt.txt: {e}"))?;
    Ok(Some(content.trim_end_matches(&['\r', '\n'][..]).to_string()))
}

#[tauri::command]
pub fn append_os_terminal_log(session_id: String, line: String) -> Result<(), String> {
    let dir = session_dir(&session_id)?;
    let log_path = dir.join("stream.log");
    let mut file = OpenOptions::new()
        .create(true)
        .append(true)
        .open(&log_path)
        .map_err(|e| format!("Impossibile scrivere su stream.log: {e}"))?;
    writeln!(file, "{line}").map_err(|e| format!("Errore scrittura log: {e}"))?;
    Ok(())
}

#[tauri::command]
pub fn finish_os_terminal_session(session_id: String) -> Result<(), String> {
    let dir = session_dir(&session_id)?;
    fs::write(dir.join("done.flag"), "done")
        .map_err(|e| format!("Impossibile chiudere sessione terminale: {e}"))?;
    Ok(())
}
