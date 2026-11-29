use serde::{Deserialize, Serialize};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager};

static INSTALL_LOCK: Mutex<()> = Mutex::new(());

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GoSetupEvent {
    pub state: String,
    pub message: String,
}

#[derive(Deserialize)]
struct GoRelease {
    version: String,
    stable: bool,
    files: Vec<GoFile>,
}

#[derive(Deserialize)]
struct GoFile {
    filename: String,
    os: String,
    arch: String,
    kind: String,
}

fn emit_status(app: &AppHandle, state: &str, message: impl Into<String>) {
    let _ = app.emit(
        "go-setup-status",
        GoSetupEvent {
            state: state.to_string(),
            message: message.into(),
        },
    );
}

fn target_os() -> &'static str {
    if cfg!(target_os = "windows") {
        "windows"
    } else if cfg!(target_os = "macos") {
        "darwin"
    } else {
        "linux"
    }
}

fn target_arch() -> &'static str {
    if cfg!(target_arch = "aarch64") {
        "arm64"
    } else {
        "amd64"
    }
}

fn go_bin_name() -> &'static str {
    if cfg!(target_os = "windows") {
        "go.exe"
    } else {
        "go"
    }
}

pub fn runtime_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_local_data_dir()
        .map_err(|e| format!("Impossibile determinare app_local_data_dir: {e}"))?;
    Ok(base.join("runtime"))
}

pub fn find_go_binary(app: &AppHandle) -> Option<PathBuf> {
    if let Ok(rt) = runtime_dir(app) {
        let local_go = rt.join("go").join("bin").join(go_bin_name());
        if local_go.is_file() {
            return Some(local_go);
        }
    }

    if let Ok(status) = Command::new("go").arg("version").output() {
        if status.status.success() {
            return Some(PathBuf::from("go"));
        }
    }

    None
}

pub fn configure_isolated_env(cmd: &mut Command, app: &AppHandle) {
    if let Ok(rt) = runtime_dir(app) {
        let go_cache_root = rt.join("go-env");
        let gopath = go_cache_root.join("gopath");
        let gocache = go_cache_root.join("gocache");
        let gomodcache = go_cache_root.join("gomodcache");
        let gotmp = go_cache_root.join("tmp");
        let _ = fs::create_dir_all(&gopath);
        let _ = fs::create_dir_all(&gocache);
        let _ = fs::create_dir_all(&gomodcache);
        let _ = fs::create_dir_all(&gotmp);

        cmd.env("GOPATH", gopath)
            .env("GOCACHE", gocache)
            .env("GOMODCACHE", gomodcache)
            .env("GOTMPDIR", gotmp)
            .env("TELEMETRY_MODE", "off");
    }
}

fn resolve_download_url(client: &reqwest::blocking::Client) -> (String, String) {
    let os = target_os();
    let arch = target_arch();
    let ext = if os == "windows" { "zip" } else { "tar.gz" };

    if let Ok(resp) = client.get("https://go.dev/dl/?mode=json").send() {
        if let Ok(releases) = resp.json::<Vec<GoRelease>>() {
            if let Some(stable) = releases.into_iter().find(|r| r.stable) {
                if let Some(file) = stable.files.into_iter().find(|f| {
                    f.os == os && f.arch == arch && f.kind == "archive"
                }) {
                    return (
                        stable.version,
                        format!("https://go.dev/dl/{}", file.filename),
                    );
                }
            }
        }
    }

    let fallback_version = "go1.23.6".to_string();
    let fallback_url = format!(
        "https://go.dev/dl/{}.{}-{}.{}",
        fallback_version, os, arch, ext
    );
    (fallback_version, fallback_url)
}

