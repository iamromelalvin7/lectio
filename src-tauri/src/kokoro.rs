//! Kokoro-82M read-aloud voice, run natively with ONNX Runtime on the CPU.
//!
//! The page turns text into Kokoro's phoneme ids (that part is quick and lives in a web worker);
//! this module turns the ids into speech. The installer ships the model (about 90 MB) and the
//! voices chosen while installing (half a MB each); more voices download from Hugging Face into
//! the app's data folder from Settings. An install without the model (Lectio 1.0) downloads it
//! once the same way, so reading aloud works offline either way.

use futures_util::StreamExt;
use ort::session::{builder::GraphOptimizationLevel, RunOptions, Session};
use ort::value::Tensor;
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::ipc::{Channel, Response};
use tauri::{AppHandle, Manager};
use tokio::io::AsyncWriteExt;

const REPO: &str = "https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main";
const MODEL_FILE: &str = "model_quantized.onnx";
const SAMPLE_RATE: u32 = 24_000;
const STYLE: usize = 256;
const MAX_IDS: usize = 510;

static SESSION: Mutex<Option<Session>> = Mutex::new(None);
// The sentence being made, so Stop (or reading from somewhere else) can end it at once.
static RUNNING: Mutex<Option<Arc<RunOptions>>> = Mutex::new(None);
static ENV: std::sync::OnceLock<Result<ort::environment::Environment, String>> = std::sync::OnceLock::new();
static DOWNLOAD: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    loaded: u64,
    total: u64,
}

fn dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("kokoro");
    std::fs::create_dir_all(dir.join("voices")).map_err(|e| format!("Couldn't create the voice folder: {e}"))?;
    Ok(dir)
}

/// The copy that came with the installer, if this install has one.
fn bundled(app: &AppHandle) -> Option<PathBuf> {
    let dir = app.path().resource_dir().ok()?.join("kokoro");
    dir.join(MODEL_FILE).exists().then_some(dir)
}

/// Where the model is, and whether it came with the installer.
fn model_path(app: &AppHandle) -> Result<(PathBuf, bool), String> {
    match bundled(app) {
        Some(dir) => Ok((dir.join(MODEL_FILE), true)),
        None => Ok((dir(app)?.join(MODEL_FILE), false)),
    }
}

fn valid_voice(voice: &str) -> bool {
    !voice.is_empty() && voice.len() < 32 && voice.chars().all(|c| c.is_ascii_lowercase() || c == '_')
}

fn offline() -> String {
    "Couldn't download the Kokoro voice. Check your internet connection; it's needed once, for about 90 MB.".into()
}

/// Downloads to a temporary name first, so a broken download never looks finished.
async fn fetch(url: &str, to: &Path, on_progress: Option<&Channel<Progress>>) -> Result<(), String> {
    let response = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(15))
        .build()
        .map_err(|e| e.to_string())?
        .get(url)
        .send()
        .await
        .map_err(|_| offline())?;
    if !response.status().is_success() {
        return Err(format!("Couldn't download the Kokoro voice (error {}).", response.status().as_u16()));
    }
    let total = response.content_length().unwrap_or(0);
    let part = to.with_extension("part");
    let mut file = tokio::fs::File::create(&part).await.map_err(|e| e.to_string())?;
    let mut stream = response.bytes_stream();
    let mut loaded = 0u64;
    let mut last = 0u64;
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|_| offline())?;
        file.write_all(&chunk).await.map_err(|e| format!("Couldn't save the voice: {e}"))?;
        loaded += chunk.len() as u64;
        if let Some(channel) = on_progress {
            if loaded - last > 512 * 1024 || loaded == total {
                last = loaded;
                let _ = channel.send(Progress { loaded, total });
            }
        }
    }
    file.flush().await.map_err(|e| e.to_string())?;
    drop(file);
    tokio::fs::rename(&part, to).await.map_err(|e| e.to_string())
}

async fn ensure_voice(app: &AppHandle, voice: &str) -> Result<PathBuf, String> {
    if let Some(path) = bundled(app).map(|dir| dir.join("voices").join(format!("{voice}.bin"))) {
        if path.exists() {
            return Ok(path);
        }
    }
    let path = dir(app)?.join("voices").join(format!("{voice}.bin"));
    if !path.exists() {
        fetch(&format!("{REPO}/voices/{voice}.bin"), &path, None).await?;
    }
    Ok(path)
}

