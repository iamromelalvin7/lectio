//! Offline dictionary backed by the WordNet 3.1 database files bundled with the app.
//!
//! The index files map each lemma to byte offsets in the matching data file, so a lookup is
//! one hash-map hit plus a seek per sense. The indexes load on first use and stay in memory.

use serde::Serialize;
use std::collections::HashMap;
use std::fs::File;
use std::io::{BufRead, BufReader, Seek, SeekFrom};
use std::path::PathBuf;
use std::sync::{Arc, OnceLock};
use tauri::{AppHandle, Manager};

const PARTS: [(&str, &str); 4] = [("noun", "noun"), ("verb", "verb"), ("adj", "adjective"), ("adv", "adverb")];
const MAX_SENSES: usize = 6;
const MAX_SYNONYMS: usize = 5;

#[derive(Serialize)]
pub struct Definition {
    word: String,
    meanings: Vec<Meaning>,
}

#[derive(Serialize)]
struct Meaning {
    pos: &'static str,
    senses: Vec<Sense>,
}

#[derive(Serialize)]
struct Sense {
    definition: String,
    examples: Vec<String>,
    synonyms: Vec<String>,
}

type Index = HashMap<String, Vec<u64>>;

pub struct WordNet {
    dir: PathBuf,
    indexes: OnceLock<Result<Vec<Index>, String>>,
}

impl WordNet {
    pub fn new(dir: PathBuf) -> Self {
        Self { dir, indexes: OnceLock::new() }
    }

    fn indexes(&self) -> Result<&Vec<Index>, String> {
        self.indexes
            .get_or_init(|| PARTS.iter().map(|(file, _)| load_index(&self.dir.join(format!("index.{file}")))).collect())
            .as_ref()
            .map_err(Clone::clone)
    }

    pub fn define(&self, raw: &str) -> Result<Option<Definition>, String> {
        let query = normalise(raw);
        if query.is_empty() {
            return Ok(None);
        }
        let indexes = self.indexes()?;
        let mut meanings = Vec::new();
        let mut headword = None;

        for (i, (file, label)) in PARTS.iter().enumerate() {
            // The exact form first, then base forms ("running" -> "run", "studies" -> "study").
            let Some((lemma, offsets)) = candidates(&query, file)
                .into_iter()
                .find_map(|c| indexes[i].get(&c).map(|o| (c, o)))
            else {
                continue;
            };
            let mut data = BufReader::new(File::open(self.dir.join(format!("data.{file}"))).map_err(|e| e.to_string())?);
            let senses: Vec<Sense> = offsets
                .iter()
                .take(MAX_SENSES)
                .filter_map(|&offset| read_sense(&mut data, offset, &lemma))
                .collect();
            if senses.is_empty() {
                continue;
            }
            headword.get_or_insert_with(|| lemma.replace('_', " "));
            meanings.push(Meaning { pos: label, senses });
        }

        Ok(headword.map(|word| Definition { word, meanings }))
    }
}

/// Lowercase, trim punctuation and quotes, and use WordNet's underscores for spaces.
fn normalise(raw: &str) -> String {
    raw.trim()
        .replace(['\u{2019}', '\u{2018}'], "'")
        .trim_matches(|c: char| !c.is_alphanumeric())
        .to_lowercase()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join("_")
}

/// WordNet's "morphy" suffix rules (without its irregular-form lists, which this data set lacks).
fn candidates(word: &str, pos: &str) -> Vec<String> {
    let rules: &[(&str, &str)] = match pos {
        "noun" => &[("s", ""), ("ses", "s"), ("xes", "x"), ("zes", "z"), ("ches", "ch"), ("shes", "sh"), ("men", "man"), ("ies", "y")],
        "verb" => &[("s", ""), ("ies", "y"), ("es", "e"), ("es", ""), ("ed", "e"), ("ed", ""), ("ing", "e"), ("ing", "")],
        "adj" => &[("er", ""), ("est", ""), ("er", "e"), ("est", "e")],
        _ => &[],
    };
    let mut out = vec![word.to_string()];
    for (suffix, replacement) in rules {
        if let Some(stem) = word.strip_suffix(suffix) {
            if stem.len() >= 2 {
                let candidate = format!("{stem}{replacement}");
                if !out.contains(&candidate) {
                    out.push(candidate);
                }
            }
        }
    }
    // "stopped" -> "stop", "running" -> "run": undo a doubled final consonant.
    if pos == "verb" || pos == "adj" {
        for suffix in ["ed", "ing", "er", "est"] {
            if let Some(stem) = word.strip_suffix(suffix) {
                let bytes = stem.as_bytes();
                if bytes.len() >= 3 && bytes[bytes.len() - 1] == bytes[bytes.len() - 2] {
                    let candidate = stem[..stem.len() - 1].to_string();
                    if !out.contains(&candidate) {
                        out.push(candidate);
                    }
                }
            }
        }
    }
    out
}

