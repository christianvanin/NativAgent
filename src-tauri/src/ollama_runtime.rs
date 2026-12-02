use serde::{Deserialize, Serialize};
use std::fs;
use std::io::{self, BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

pub const OLLAMA_HOST: &str = "127.0.0.1:11435";

static INSTALL_LOCK: Mutex<()> = Mutex::new(());
static SERVER_LOCK: Mutex<Option<Child>> = Mutex::new(None);
static ACTIVE_PROJECT_ID: Mutex<Option<String>> = Mutex::new(None);

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OllamaSetupEvent {
    pub state: String,
    pub message: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalAiInstallProgressEvent {
    pub node_id: String,
    pub model_name: String,
    pub status: String,
    pub completed: u64,
    pub total: u64,
    pub percent: u8,
    pub done: bool,
    pub error: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalAiInstallResult {
    pub model_name: String,
    pub installed: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HfQuantOption {
    pub quant: String,
    pub model_ref: String,
    pub file_name: String,
    pub size_bytes: Option<u64>,
}

#[derive(Deserialize)]
struct GitHubRelease {
    assets: Vec<GitHubAsset>,
}

#[derive(Deserialize)]
struct GitHubAsset {
    name: String,
    browser_download_url: String,
}

#[derive(Deserialize)]
struct OllamaPullChunk {
    status: Option<String>,
    total: Option<u64>,
    completed: Option<u64>,
    error: Option<String>,
}

#[derive(Deserialize)]
struct OllamaTagsResponse {
    models: Option<Vec<OllamaTagModel>>,
}

#[derive(Deserialize)]
struct OllamaTagModel {
    name: String,
}

#[derive(Deserialize)]
struct OllamaGenerateResponse {
    response: Option<String>,
    thinking: Option<String>,
    done: Option<bool>,
    error: Option<String>,
}

#[derive(Deserialize)]
struct OllamaShowResponse {
    capabilities: Option<Vec<String>>,
}

#[derive(Deserialize)]
struct HfModelInfo {
    siblings: Option<Vec<HfSibling>>,
}

#[derive(Deserialize)]
struct HfSibling {
    rfilename: String,
    size: Option<u64>,
}

fn emit_setup_status(app: &AppHandle, state: &str, message: impl Into<String>) {
    let msg = message.into();
    eprintln!("[Ollama Setup][{state}] {msg}");
    let _ = app.emit(
        "ollama-setup-status",
        OllamaSetupEvent {
            state: state.to_string(),
            message: msg,
        },
    );
}

fn emit_install_progress(app: &AppHandle, payload: LocalAiInstallProgressEvent) {
    eprintln!(
        "[LocalAI][{}] {} ({}%) - {}/{} bytes",
        payload.node_id, payload.status, payload.percent, payload.completed, payload.total
    );
    let _ = app.emit("local-ai-install-progress", payload);
}

fn ollama_bin_name() -> &'static str {
    if cfg!(target_os = "windows") {
        "ollama.exe"
    } else {
        "ollama"
    }
}

pub fn ollama_root_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_local_data_dir()
        .map_err(|e| format!("Impossibile determinare app_local_data_dir: {e}"))?;
    Ok(base.join("runtime").join("ollama"))
}

fn sanitize_project_id(project_id: &str) -> String {
    let clean: String = project_id
        .trim()
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect();
    if clean.is_empty() {
        "default-project".to_string()
    } else {
        clean
    }
}

pub fn ollama_models_dir(app: &AppHandle, _project_id: &str) -> Result<PathBuf, String> {
    Ok(ollama_root_dir(app)?.join("models"))
}

pub fn find_ollama_binary(app: &AppHandle) -> Option<PathBuf> {
    if let Ok(root) = ollama_root_dir(app) {
        let direct = root.join(ollama_bin_name());
        if direct.is_file() {
            return Some(direct);
        }
        let nested_bin = root.join("bin").join(ollama_bin_name());
        if nested_bin.is_file() {
            return Some(nested_bin);
        }
    }
    None
}

fn resolve_ollama_download_url(client: &reqwest::blocking::Client) -> String {
    let target_asset = if cfg!(target_os = "windows") {
        if cfg!(target_arch = "aarch64") {
            "ollama-windows-arm64.zip"
        } else {
            "ollama-windows-amd64.zip"
        }
    } else if cfg!(target_os = "macos") {
        "ollama-darwin.tgz"
    } else if cfg!(target_arch = "aarch64") {
        "ollama-linux-arm64.tgz"
    } else {
        "ollama-linux-amd64.tgz"
    };

    if let Ok(resp) = client
        .get("https://api.github.com/repos/ollama/ollama/releases/latest")
        .header("User-Agent", "NativAgent/0.1")
        .send()
    {
        if let Ok(release) = resp.json::<GitHubRelease>() {
            if let Some(asset) = release.assets.into_iter().find(|a| a.name == target_asset) {
                return asset.browser_download_url;
            }
        }
    }

    format!(
        "https://github.com/ollama/ollama/releases/latest/download/{}",
        target_asset
    )
}

#[cfg(target_os = "windows")]
fn extract_ollama_archive(archive_path: &Path, dest_dir: &Path) -> Result<(), String> {
    let file = fs::File::open(archive_path)
        .map_err(|e| format!("Impossibile aprire archivio Ollama: {e}"))?;
    let mut archive =
        zip::ZipArchive::new(file).map_err(|e| format!("Archivio zip Ollama non valido: {e}"))?;

    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| format!("Errore lettura entry zip Ollama: {e}"))?;
        let Some(rel_path) = entry.enclosed_name().map(|p| p.to_path_buf()) else {
            continue;
        };
        let out_path = dest_dir.join(rel_path);

        if entry.is_dir() {
            fs::create_dir_all(&out_path)
                .map_err(|e| format!("Errore creazione directory Ollama: {e}"))?;
        } else {
            if let Some(parent) = out_path.parent() {
                fs::create_dir_all(parent)
                    .map_err(|e| format!("Errore creazione directory padre Ollama: {e}"))?;
            }
            let mut outfile = fs::File::create(&out_path)
                .map_err(|e| format!("Errore creazione file Ollama: {e}"))?;
            io::copy(&mut entry, &mut outfile)
                .map_err(|e| format!("Errore estrazione file Ollama: {e}"))?;
        }
    }

    Ok(())
}

