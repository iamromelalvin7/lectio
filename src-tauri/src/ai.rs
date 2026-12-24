//! "Explain" for selected text, using Groq's OpenAI-compatible chat API.
//!
//! The API key lives in Windows Credential Manager (never in the webview or a plain file), and
//! every request is made from Rust, so the page only ever sees the streamed answer.

use futures_util::StreamExt;
use serde::Serialize;
use serde_json::{json, Value};
use std::time::Duration;
use tauri::ipc::Channel;

const SERVICE: &str = "Lectio";
const ACCOUNT: &str = "groq-api-key";
const ENDPOINT: &str = "https://api.groq.com/openai/v1";
const MODEL: &str = "openai/gpt-oss-120b";
const MAX_SELECTION: usize = 2_000;
const MAX_CONTEXT: usize = 2_500;

#[derive(Clone, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum ExplainEvent {
    Delta { text: String },
    Done,
}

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

fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .build()
        .map_err(|e| e.to_string())
}

fn clip(text: &str, max: usize) -> String {
    let text = text.trim();
    match text.char_indices().nth(max) {
        Some((i, _)) => format!("{}…", &text[..i]),
        None => text.to_string(),
    }
}

fn offline() -> String {
    "Couldn't reach Groq. Check your internet connection and try again.".into()
}

/// Turns a failed response into a sentence the reader can act on.
async fn failure(response: reqwest::Response) -> String {
    let status = response.status().as_u16();
    let wait = response
        .headers()
        .get("retry-after")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse::<f64>().ok());
    let detail = response
        .json::<Value>()
        .await
        .ok()
        .and_then(|v| v["error"]["message"].as_str().map(String::from));
    match status {
        401 | 403 => "Groq didn't accept the API key. Open AI settings in this panel and paste the key again.".into(),
        429 => match wait {
            Some(s) => format!("You've reached Groq's free limit for now. Try again in {} seconds.", s.ceil()),
            None => "You've reached Groq's free limit for now. Try again in a minute.".into(),
        },
        _ => format!("Groq couldn't answer ({status}){}", detail.map(|d| format!(": {d}")).unwrap_or_default()),
    }
}

#[tauri::command]
pub fn ai_key_status() -> Result<bool, String> {
    Ok(stored_key()?.is_some())
}

/// Checks the key against Groq before saving it, so a typo shows up straight away.
#[tauri::command]
pub async fn ai_set_key(key: String) -> Result<(), String> {
    let key = key.trim().to_string();
    if key.is_empty() {
        return Err("Paste your Groq API key first.".into());
    }
    let response = client()?
        .get(format!("{ENDPOINT}/models"))
        .bearer_auth(&key)
        .timeout(Duration::from_secs(15))
        .send()
        .await
        .map_err(|_| offline())?;
    if !response.status().is_success() {
        return Err(failure(response).await);
    }
    entry()?.set_password(&key).map_err(|e| format!("Couldn't save the key: {e}"))
}

#[tauri::command]
pub fn ai_clear_key() -> Result<(), String> {
    match entry()?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(format!("Couldn't remove the key: {e}")),
    }
}

#[tauri::command]
pub async fn explain(text: String, context: String, title: String, on_event: Channel<ExplainEvent>) -> Result<(), String> {
    let key = stored_key()?.ok_or("Add a Groq API key to use Explain.")?;
    let selection = clip(&text, MAX_SELECTION);
    let context = clip(&context, MAX_CONTEXT);

    let system = "You help someone understand what they are reading. Explain the selected text in plain, \
        friendly language, using the surrounding passage and the book's subject to pick the right meaning. \
        For a single word or term, say what it means here. For a sentence or passage, explain the idea and \
        anything that makes it hard to follow. Be accurate and brief: under 150 words, in short paragraphs. \
        Plain text only: no markdown, headings, bullet symbols or preamble.";
    let user = format!(
        "Book: {title}\n\nSurrounding passage:\n\"\"\"\n{context}\n\"\"\"\n\nSelected text to explain:\n\"\"\"\n{selection}\n\"\"\""
    );

    let response = client()?
        .post(format!("{ENDPOINT}/chat/completions"))
        .bearer_auth(key)
        .json(&json!({
            "model": MODEL,
            "stream": true,
            "temperature": 0.3,
            "max_completion_tokens": 700,
            "reasoning_effort": "low",
            "include_reasoning": false,
            "messages": [
                { "role": "system", "content": system },
                { "role": "user", "content": user },
            ],
        }))
        .send()
        .await
        .map_err(|_| offline())?;

    if !response.status().is_success() {
        return Err(failure(response).await);
    }

    // Server-sent events: lines of `data: {json}`, ending with `data: [DONE]`.
    let mut stream = response.bytes_stream();
    let mut buffer = String::new();
    let mut wrote = false;
    'read: while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|_| offline())?;
        buffer.push_str(&String::from_utf8_lossy(&chunk));
        while let Some(end) = buffer.find('\n') {
            let line: String = buffer.drain(..=end).collect();
            let Some(payload) = line.trim().strip_prefix("data:").map(str::trim) else {
                continue;
            };
            if payload == "[DONE]" {
                break 'read;
            }
            let Ok(event) = serde_json::from_str::<Value>(payload) else {
                continue;
            };
            if let Some(message) = event["error"]["message"].as_str() {
                return Err(format!("Groq stopped part-way: {message}"));
            }
            if let Some(text) = event["choices"][0]["delta"]["content"].as_str() {
                if !text.is_empty() {
                    wrote = true;
                    on_event.send(ExplainEvent::Delta { text: text.to_string() }).map_err(|e| e.to_string())?;
                }
            }
        }
    }

    if !wrote {
        return Err("Groq sent back an empty answer. Try selecting a little more text.".into());
    }
    on_event.send(ExplainEvent::Done).map_err(|e| e.to_string())
}