fn load_index(path: &PathBuf) -> Result<Index, String> {
    let file = File::open(path).map_err(|e| format!("The dictionary is missing ({}): {e}", path.display()))?;
    let mut index = HashMap::new();
    for line in BufReader::new(file).lines() {
        let line = line.map_err(|e| e.to_string())?;
        if line.starts_with(' ') {
            continue; // licence header
        }
        // lemma pos synset_cnt p_cnt [ptr_symbol...] sense_cnt tagsense_cnt synset_offset...
        let fields: Vec<&str> = line.split_whitespace().collect();
        let (Some(lemma), Some(synsets), Some(pointers)) = (fields.first(), fields.get(2), fields.get(3)) else {
            continue;
        };
        let (Ok(synsets), Ok(pointers)) = (synsets.parse::<usize>(), pointers.parse::<usize>()) else {
            continue;
        };
        let start = 4 + pointers + 2;
        let offsets = fields.iter().skip(start).take(synsets).filter_map(|o| o.parse().ok()).collect();
        index.insert(lemma.to_string(), offsets);
    }
    Ok(index)
}

/// Reads one synset line: `offset lex type w_cnt word lex_id ... p_cnt ... | gloss`.
fn read_sense(data: &mut BufReader<File>, offset: u64, lemma: &str) -> Option<Sense> {
    data.seek(SeekFrom::Start(offset)).ok()?;
    let mut line = String::new();
    data.read_line(&mut line).ok()?;
    let (head, gloss) = line.split_once(" | ")?;

    let fields: Vec<&str> = head.split_whitespace().collect();
    let words = usize::from_str_radix(fields.get(3)?, 16).ok()?;
    let synonyms = (0..words)
        .filter_map(|i| fields.get(4 + i * 2))
        .map(|w| w.split('(').next().unwrap_or(w)) // adjective markers like "big(a)"
        .filter(|w| !w.eq_ignore_ascii_case(lemma))
        .map(|w| w.replace('_', " "))
        .take(MAX_SYNONYMS)
        .collect();

    let (definition, examples) = split_gloss(gloss.trim());
    Some(Sense { definition, examples, synonyms })
}

/// Glosses read `definition; "example one"; "example two"`.
fn split_gloss(gloss: &str) -> (String, Vec<String>) {
    let (definition, rest) = match gloss.find('"') {
        Some(i) => (&gloss[..i], &gloss[i..]),
        None => (gloss, ""),
    };
    let examples = rest
        .split('"')
        .skip(1)
        .step_by(2)
        .map(str::trim)
        .filter(|e| !e.is_empty())
        .take(2)
        .map(String::from)
        .collect();
    (definition.trim().trim_end_matches(';').trim().to_string(), examples)
}

pub fn init(app: &AppHandle) -> Arc<WordNet> {
    let dir = app
        .path()
        .resource_dir()
        .map(|d| d.join("wordnet"))
        .unwrap_or_else(|_| PathBuf::from("wordnet"));
    Arc::new(WordNet::new(dir))
}

#[tauri::command]
pub async fn define(word: String, wordnet: tauri::State<'_, Arc<WordNet>>) -> Result<Option<Definition>, String> {
    let wordnet = Arc::clone(&wordnet);
    tauri::async_runtime::spawn_blocking(move || wordnet.define(&word))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn wordnet() -> WordNet {
        WordNet::new(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../node_modules/wordnet-db/dict"))
    }

    #[test]
    fn defines_words_and_base_forms() {
        let wn = wordnet();
        let dog = wn.define("Dog").unwrap().expect("dog");
        assert_eq!(dog.word, "dog");
        assert!(dog.meanings[0].senses[0].definition.contains("Canis"));

        assert_eq!(wn.define("running,").unwrap().expect("running").word, "running");
        assert_eq!(wn.define("studies").unwrap().expect("studies").word, "study");
        assert_eq!(wn.define("ubiquitous").unwrap().expect("ubiquitous").meanings[0].pos, "adjective");
        assert_eq!(wn.define("ice cream").unwrap().expect("ice cream").word, "ice cream");
        assert!(wn.define("qwzxv").unwrap().is_none());
    }

    #[test]
    fn splits_examples_from_glosses() {
        let (definition, examples) = split_gloss(r#"move fast; "he ran to the store"; "she runs every morning""#);
        assert_eq!(definition, "move fast");
        assert_eq!(examples, vec!["he ran to the store", "she runs every morning"]);
    }
}