#[cfg(not(target_os = "windows"))]
fn extract_ollama_archive(archive_path: &Path, dest_dir: &Path) -> Result<(), String> {
    let file = fs::File::open(archive_path)
        .map_err(|e| format!("Impossibile aprire archivio Ollama: {e}"))?;
    let gz = flate2::read::GzDecoder::new(file);
    let mut archive = tar::Archive::new(gz);
    archive
        .unpack(dest_dir)
        .map_err(|e| format!("Errore estrazione tar.gz Ollama: {e}"))?;
    Ok(())
}

pub fn ensure_ollama_installed(app: &AppHandle) -> Result<PathBuf, String> {
    let _guard = INSTALL_LOCK
        .lock()
        .map_err(|_| "Lock installazione Ollama danneggiato.".to_string())?;

    emit_setup_status(app, "checking", "Verifica runtime nativo Ollama...");

    if let Some(existing) = find_ollama_binary(app) {
        emit_setup_status(app, "ready", "Runtime nativo Ollama pronto.");
        return Ok(existing);
    }

    let root_dir = ollama_root_dir(app)?;
    fs::create_dir_all(&root_dir)
        .map_err(|e| format!("Impossibile creare directory runtime Ollama: {e}"))?;

    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(600))
        .build()
        .map_err(|e| format!("Errore client HTTP Ollama: {e}"))?;

    let url = resolve_ollama_download_url(&client);
    emit_setup_status(
        app,
        "downloading",
        "Download del server nativo Ollama nella cartella dell'app...",
    );

    let ext = if cfg!(target_os = "windows") {
        "zip"
    } else {
        "tgz"
    };
    let archive_path = root_dir.join(format!("ollama_download.{ext}"));

    let mut resp = client
        .get(&url)
        .header("User-Agent", "NativAgent/0.1")
        .send()
        .map_err(|e| format!("Errore download Ollama da {url}: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("Download Ollama fallito (HTTP {}).", resp.status()));
    }

    {
        use std::io::Read;
        let total_bytes = resp.content_length().unwrap_or(0);
        let mut out = fs::File::create(&archive_path)
            .map_err(|e| format!("Impossibile salvare archivio Ollama: {e}"))?;
        let mut buf = [0u8; 65536];
        let mut downloaded: u64 = 0;
        let mut last_emit = Instant::now();

        loop {
            let n = resp
                .read(&mut buf)
                .map_err(|e| format!("Errore lettura download Ollama: {e}"))?;
            if n == 0 {
                break;
            }
            io::Write::write_all(&mut out, &buf[..n])
                .map_err(|e| format!("Errore scrittura archivio Ollama: {e}"))?;
            downloaded += n as u64;

            if last_emit.elapsed() >= Duration::from_millis(350) {
                let mb_done = downloaded / (1024 * 1024);
                let msg = if total_bytes > 0 {
                    let mb_total = total_bytes / (1024 * 1024);
                    let pct = ((downloaded.saturating_mul(100)) / total_bytes).min(100);
                    format!("Download runtime Ollama: {mb_done}/{mb_total} MB ({pct}%)")
                } else {
                    format!("Download runtime Ollama: {mb_done} MB")
                };
                emit_setup_status(app, "downloading", msg);
                last_emit = Instant::now();
            }
        }
    }

    emit_setup_status(
        app,
        "extracting",
        "Estrazione server nativo Ollama nei dati dell'app...",
    );

    let extract_res = extract_ollama_archive(&archive_path, &root_dir);
    let _ = fs::remove_file(&archive_path);
    extract_res?;

    #[cfg(unix)]
    if let Some(bin) = find_ollama_binary(app) {
        use std::os::unix::fs::PermissionsExt;
        if let Ok(meta) = fs::metadata(&bin) {
            let mut perms = meta.permissions();
            perms.set_mode(0o755);
            let _ = fs::set_permissions(&bin, perms);
        }
    }

    let bin = find_ollama_binary(app)
        .ok_or_else(|| "Estrazione completata ma eseguibile Ollama non trovato.".to_string())?;

    emit_setup_status(
        app,
        "ready",
        "Server nativo Ollama installato nei dati dell'app.",
    );
    Ok(bin)
}

