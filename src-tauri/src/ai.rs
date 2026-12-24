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
// Groq's free tier allows a few thousand tokens a minute, so a chapter is sent as at most
// ~20,000 characters (the page sends evenly spaced excerpts of longer chapters).
const MAX_CHAPTER: usize = 22_000;
const MAX_QUESTION: usize = 600;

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
        401 | 403 => "Groq didn't accept the API key. Open Settings and paste the key again.".into(),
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
    stream_chat(system, &user, 700, &on_event).await
}

/// Summarise the chapter you're reading, or answer a question about it, from its text.
#[tauri::command]
pub async fn ask_book(
    mode: String,
    question: Option<String>,
    text: String,
    title: String,
    chapter: String,
    excerpted: bool,
    on_event: Channel<ExplainEvent>,
) -> Result<(), String> {
    let text = clip(&text, MAX_CHAPTER);
    if text.trim().len() < 40 {
        return Err("There isn't enough text on this part of the book to work with. Try a page with more text.".into());
    }
    let note = if excerpted {
        "The chapter is long, so the text below is a set of evenly spaced excerpts from it, in order."
    } else {
        "The text below is the whole chapter."
    };
    let (system, user, max) = if mode == "summary" {
        (
            "You write study summaries of book chapters. Summarise the chapter for someone who is studying it: \
             start with one sentence on what the chapter is about, then the main ideas in the order they appear, \
             each as a short paragraph, then the key terms or formulas worth remembering. Stay faithful to the \
             text and don't add outside material. Under 300 words. Plain text only: no markdown symbols, \
             headings or preamble; separate parts with blank lines.",
            format!("Book: {title}\nChapter: {chapter}\n{note}\n\n\"\"\"\n{text}\n\"\"\""),
            1_000,
        )
    } else {
        let question = clip(question.as_deref().unwrap_or_default(), MAX_QUESTION);
        if question.trim().is_empty() {
            return Err("Type a question first.".into());
        }
        (
            "You answer questions about the chapter someone is reading, using its text. Answer clearly and \
             accurately in plain, friendly language, under 200 words. If the chapter doesn't cover the question, \
             say so in one sentence, then give a brief general answer and say it comes from general knowledge, \
             not the book. Plain text only: no markdown symbols, headings or preamble.",
            format!("Book: {title}\nChapter: {chapter}\n{note}\n\n\"\"\"\n{text}\n\"\"\"\n\nQuestion: {question}"),
            800,
        )
    };
    stream_chat(system, &user, max, &on_event).await
}

/// Sends one chat request and streams the answer to the page as it arrives.
async fn stream_chat(system: &str, user: &str, max_tokens: u32, on_event: &Channel<ExplainEvent>) -> Result<(), String> {
    let key = stored_key()?.ok_or("Add a Groq API key in Settings to use the AI features.")?;
    let response = client()?
        .post(format!("{ENDPOINT}/chat/completions"))
        .bearer_auth(key)
        .json(&json!({
            "model": MODEL,
            "stream": true,
            "temperature": 0.3,
            "max_completion_tokens": max_tokens,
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
        return Err("Groq sent back an empty answer. Try again in a moment.".into());
    }
    on_event.send(ExplainEvent::Done).map_err(|e| e.to_string())
}

/// What the page sends about each book to sort (all of it clipped, so a batch stays small).
#[derive(serde::Deserialize)]
pub struct BookToSort {
    title: String,
    author: String,
    subjects: String,
    contents: String,
    opening: String,
}

#[derive(Serialize, serde::Deserialize, Default)]
pub struct Placement {
    category: String,
    subcategory: String,
}

// A small, quick model is plenty for choosing a shelf; it thinks only briefly ("low").
const SORT_MODEL: &str = "openai/gpt-oss-20b";

/// Sorts a batch of books into the library's categories. `options` has one line per category:
/// "Category: Sub, Sub, …" (the taxonomy and the reader's own folders). One answer per book, in
/// order; an empty category means the model wasn't sure, and the page decides offline.
#[tauri::command]
pub async fn ai_sort_books(books: Vec<BookToSort>, options: Vec<String>) -> Result<Vec<Placement>, String> {
    if books.is_empty() {
        return Ok(Vec::new());
    }
    if books.len() > 12 {
        return Err("Sort at most 12 books at a time.".into());
    }
    let key = stored_key()?.ok_or("Add a Groq API key in Settings to sort with AI.")?;
    let list = options.iter().take(200).map(|line| clip(line, 600)).collect::<Vec<_>>().join("\n");
    let shelf = books
        .iter()
        .enumerate()
        .map(|(i, b)| {
            format!(
                "Book {i}\nTitle: {}\nAuthor: {}\nSubjects: {}\nContents: {}\nOpening: {}",
                clip(&b.title, 200),
                clip(&b.author, 120),
                clip(&b.subjects, 300),
                clip(&b.contents, 900),
                clip(&b.opening, 700)
            )
        })
        .collect::<Vec<_>>()
        .join("\n\n");
    let system = "You sort books into a personal library. Choose exactly one category for each book from the list, by its main subject, and the best subcategory for it. Use a listed subcategory when one fits; otherwise give a short, plain new subcategory name in Title Case. If you can't tell what a book is about, use an empty category. Answer only with JSON: {\"books\":[{\"book\":0,\"category\":\"…\",\"subcategory\":\"…\"}]}, one entry per book, in order.";
    let user = format!("Categories (Category: subcategories):\n{list}\n\nBooks:\n\n{shelf}");
    let response = client()?
        .post(format!("{ENDPOINT}/chat/completions"))
        .bearer_auth(key)
        .timeout(Duration::from_secs(60))
        .json(&json!({
            "model": SORT_MODEL,
            "temperature": 0,
            "max_completion_tokens": 120 * books.len() as u32 + 600,
            "reasoning_effort": "low",
            "include_reasoning": false,
            "response_format": { "type": "json_object" },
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
    let body: Value = response.json().await.map_err(|_| offline())?;
    let content = body["choices"][0]["message"]["content"].as_str().unwrap_or("{}");
    let answer: Value = serde_json::from_str(content).map_err(|_| "Groq's answer wasn't readable.".to_string())?;
    let mut out: Vec<Placement> = (0..books.len()).map(|_| Placement::default()).collect();
    for item in answer["books"].as_array().into_iter().flatten() {
        let Some(i) = item["book"].as_u64().map(|i| i as usize).filter(|i| *i < out.len()) else { continue };
        out[i] = Placement {
            category: clip(item["category"].as_str().unwrap_or(""), 80),
            subcategory: clip(item["subcategory"].as_str().unwrap_or(""), 80),
        };
    }
    Ok(out)
}