#[cfg(target_os = "windows")]
fn extract_archive(archive_path: &Path, dest_dir: &Path) -> Result<(), String> {
    let file = fs::File::open(archive_path)
        .map_err(|e| format!("Impossibile aprire archivio Go: {e}"))?;
    let mut archive =
        zip::ZipArchive::new(file).map_err(|e| format!("Archivio zip non valido: {e}"))?;

    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| format!("Errore lettura entry zip: {e}"))?;
        let Some(rel_path) = entry.enclosed_name().map(|p| p.to_path_buf()) else {
            continue;
        };
        let out_path = dest_dir.join(rel_path);

        if entry.is_dir() {
            fs::create_dir_all(&out_path)
                .map_err(|e| format!("Errore creazione directory: {e}"))?;
        } else {
            if let Some(parent) = out_path.parent() {
                fs::create_dir_all(parent)
                    .map_err(|e| format!("Errore creazione directory padre: {e}"))?;
            }
            let mut outfile = fs::File::create(&out_path)
                .map_err(|e| format!("Errore creazione file: {e}"))?;
            io::copy(&mut entry, &mut outfile)
                .map_err(|e| format!("Errore estrazione file: {e}"))?;
        }
    }

    Ok(())
}

#[cfg(not(target_os = "windows"))]
fn extract_archive(archive_path: &Path, dest_dir: &Path) -> Result<(), String> {
    let file = fs::File::open(archive_path)
        .map_err(|e| format!("Impossibile aprire archivio Go: {e}"))?;
    let gz = flate2::read::GzDecoder::new(file);
    let mut archive = tar::Archive::new(gz);
    archive
        .unpack(dest_dir)
        .map_err(|e| format!("Errore estrazione tar.gz: {e}"))?;
    Ok(())
}

pub fn ensure_go_installed(app: &AppHandle) -> Result<PathBuf, String> {
    let _guard = INSTALL_LOCK
        .lock()
        .map_err(|_| "Lock installazione Go danneggiato.".to_string())?;

    emit_status(app, "checking", "Verifica runtime Go...");

    if let Some(existing) = find_go_binary(app) {
        emit_status(app, "ready", "Runtime Go pronto.");
        return Ok(existing);
    }

    let rt_dir = runtime_dir(app)?;
    fs::create_dir_all(&rt_dir)
        .map_err(|e| format!("Impossibile creare directory runtime: {e}"))?;

    let client = reqwest::blocking::Client::builder()
        .timeout(std::time::Duration::from_secs(180))
        .build()
        .map_err(|e| format!("Errore client HTTP: {e}"))?;

    let (version, url) = resolve_download_url(&client);
    emit_status(
        app,
        "downloading",
        format!("Download di {version} nella cartella dell'app..."),
    );

    let ext = if cfg!(target_os = "windows") {
        "zip"
    } else {
        "tar.gz"
    };
    let archive_path = rt_dir.join(format!("go_download.{ext}"));

    let mut resp = client
        .get(&url)
        .send()
        .map_err(|e| format!("Errore download Go da {url}: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("Download Go fallito (HTTP {}).", resp.status()));
    }

    {
        let mut out = fs::File::create(&archive_path)
            .map_err(|e| format!("Impossibile salvare archivio Go: {e}"))?;
        io::copy(&mut resp, &mut out)
            .map_err(|e| format!("Errore scrittura archivio Go: {e}"))?;
    }

    emit_status(
        app,
        "extracting",
        format!("Installazione isolata di {version} nei dati dell'app..."),
    );

    let existing_go_dir = rt_dir.join("go");
    if existing_go_dir.exists() {
        let _ = fs::remove_dir_all(&existing_go_dir);
    }

    let extract_res = extract_archive(&archive_path, &rt_dir);
    let _ = fs::remove_file(&archive_path);
    extract_res?;

    let local_go = rt_dir.join("go").join("bin").join(go_bin_name());
    if !local_go.is_file() {
        return Err("Estrazione completata ma eseguibile Go non trovato.".to_string());
    }

    emit_status(
        app,
        "ready",
        format!("Runtime {version} installato nei dati dell'app."),
    );
    Ok(local_go)
}