fn is_server_healthy(client: &reqwest::blocking::Client) -> bool {
    let url = format!("http://{OLLAMA_HOST}/api/tags");
    client
        .get(url)
        .timeout(Duration::from_millis(800))
        .send()
        .map(|r| r.status().is_success())
        .unwrap_or(false)
}

pub fn ensure_ollama_server_running(app: &AppHandle, _project_id: &str) -> Result<(), String> {
    let bin = ensure_ollama_installed(app)?;
    let shared_scope = "shared";
    let models_dir = ollama_models_dir(app, shared_scope)?;
    fs::create_dir_all(&models_dir)
        .map_err(|e| format!("Impossibile creare directory modelli Ollama: {e}"))?;

    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(5))
        .build()
        .map_err(|e| format!("Errore client HTTP: {e}"))?;

    let mut active_project = ACTIVE_PROJECT_ID
        .lock()
        .map_err(|_| "Lock progetto attivo danneggiato.".to_string())?;
    let mut guard = SERVER_LOCK
        .lock()
        .map_err(|_| "Lock server Ollama danneggiato.".to_string())?;

    let same_project = active_project.as_deref() == Some(shared_scope);
    if same_project && is_server_healthy(&client) {
        return Ok(());
    }

    if !same_project {
        if let Some(mut child) = guard.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
        *active_project = None;
    } else if let Some(child) = guard.as_mut() {
        if let Ok(None) = child.try_wait() {
            // Processo ancora in fase di avvio
        } else {
            *guard = None;
        }
    }

    if guard.is_none() {
        let log_path = ollama_root_dir(app)?.join("ollama.log");
        let log_file = fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(&log_path)
            .ok();
        let stdout_cfg = log_file
            .as_ref()
            .and_then(|f| f.try_clone().ok())
            .map(Stdio::from)
            .unwrap_or_else(Stdio::null);
        let stderr_cfg = log_file.map(Stdio::from).unwrap_or_else(Stdio::null);

        eprintln!(
            "[Ollama Serve] Avvio {bin:?} su {OLLAMA_HOST} ({shared_scope}, models: {models_dir:?})"
        );
        let mut cmd = Command::new(&bin);
        cmd.arg("serve")
            .env("OLLAMA_HOST", OLLAMA_HOST)
            .env("OLLAMA_MODELS", &models_dir)
            .stdin(Stdio::null())
            .stdout(stdout_cfg)
            .stderr(stderr_cfg);

        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
        }

        let child = cmd
            .spawn()
            .map_err(|e| format!("Impossibile avviare il server Ollama: {e}"))?;
        *guard = Some(child);
        *active_project = Some(shared_scope.to_string());
    }

    let deadline = Instant::now() + Duration::from_secs(25);
    while Instant::now() < deadline {
        if is_server_healthy(&client) {
            eprintln!("[Ollama Serve] Server pronto su http://{OLLAMA_HOST}");
            return Ok(());
        }
        std::thread::sleep(Duration::from_millis(250));
    }

    let log_tail = ollama_root_dir(app)
        .ok()
        .and_then(|d| fs::read_to_string(d.join("ollama.log")).ok())
        .map(|s| {
            s.lines()
                .rev()
                .take(5)
                .collect::<Vec<_>>()
                .into_iter()
                .rev()
                .collect::<Vec<_>>()
                .join(" | ")
        })
        .unwrap_or_default();

    Err(format!(
        "Il server locale Ollama non ha risposto entro il timeout previsto. Log: {log_tail}"
    ))
}