/// "built-in" (came with the installer), "downloaded", or "missing".
/// Where a voice file is installed: with the app (chosen in the installer), or downloaded.
fn voice_files(app: &AppHandle, voice: &str) -> Vec<PathBuf> {
    let name = format!("{voice}.bin");
    let mut out = Vec::new();
    if let Ok(dir) = app.path().resource_dir() {
        out.push(dir.join("kokoro").join("voices").join(&name));
    }
    if let Ok(dir) = dir(app) {
        out.push(dir.join("voices").join(&name));
    }
    out
}

#[derive(Serialize)]
pub struct InstalledVoice {
    id: String,
    /// "built-in" (installed with Lectio) or "downloaded".
    source: &'static str,
}

/// The Kokoro voices on this computer.
#[tauri::command]
pub fn kokoro_voices(app: AppHandle) -> Result<Vec<InstalledVoice>, String> {
    let mut out: Vec<InstalledVoice> = Vec::new();
    let mut dirs = Vec::new();
    if let Ok(dir) = app.path().resource_dir() {
        dirs.push((dir.join("kokoro").join("voices"), "built-in"));
    }
    dirs.push((dir(&app)?.join("voices"), "downloaded"));
    for (folder, source) in dirs {
        let Ok(entries) = std::fs::read_dir(&folder) else { continue };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) != Some("bin") {
                continue;
            }
            let Some(id) = path.file_stem().and_then(|s| s.to_str()) else { continue };
            if valid_voice(id) && !out.iter().any(|v| v.id == id) {
                out.push(InstalledVoice { id: id.to_string(), source });
            }
        }
    }
    Ok(out)
}

#[tauri::command]
pub async fn kokoro_download_voice(app: AppHandle, voice: String) -> Result<(), String> {
    if !valid_voice(&voice) {
        return Err("That isn't a Kokoro voice.".into());
    }
    ensure_voice(&app, &voice).await.map(|_| ())
}

#[tauri::command]
pub fn kokoro_remove_voice(app: AppHandle, voice: String) -> Result<(), String> {
    if !valid_voice(&voice) {
        return Err("That isn't a Kokoro voice.".into());
    }
    for path in voice_files(&app, &voice) {
        if path.exists() {
            std::fs::remove_file(&path).map_err(|e| format!("Couldn't remove the voice: {e}"))?;
        }
    }
    Ok(())
}

#[tauri::command]
pub fn kokoro_status(app: AppHandle) -> Result<&'static str, String> {
    let (model, bundled) = model_path(&app)?;
    Ok(if bundled { "built-in" } else if model.exists() { "downloaded" } else { "missing" })
}

/// Downloads the model if needed (reporting progress) and loads it, ready to speak.
#[tauri::command]
pub async fn kokoro_prepare(app: AppHandle, voice: String, on_progress: Channel<Progress>) -> Result<(), String> {
    let (model, bundled) = model_path(&app)?;
    {
        let _one_at_a_time = DOWNLOAD.lock().await;
        if !model.exists() {
            fetch(&format!("{REPO}/onnx/{MODEL_FILE}"), &model, Some(&on_progress)).await?;
        }
    }
    if valid_voice(&voice) {
        ensure_voice(&app, &voice).await?;
    }
    tauri::async_runtime::spawn_blocking(move || load(&model, bundled))
        .await
        .map_err(|e| e.to_string())?
}

fn load(model: &Path, bundled: bool) -> Result<(), String> {
    let mut session = SESSION.lock().map_err(|_| "The Kokoro voice stopped working. Restart Lectio.".to_string())?;
    if session.is_some() {
        return Ok(());
    }
    // Leave half the cores for the rest of the computer.
    let threads = std::thread::available_parallelism().map(|n| n.get() / 2).unwrap_or(2).clamp(1, 8);
    let built = (|| -> Result<Session, String> {
        let env = ENV.get_or_init(|| ort::init().with_name("lectio").build().map_err(|e| e.to_string()));
        let env = env.as_ref().map_err(Clone::clone)?;
        let mut builder = Session::builder(env)
            .map_err(|e| e.to_string())?
            .with_optimization_level(GraphOptimizationLevel::Level3)
            .map_err(|e| e.to_string())?
            .with_intra_threads(threads)
            .map_err(|e| e.to_string())?;
        builder.commit_from_file(model).map_err(|e| e.to_string())
    })();
    match built {
        Ok(s) => {
            *session = Some(s);
            Ok(())
        }
        Err(e) if bundled => Err(format!("The Kokoro voice couldn't start ({e}). Reinstall Lectio to repair it.")),
        Err(e) => {
            // A damaged download: remove it so the next try downloads it again.
            let _ = std::fs::remove_file(model);
            Err(format!("The Kokoro voice couldn't start ({e}). Try again to download it afresh."))
        }
    }
}

