//! Read aloud with ElevenLabs voices (optional; Kokoro runs offline in the page).
//!
//! The API key lives in Windows Credential Manager next to the Groq key, and every request is
//! made from Rust, so the page only ever sees the audio.

use serde::Serialize;
use serde_json::{json, Value};
use std::time::Duration;
use tauri::ipc::Response;

const SERVICE: &str = "Lectio";
const ACCOUNT: &str = "elevenlabs-api-key";
const ENDPOINT: &str = "https://api.elevenlabs.io/v1";
// Flash is the fastest model and costs half a credit per character, so the free tier lasts longer.
const MODEL: &str = "eleven_flash_v2_5";
const MAX_TEXT: usize = 2_000;

#[derive(Serialize)]
pub struct ElevenVoice {
    id: String,
    name: String,
    note: String,
}

// Shown when the key may not list voices (a key restricted to text to speech).
const DEFAULT_VOICES: [(&str, &str, &str); 6] = [
    ("21m00Tcm4TlvDq8ikWAM", "Rachel", "American, calm"),
    ("JBFqnCBsd6RMkjVDRZzb", "George", "British, warm"),
    ("onwK4e9ZLuTAKqWW03F9", "Daniel", "British, steady"),
    ("XB0fDUnXU5powFXDhCwa", "Charlotte", "Swedish-English"),
    ("pFZP5JQG7iQjIQuC4Bku", "Lily", "British, gentle"),
    ("nPczCjzI2devNBz1zQrb", "Brian", "American, deep"),
];

fn entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new(SERVICE, ACCOUNT).map_err(|e| format!("Windows Credential Manager is unavailable: {e}"))
}

fn stored_key() -> Result<Option<String>, String> {
    match entry()?.get_password() {
        Ok(key) => Ok(Some(key)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(format!("Couldn't read the saved key: {e}")),
    }
}

fn key() -> Result<String, String> {
    stored_key()?.ok_or_else(|| "Add an ElevenLabs API key in Settings to use its voices.".into())
}

fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .build()
        .map_err(|e| e.to_string())
}

fn offline() -> String {
    "Couldn't reach ElevenLabs. Check your internet connection, or switch to Kokoro, which works offline.".into()
}

struct Failure {
    status: u16,
    code: String,
    message: String,
}

async fn failure(response: reqwest::Response) -> Failure {
    let status = response.status().as_u16();
    let body = response.json::<Value>().await.unwrap_or(Value::Null);
    let detail = &body["detail"];
    Failure {
        status,
        code: detail["status"].as_str().unwrap_or_default().to_string(),
        message: detail["message"].as_str().or(detail.as_str()).unwrap_or_default().to_string(),
    }
}

impl Failure {
    fn explain(&self) -> String {
        match (self.status, self.code.as_str()) {
            (_, "quota_exceeded") => "Your ElevenLabs credits have run out for this month. Switch to Kokoro in the voice menu to keep listening.".into(),
            (_, "missing_permissions") => "This ElevenLabs key isn't allowed to make speech. Create a key with Text to Speech access.".into(),
            (401, _) | (403, _) => "ElevenLabs didn't accept the API key. Open Settings and paste the key again.".into(),
            (429, _) => "ElevenLabs is busy or you've hit its rate limit. Try again in a moment.".into(),
            (s, _) if self.message.is_empty() => format!("ElevenLabs couldn't read this ({s})."),
            (s, _) => format!("ElevenLabs couldn't read this ({s}): {}", self.message),
        }
    }
}

#[tauri::command]
pub fn eleven_key_status() -> Result<bool, String> {
    Ok(stored_key()?.is_some())
}

/// Checks the key before saving it. A key restricted to text to speech can't list voices, but
/// it's still a good key.
#[tauri::command]
pub async fn eleven_set_key(key: String) -> Result<(), String> {
    let key = key.trim().to_string();
    if key.is_empty() {
        return Err("Paste your ElevenLabs API key first.".into());
    }
    let response = client()?
        .get(format!("{ENDPOINT}/voices"))
        .header("xi-api-key", &key)
        .timeout(Duration::from_secs(15))
        .send()
        .await
        .map_err(|_| offline())?;
    if !response.status().is_success() {
        let failed = failure(response).await;
        if failed.code != "missing_permissions" {
            return Err(failed.explain());
        }
    }
    entry()?.set_password(&key).map_err(|e| format!("Couldn't save the key: {e}"))
}

#[tauri::command]
pub fn eleven_clear_key() -> Result<(), String> {
    match entry()?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(format!("Couldn't remove the key: {e}")),
    }
}

fn defaults() -> Vec<ElevenVoice> {
    DEFAULT_VOICES
        .iter()
        .map(|(id, name, note)| ElevenVoice { id: id.to_string(), name: name.to_string(), note: note.to_string() })
        .collect()
}

#[tauri::command]
pub async fn eleven_voices() -> Result<Vec<ElevenVoice>, String> {
    let key = key()?;
    let response = client()?
        .get(format!("{ENDPOINT}/voices"))
        .header("xi-api-key", key)
        .timeout(Duration::from_secs(15))
        .send()
        .await
        .map_err(|_| offline())?;
    if !response.status().is_success() {
        let failed = failure(response).await;
        return if failed.code == "missing_permissions" { Ok(defaults()) } else { Err(failed.explain()) };
    }
    let body: Value = response.json().await.map_err(|e| e.to_string())?;
    let mut voices: Vec<ElevenVoice> = body["voices"]
        .as_array()
        .map(|list| {
            list.iter()
                .filter_map(|v| {
                    let labels = &v["labels"];
                    let note = [labels["accent"].as_str(), labels["descriptive"].as_str().or(labels["description"].as_str())]
                        .into_iter()
                        .flatten()
                        .collect::<Vec<_>>()
                        .join(", ");
                    Some(ElevenVoice {
                        id: v["voice_id"].as_str()?.to_string(),
                        name: v["name"].as_str()?.split(" - ").next().unwrap_or_default().trim().to_string(),
                        note,
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    if voices.is_empty() {
        voices = defaults();
    }
    voices.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(voices)
}

/// One sentence (or a few) as MP3 audio, sent to the page as raw bytes.
#[tauri::command]
pub async fn eleven_speak(text: String, voice: String) -> Result<Response, String> {
    let key = key()?;
    if voice.is_empty() || !voice.chars().all(|c| c.is_ascii_alphanumeric()) {
        return Err("Choose an ElevenLabs voice first.".into());
    }
    let text: String = text.trim().chars().take(MAX_TEXT).collect();
    let response = client()?
        .post(format!("{ENDPOINT}/text-to-speech/{voice}?output_format=mp3_44100_128"))
        .header("xi-api-key", key)
        .json(&json!({ "text": text, "model_id": MODEL }))
        .timeout(Duration::from_secs(30))
        .send()
        .await
        .map_err(|_| offline())?;
    if !response.status().is_success() {
        return Err(failure(response).await.explain());
    }
    let bytes = response.bytes().await.map_err(|_| offline())?;
    Ok(Response::new(bytes.to_vec()))
}