pub fn shutdown_ollama_server() {
    if let Ok(mut guard) = SERVER_LOCK.lock() {
        if let Some(mut child) = guard.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

fn extract_hf_owner_repo(raw_input: &str) -> Result<(String, String), String> {
    let trimmed = raw_input.trim();
    if trimmed.is_empty() {
        return Err("Inserisci un link Hugging Face valido.".to_string());
    }

    if let Some(rest) = trimmed.strip_prefix("hf.co/") {
        let clean = rest.trim_matches('/');
        let parts: Vec<&str> = clean.split('/').collect();
        if parts.len() >= 2 && !parts[0].is_empty() && !parts[1].is_empty() {
            let repo = parts[1].split(':').next().unwrap_or(parts[1]);
            return Ok((parts[0].to_string(), repo.to_string()));
        }
        return Err("Formato hf.co non valido. Usa hf.co/utente/modello.".to_string());
    }

    let without_proto = trimmed
        .strip_prefix("https://")
        .or_else(|| trimmed.strip_prefix("http://"))
        .unwrap_or(trimmed);

    let path = without_proto
        .strip_prefix("huggingface.co/")
        .or_else(|| without_proto.strip_prefix("www.huggingface.co/"))
        .ok_or_else(|| {
            "Il link deve puntare a huggingface.co (es. https://huggingface.co/utente/modello-GGUF)."
                .to_string()
        })?;

    let clean_path = path.split(['?', '#']).next().unwrap_or(path).trim_matches('/');
    let segments: Vec<&str> = clean_path.split('/').filter(|s| !s.is_empty()).collect();

    if segments.len() < 2 {
        return Err("Link Hugging Face incompleto: specifica utente e repository.".to_string());
    }

    Ok((segments[0].to_string(), segments[1].to_string()))
}

pub fn list_hf_quantizations(hf_url: &str) -> Result<Vec<HfQuantOption>, String> {
    let (owner, repo) = extract_hf_owner_repo(hf_url)?;
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(12))
        .build()
        .map_err(|e| format!("Errore client HTTP: {e}"))?;

    let api_url = format!("https://huggingface.co/api/models/{owner}/{repo}?blobs=true");
    let resp = client
        .get(&api_url)
        .header("User-Agent", "NativAgent/0.1")
        .send()
        .map_err(|e| format!("Errore richiesta Hugging Face: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!(
            "Impossibile leggere i file da Hugging Face (HTTP {}).",
            resp.status()
        ));
    }

    let info = resp
        .json::<HfModelInfo>()
        .map_err(|e| format!("Errore parsing risposta Hugging Face: {e}"))?;

    let mut seen_quants = std::collections::HashSet::new();
    let mut items: Vec<(usize, u64, HfQuantOption)> = info
        .siblings
        .unwrap_or_default()
        .into_iter()
        .filter(|s| {
            let lower = s.rfilename.to_lowercase();
            lower.ends_with(".gguf") && !lower.contains("mmproj")
        })
        .filter_map(|s| {
            let quant = extract_gguf_quant(&s.rfilename)?;
            if !seen_quants.insert(quant.clone()) {
                return None;
            }
            let rank = quant_aggressiveness_rank(&quant);
            let size = s.size.unwrap_or(u64::MAX);
            let model_ref = format!("hf.co/{owner}/{repo}:{quant}");
            Some((
                rank,
                size,
                HfQuantOption {
                    quant,
                    model_ref,
                    file_name: s.rfilename,
                    size_bytes: s.size,
                },
            ))
        })
        .collect();

    items.sort_by_key(|(rank, size, _)| (*rank, *size));
    Ok(items.into_iter().map(|(_, _, opt)| opt).collect())
}