fn read_style(voice: &Path, ids: usize) -> Result<Vec<f32>, String> {
    let bytes = std::fs::read(voice).map_err(|e| format!("Couldn't read the voice: {e}"))?;
    let floats: Vec<f32> = bytes.chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect();
    // Each voice holds one style vector per input length.
    let rows = floats.len() / STYLE;
    let row = ids.saturating_sub(2).min(rows.saturating_sub(1));
    Ok(floats[row * STYLE..(row + 1) * STYLE].to_vec())
}

fn speak(pieces: Vec<Vec<i64>>, voice: &Path, speed: f32) -> Result<Vec<f32>, String> {
    let mut guard = SESSION.lock().map_err(|_| "The Kokoro voice stopped working. Restart Lectio.".to_string())?;
    let session = guard.as_mut().ok_or("The Kokoro voice isn't loaded yet.")?;
    let mut samples = Vec::new();
    for mut ids in pieces {
        ids.truncate(MAX_IDS);
        if ids.len() < 3 {
            continue;
        }
        let style = read_style(voice, ids.len())?;
        let n = ids.len();
        let inputs = ort::inputs![
            "input_ids" => Tensor::from_array(([1usize, n], ids)).map_err(|e| e.to_string())?,
            "style" => Tensor::from_array(([1usize, STYLE], style)).map_err(|e| e.to_string())?,
            "speed" => Tensor::from_array(([1usize], vec![speed])).map_err(|e| e.to_string())?,
        ];
        let options = Arc::new(RunOptions::new().map_err(|e| e.to_string())?);
        *RUNNING.lock().map_err(|_| "The Kokoro voice stopped working. Restart Lectio.".to_string())? = Some(options.clone());
        let run = session.run_with_options(inputs, &options);
        let cancelled = RUNNING.lock().map(|mut r| r.take().is_none()).unwrap_or(false);
        if cancelled {
            return Err(CANCELLED.into());
        }
        let outputs = run.map_err(|e| format!("Kokoro couldn't read this: {e}"))?;
        let (_, wave) = outputs["waveform"].try_extract_tensor::<f32>().map_err(|e| e.to_string())?;
        samples.extend_from_slice(wave);
        // A short breath between the pieces of a long sentence.
        samples.extend(std::iter::repeat(0.0).take(SAMPLE_RATE as usize / 12));
    }
    Ok(samples)
}

fn wav(samples: &[f32]) -> Vec<u8> {
    let data = (samples.len() * 2) as u32;
    let mut out = Vec::with_capacity(44 + data as usize);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&(36 + data).to_le_bytes());
    out.extend_from_slice(b"WAVEfmt ");
    out.extend_from_slice(&16u32.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes()); // PCM
    out.extend_from_slice(&1u16.to_le_bytes()); // mono
    out.extend_from_slice(&SAMPLE_RATE.to_le_bytes());
    out.extend_from_slice(&(SAMPLE_RATE * 2).to_le_bytes());
    out.extend_from_slice(&2u16.to_le_bytes());
    out.extend_from_slice(&16u16.to_le_bytes());
    out.extend_from_slice(b"data");
    out.extend_from_slice(&data.to_le_bytes());
    for s in samples {
        out.extend_from_slice(&((s.clamp(-1.0, 1.0) * 32767.0) as i16).to_le_bytes());
    }
    out
}

const CANCELLED: &str = "cancelled";

/// Ends the sentence being made, if any; its kokoro_speak call returns "cancelled".
#[tauri::command]
pub fn kokoro_cancel() {
    if let Some(options) = RUNNING.lock().ok().and_then(|mut r| r.take()) {
        let _ = options.terminate();
    }
}

/// Phoneme ids (one list per piece of the sentence) in, a WAV file out.
#[tauri::command]
pub async fn kokoro_speak(app: AppHandle, pieces: Vec<Vec<i64>>, voice: String, speed: Option<f32>) -> Result<Response, String> {
    if !valid_voice(&voice) {
        return Err("Choose a Kokoro voice first.".into());
    }
    let (model, bundled) = model_path(&app)?;
    if !model.exists() {
        return Err("The Kokoro voice isn't downloaded yet.".into());
    }
    let voice = ensure_voice(&app, &voice).await?;
    let speed = speed.unwrap_or(1.0).clamp(0.5, 2.0);
    let samples = tauri::async_runtime::spawn_blocking(move || {
        load(&model, bundled)?;
        speak(pieces, &voice, speed)
    })
    .await
    .map_err(|e| e.to_string())??;
    Ok(Response::new(wav(&samples)))
}