/// Normalizza un URL Hugging Face nel riferimento compatibile con Ollama (`hf.co/<owner>/<repo>[:quant]`).
pub fn normalize_hf_model_ref(raw_input: &str) -> Result<String, String> {
    let trimmed = raw_input.trim();
    if trimmed.is_empty() {
        return Err("Inserisci un link Hugging Face valido.".to_string());
    }

    if let Some(rest) = trimmed.strip_prefix("hf.co/") {
        let clean = rest.trim_matches('/');
        let parts: Vec<&str> = clean.split('/').collect();
        if parts.len() >= 2 && !parts[0].is_empty() && !parts[1].is_empty() {
            let owner = parts[0];
            let repo_and_tag = parts[1];
            if repo_and_tag.contains(':') {
                return Ok(format!("hf.co/{owner}/{repo_and_tag}"));
            }
            return Ok(resolve_repo_with_aggressive_quant(owner, repo_and_tag));
        }
        return Err("Formato hf.co non valido. Usa hf.co/utente/modello.".to_string());
    }

    let without_proto = trimmed
        .strip_prefix("https://")
        .or_else(|| trimmed.strip_prefix("http://"))
        .unwrap_or(trimmed);

    let path = without_proto
        .strip_prefix("huggingface.co/")
        .or_else(|| without_proto.strip_prefix("www.huggingface.co/"))
        .ok_or_else(|| {
            "Il link deve puntare a huggingface.co (es. https://huggingface.co/utente/modello-GGUF)."
                .to_string()
        })?;

    let clean_path = path.split(['?', '#']).next().unwrap_or(path).trim_matches('/');
    let segments: Vec<&str> = clean_path.split('/').filter(|s| !s.is_empty()).collect();

    if segments.len() < 2 {
        return Err("Link Hugging Face incompleto: specifica utente e repository.".to_string());
    }

    let owner = segments[0];
    let repo = segments[1];

    // Se l'URL punta direttamente a un file .gguf (es. .../blob/main/model-Q4_K_M.gguf), estrae la quantizzazione
    if let Some(file_name) = segments.last().filter(|s| s.to_lowercase().ends_with(".gguf")) {
        if let Some(quant) = extract_gguf_quant(file_name) {
            return Ok(format!("hf.co/{owner}/{repo}:{quant}"));
        }
    }

    Ok(resolve_repo_with_aggressive_quant(owner, repo))
}

fn quant_aggressiveness_rank(quant: &str) -> usize {
    const ORDER: &[&str] = &[
        "IQ1_S", "IQ1_M",
        "IQ2_XXS", "IQ2_XS", "IQ2_S", "IQ2_M", "Q2_K", "Q2_K_L",
        "IQ3_XXS", "IQ3_XS", "IQ3_S", "IQ3_M", "Q3_K_S", "Q3_K_M", "Q3_K_L",
        "IQ4_XS", "IQ4_NL", "Q4_0", "Q4_1", "Q4_K_S", "Q4_K_M",
        "Q5_0", "Q5_1", "Q5_K_S", "Q5_K_M",
        "Q6_K", "Q8_0", "F16", "BF16", "F32",
    ];
    ORDER
        .iter()
        .position(|&q| q == quant)
        .unwrap_or(ORDER.len())
}

fn resolve_repo_with_aggressive_quant(owner: &str, repo: &str) -> String {
    let fallback = format!("hf.co/{owner}/{repo}");
    let Ok(client) = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(10))
        .build()
    else {
        return fallback;
    };

    let api_url = format!("https://huggingface.co/api/models/{owner}/{repo}?blobs=true");
    let Ok(resp) = client
        .get(&api_url)
        .header("User-Agent", "NativAgent/0.1")
        .send()
    else {
        return fallback;
    };

    if !resp.status().is_success() {
        return fallback;
    }

    let Ok(info) = resp.json::<HfModelInfo>() else {
        return fallback;
    };

    let mut candidates: Vec<(usize, u64, String)> = info
        .siblings
        .unwrap_or_default()
        .into_iter()
        .filter(|s| {
            let lower = s.rfilename.to_lowercase();
            lower.ends_with(".gguf") && !lower.contains("mmproj")
        })
        .filter_map(|s| {
            let quant = extract_gguf_quant(&s.rfilename)?;
            let rank = quant_aggressiveness_rank(&quant);
            let size = s.size.unwrap_or(u64::MAX);
            Some((rank, size, quant))
        })
        .collect();

    candidates.sort_by_key(|(rank, size, _)| (*rank, *size));

    if let Some((_, _, best_quant)) = candidates.into_iter().next() {
        let selected = format!("hf.co/{owner}/{repo}:{best_quant}");
        eprintln!("[LocalAI] Quantizzazione più aggressiva selezionata: {selected}");
        return selected;
    }

    fallback
}

fn extract_gguf_quant(file_name: &str) -> Option<String> {
    let base = file_name.rsplit('/').next().unwrap_or(file_name);
    let stem = base
        .strip_suffix(".gguf")
        .or_else(|| base.strip_suffix(".GGUF"))?;
    let upper = stem.to_uppercase();

    const KNOWN_QUANTS: &[&str] = &[
        "IQ2_XXS", "IQ3_XXS", "IQ2_XS", "IQ3_XS", "IQ4_XS", "IQ4_NL",
        "IQ1_S", "IQ1_M", "IQ2_S", "IQ2_M", "IQ3_S", "IQ3_M",
        "Q2_K_L", "Q3_K_S", "Q3_K_M", "Q3_K_L", "Q4_K_S", "Q4_K_M", "Q5_K_S", "Q5_K_M",
        "Q2_K", "Q6_K", "Q4_0", "Q4_1", "Q5_0", "Q5_1", "Q8_0",
        "BF16", "F16", "F32",
    ];

    for quant in KNOWN_QUANTS {
        if upper.ends_with(quant)
            || upper.contains(&format!("-{quant}"))
            || upper.contains(&format!(".{quant}"))
            || upper.contains(&format!("_{quant}"))
        {
            return Some((*quant).to_string());
        }
    }

    for token in upper.split(['.', '-']).rev() {
        if (token.starts_with('Q') || token.starts_with("IQ"))
            && token.len() >= 3
            && token.chars().any(|c| c.is_ascii_digit())
        {
            return Some(token.to_string());
        }
    }
    None
}

pub fn install_hf_model(
    app: &AppHandle,
    hf_url: &str,
    node_id: &str,
    project_id: &str,
) -> Result<LocalAiInstallResult, String> {
    let model_name = normalize_hf_model_ref(hf_url)?;

    emit_install_progress(
        app,
        LocalAiInstallProgressEvent {
            node_id: node_id.to_string(),
            model_name: model_name.clone(),
            status: "Avvio server nativo Ollama...".to_string(),
            completed: 0,
            total: 0,
            percent: 0,
            done: false,
            error: None,
        },
    );

    ensure_ollama_server_running(app, project_id)?;

    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(3600))
        .build()
        .map_err(|e| format!("Errore client HTTP: {e}"))?;

    let pull_url = format!("http://{OLLAMA_HOST}/api/pull");
    let resp = client
        .post(pull_url)
        .json(&serde_json::json!({
            "model": model_name,
            "stream": true
        }))
        .send()
        .map_err(|e| format!("Errore connessione pull modello: {e}"))?;

    if !resp.status().is_success() {
        let err_msg = format!("Download modello fallito (HTTP {}).", resp.status());
        emit_install_progress(
            app,
            LocalAiInstallProgressEvent {
                node_id: node_id.to_string(),
                model_name,
                status: "Errore".to_string(),
                completed: 0,
                total: 0,
                percent: 0,
                done: true,
                error: Some(err_msg.clone()),
            },
        );
        return Err(err_msg);
    }

    let reader = BufReader::new(resp);
    for line_res in reader.lines() {
        let line = line_res.map_err(|e| format!("Errore lettura stream pull: {e}"))?;
        if line.trim().is_empty() {
            continue;
        }
        if let Ok(chunk) = serde_json::from_str::<OllamaPullChunk>(&line) {
            if let Some(err) = chunk.error {
                emit_install_progress(
                    app,
                    LocalAiInstallProgressEvent {
                        node_id: node_id.to_string(),
                        model_name,
                        status: "Errore".to_string(),
                        completed: 0,
                        total: 0,
                        percent: 0,
                        done: true,
                        error: Some(err.clone()),
                    },
                );
                return Err(err);
            }

            let total = chunk.total.unwrap_or(0);
            let completed = chunk.completed.unwrap_or(0);
            let percent = if total > 0 {
                ((completed.saturating_mul(100)) / total).min(100) as u8
            } else {
                0
            };

            emit_install_progress(
                app,
                LocalAiInstallProgressEvent {
                    node_id: node_id.to_string(),
                    model_name: model_name.clone(),
                    status: chunk.status.unwrap_or_else(|| "Download...".to_string()),
                    completed,
                    total,
                    percent,
                    done: false,
                    error: None,
                },
            );
        }
    }

    emit_install_progress(
        app,
        LocalAiInstallProgressEvent {
            node_id: node_id.to_string(),
            model_name: model_name.clone(),
            status: "Modello installato".to_string(),
            completed: 100,
            total: 100,
            percent: 100,
            done: true,
            error: None,
        },
    );

    Ok(LocalAiInstallResult {
        model_name,
        installed: true,
    })
}

pub fn list_installed_models(app: &AppHandle, project_id: &str) -> Result<Vec<String>, String> {
    if find_ollama_binary(app).is_none() {
        return Ok(Vec::new());
    }

    let models_dir = ollama_models_dir(app, project_id)?;
    if !models_dir.exists() {
        return Ok(Vec::new());
    }

    ensure_ollama_server_running(app, project_id)?;

    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(5))
        .build()
        .map_err(|e| format!("Errore client HTTP: {e}"))?;

    let resp = client
        .get(format!("http://{OLLAMA_HOST}/api/tags"))
        .send()
        .map_err(|e| format!("Errore lettura modelli locali: {e}"))?;

    if !resp.status().is_success() {
        return Ok(Vec::new());
    }

    let tags = resp
        .json::<OllamaTagsResponse>()
        .map_err(|e| format!("Errore parsing lista modelli: {e}"))?;

    Ok(tags
        .models
        .unwrap_or_default()
        .into_iter()
        .map(|m| m.name)
        .collect())
}

pub fn check_model_installed(
    app: &AppHandle,
    model_name: &str,
    project_id: &str,
) -> Result<bool, String> {
    let trimmed = model_name.trim();
    if trimmed.is_empty() {
        return Ok(false);
    }
    if find_ollama_binary(app).is_none() {
        return Ok(false);
    }

    let models_dir = ollama_models_dir(app, project_id)?;
    if !models_dir.exists() {
        return Ok(false);
    }

    ensure_ollama_server_running(app, project_id)?;

    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(5))
        .build()
        .map_err(|e| format!("Errore client HTTP: {e}"))?;

    let resp = client
        .get(format!("http://{OLLAMA_HOST}/api/tags"))
        .send()
        .map_err(|e| format!("Errore verifica modelli locali: {e}"))?;

    if !resp.status().is_success() {
        return Ok(false);
    }

    let tags = resp
        .json::<OllamaTagsResponse>()
        .map_err(|e| format!("Errore parsing lista modelli: {e}"))?;

    let needle = trimmed.to_lowercase();
    let needle_latest = if needle.contains(':') {
        needle.clone()
    } else {
        format!("{needle}:latest")
    };

    Ok(tags
        .models
        .unwrap_or_default()
        .into_iter()
        .any(|m| {
            let name = m.name.to_lowercase();
            name == needle || name == needle_latest
        }))
}

pub fn check_model_supports_thinking(
    app: &AppHandle,
    model_name: &str,
    project_id: &str,
) -> Result<bool, String> {
    let trimmed = model_name.trim();
    if trimmed.is_empty() || find_ollama_binary(app).is_none() {
        return Ok(false);
    }

    ensure_ollama_server_running(app, project_id)?;

    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(|e| format!("Errore client HTTP: {e}"))?;

    let resp = client
        .post(format!("http://{OLLAMA_HOST}/api/show"))
        .json(&serde_json::json!({ "model": trimmed }))
        .send()
        .map_err(|e| format!("Errore verifica capacità modello: {e}"))?;

    if !resp.status().is_success() {
        return Ok(false);
    }

    let info = resp
        .json::<OllamaShowResponse>()
        .map_err(|e| format!("Errore parsing capacità modello: {e}"))?;

    let supports = info
        .capabilities
        .unwrap_or_default()
        .into_iter()
        .any(|c| c.eq_ignore_ascii_case("thinking"));

    eprintln!("[LocalAI] Modello {trimmed} supporta thinking: {supports}");
    Ok(supports)
}

pub fn run_inference(
    app: &AppHandle,
    model_name: &str,
    prompt: &str,
    think: Option<bool>,
    system: Option<String>,
    project_id: &str,
) -> Result<String, String> {
    let trimmed = model_name.trim();
    if trimmed.is_empty() {
        return Err("Nessun modello locale configurato sul blocco.".to_string());
    }

    ensure_ollama_server_running(app, project_id)?;

    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(300))
        .build()
        .map_err(|e| format!("Errore client HTTP: {e}"))?;

    let think_enabled = think.unwrap_or(false);
    let system_prompt = system.unwrap_or_default().trim().to_string();
    let generate_url = format!("http://{OLLAMA_HOST}/api/generate");

    let mut body_with_think = serde_json::json!({
        "model": trimmed,
        "prompt": prompt,
        "stream": true,
        "think": think_enabled
    });
    if !system_prompt.is_empty() {
        body_with_think["system"] = serde_json::Value::String(system_prompt.clone());
    }

    let mut resp = client
        .post(&generate_url)
        .json(&body_with_think)
        .send()
        .map_err(|e| format!("Errore esecuzione inferenza locale: {e}"))?;

    if resp.status() == reqwest::StatusCode::BAD_REQUEST {
        let body = resp.text().unwrap_or_default();
        if body.to_lowercase().contains("think") {
            let mut body_no_think = serde_json::json!({
                "model": trimmed,
                "prompt": prompt,
                "stream": true
            });
            if !system_prompt.is_empty() {
                body_no_think["system"] = serde_json::Value::String(system_prompt.clone());
            }
            resp = client
                .post(&generate_url)
                .json(&body_no_think)
                .send()
                .map_err(|e| format!("Errore esecuzione inferenza locale: {e}"))?;
        } else {
            return Err(format!("Inferenza Ollama fallita (HTTP 400): {body}"));
        }
    }

    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().unwrap_or_default();
        return Err(format!("Inferenza Ollama fallita (HTTP {status}): {body}"));
    }

    let reader = BufReader::new(resp);
    let mut full_response = String::new();
    let mut full_thinking = String::new();
    let mut last_emit = Instant::now();

    for line_res in reader.lines() {
        let line = line_res.map_err(|e| format!("Errore lettura stream Ollama: {e}"))?;
        let trimmed_line = line.trim();
        if trimmed_line.is_empty() {
            continue;
        }
        let chunk: OllamaGenerateResponse = match serde_json::from_str(trimmed_line) {
            Ok(c) => c,
            Err(_) => continue,
        };
        if let Some(err) = chunk.error {
            return Err(err);
        }
        if let Some(t) = chunk.thinking {
            full_thinking.push_str(&t);
        }
        if let Some(r) = chunk.response {
            full_response.push_str(&r);
        }

        let is_done = chunk.done.unwrap_or(false);
        if is_done || last_emit.elapsed() >= Duration::from_millis(80) {
            let _ = app.emit(
                "chat:stream",
                serde_json::json!({
                    "thinking": full_thinking,
                    "response": full_response
                }),
            );
            last_emit = Instant::now();
        }
        if is_done {
            break;
        }
    }

    if full_thinking.trim().is_empty() {
        Ok(full_response)
    } else {
        Ok(format!("<think>{full_thinking}</think>\n{full_response}"))
    }
}
