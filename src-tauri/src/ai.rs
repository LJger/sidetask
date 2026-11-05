//! Task summaries through an OpenAI-compatible chat completions endpoint.
//!
//! Settings validation, request construction and response parsing live here
//! so every platform can test them; tests/fixtures/ai-contract.json keeps the
//! browser preview (src/ai.mjs) in step. The desktop shell supplies the HTTP
//! transport and the protection of the stored API key.

use crate::Result;
use serde_json::{json, Map, Value};
use std::{
    fmt::Write as _,
    fs::{self, OpenOptions},
    io::Write,
    path::Path,
};

pub const NOT_CONFIGURED: &str = "请先在设置中填写 AI 接口地址和模型。";
pub const CANCELLED: &str = "已停止生成。";
/// How much of an error response is read for its message.
pub const ERROR_BODY_LIMIT: usize = 64 * 1024;
const EMPTY: &str = "AI 接口没有返回内容。";
const UNREADABLE: &str = "AI 接口返回了无法识别的数据。";
const TOO_LARGE: &str = "AI 接口返回的内容过大。";
const TOO_LONG: &str = "AI 返回的内容过长，已停止。";
const INVALID_URL: &str = "接口地址格式不正确。";
const INVALID_SETTINGS: &str = "AI 设置格式不正确。";
const INVALID_MODEL: &str = "模型名称最多 200 个字符，且不能包含控制字符。";
const INVALID_KEY: &str = "API Key 格式不正确，请粘贴完整的 Key。";
const INVALID_FORMAT: &str = "输出格式最多 4000 个字符，且不能包含控制字符。";
const INVALID_REQUEST: &str = "总结请求格式不正确。";
const SAVE_FAILED: &str = "AI 设置保存失败，请检查数据目录是否可写。";
const SETTINGS_FILE: &str = "ai.json";

/// Bytes kept before a response is known to be a stream.
const MAX_RAW: usize = 4 * 1024 * 1024;
/// Text limits count UTF-16 code units, as the interface does.
const MAX_TEXT: usize = 100_000;
const MAX_PROMPT: usize = 200_000;
const MAX_MESSAGES: usize = 8;

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct AiSettings {
    pub base_url: String,
    pub model: String,
    pub api_key: Option<String>,
    /// The output format summaries follow; empty means the built-in one.
    pub format: String,
}

fn valid_key(key: &str) -> bool {
    !key.is_empty() && key.len() <= 4096 && key.bytes().all(|byte| byte.is_ascii_graphic())
}

impl AiSettings {
    pub fn configured(&self) -> bool {
        !self.base_url.is_empty() && !self.model.is_empty()
    }

    /// The settings as the interface sees them. The key never leaves the backend.
    pub fn public(&self) -> Value {
        let hint = self.api_key.as_deref().map(|key| {
            let characters: Vec<char> = key.chars().collect();
            if characters.len() < 8 {
                "已设置".to_owned()
            } else {
                let tail: String = characters[characters.len() - 4..].iter().collect();
                format!("…{tail}")
            }
        });
        json!({ "baseUrl": self.base_url, "model": self.model, "hasKey": self.api_key.is_some(), "keyHint": hint, "format": self.format })
    }

    pub fn patch(&self, patch: &Value) -> Result<Self> {
        let patch = patch.as_object().ok_or(INVALID_SETTINGS)?;
        let text = |key: &str| -> Result<Option<String>> {
            match patch.get(key) {
                None => Ok(None),
                Some(Value::String(value)) => Ok(Some(value.trim().to_owned())),
                Some(_) => Err(INVALID_SETTINGS.into()),
            }
        };
        let mut next = self.clone();
        if let Some(url) = text("baseUrl")? {
            if !url.is_empty() {
                chat_endpoint(&url)?;
            }
            next.base_url = url.trim_end_matches('/').to_owned();
        }
        if let Some(model) = text("model")? {
            if model.chars().count() > 200 || model.chars().any(char::is_control) {
                return Err(INVALID_MODEL.into());
            }
            next.model = model;
        }
        match patch.get("apiKey") {
            None => {}
            Some(Value::Null) => next.api_key = None,
            Some(Value::String(key)) if valid_key(key.trim()) => {
                next.api_key = Some(key.trim().to_owned());
            }
            Some(Value::String(_)) => return Err(INVALID_KEY.into()),
            Some(_) => return Err(INVALID_SETTINGS.into()),
        }
        match patch.get("format") {
            None => {}
            Some(Value::String(format)) => {
                let format = format.replace("\r\n", "\n").replace('\r', "\n");
                let format = format.trim();
                if format.chars().count() > 4000
                    || format
                        .chars()
                        .any(|c| c.is_control() && c != '\n' && c != '\t')
                {
                    return Err(INVALID_FORMAT.into());
                }
                next.format = format.to_owned();
            }
            Some(_) => return Err(INVALID_SETTINGS.into()),
        }
        Ok(next)
    }
}

/// The chat completions URL for a base address. Both the API root
/// (`https://api.openai.com/v1`) and the complete endpoint are accepted.
pub fn chat_endpoint(base: &str) -> Result<String> {
    let base = base.trim();
    let scheme = ["https://", "http://"]
        .into_iter()
        .find(|scheme| base.to_ascii_lowercase().starts_with(scheme))
        .ok_or("接口地址需以 http:// 或 https:// 开头。")?;
    let url = base.trim_end_matches('/');
    let rest = url.get(scheme.len()..).unwrap_or_default();
    if rest.contains(['?', '#']) {
        return Err("接口地址不能包含 ? 或 #。".into());
    }
    if rest.is_empty()
        || rest.starts_with('/')
        || url.chars().count() > 500
        || url.chars().any(|c| c.is_whitespace() || c.is_control())
    {
        return Err(INVALID_URL.into());
    }
    Ok(if url.to_ascii_lowercase().ends_with("/chat/completions") {
        url.to_owned()
    } else {
        format!("{url}/chat/completions")
    })
}

pub struct ChatRequest {
    pub url: String,
    /// CRLF-terminated header lines.
    pub headers: String,
    pub body: Vec<u8>,
}

pub fn chat_request(settings: &AiSettings, messages: &Value) -> Result<ChatRequest> {
    if !settings.configured() {
        return Err(NOT_CONFIGURED.into());
    }
    let url = chat_endpoint(&settings.base_url)?;
    let list = messages
        .as_array()
        .filter(|list| (1..=MAX_MESSAGES).contains(&list.len()))
        .ok_or(INVALID_REQUEST)?;
    let mut units = 0;
    let mut clean = Vec::with_capacity(list.len());
    for message in list {
        let role = message["role"]
            .as_str()
            .filter(|role| matches!(*role, "system" | "user" | "assistant"))
            .ok_or(INVALID_REQUEST)?;
        let content = message["content"].as_str().ok_or(INVALID_REQUEST)?;
        units += content.encode_utf16().count();
        clean.push(json!({ "role": role, "content": content }));
    }
    if units > MAX_PROMPT {
        return Err("所选范围的任务内容过多，请缩短时间范围。".into());
    }
    let mut headers = String::from("Content-Type: application/json\r\n");
    if let Some(key) = &settings.api_key {
        let _ = write!(headers, "Authorization: Bearer {key}\r\n");
    }
    let body = json!({ "model": settings.model, "messages": clean, "stream": true });
    Ok(ChatRequest {
        url,
        headers,
        body: body.to_string().into_bytes(),
    })
}

/// What one chunk of a response added.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct StreamUpdate {
    pub text: String,
    /// The model began reasoning before writing any text.
    pub thinking: bool,
}

/// Incremental reader for a chat completions response. Streams arrive as
/// server-sent events; a server that ignores `stream: true` answers with one
/// JSON body instead, which is read once the response ends.
#[derive(Default)]
pub struct ChatStream {
    line: Vec<u8>,
    event: Option<Vec<u8>>,
    raw: Vec<u8>,
    streaming: bool,
    done: bool,
    thinking: bool,
    text: String,
    units: usize,
}

impl ChatStream {
    /// Whether the server has signalled the end of the stream.
    pub fn done(&self) -> bool {
        self.done
    }

    pub fn push(&mut self, bytes: &[u8]) -> Result<StreamUpdate> {
        let mut update = StreamUpdate::default();
        if !self.streaming {
            if self.raw.len() + bytes.len() > MAX_RAW {
                return Err(TOO_LARGE.into());
            }
            self.raw.extend_from_slice(bytes);
        }
        for piece in bytes.split_inclusive(|&byte| byte == b'\n') {
            self.line.extend_from_slice(piece);
            if self.line.len() > MAX_RAW {
                return Err(TOO_LARGE.into());
            }
            if piece.ends_with(b"\n") {
                let line = std::mem::take(&mut self.line);
                self.consume(&line, &mut update)?;
            }
        }
        Ok(update)
    }

    /// The complete reply once the response has ended.
    pub fn finish(mut self) -> Result<String> {
        let mut update = StreamUpdate::default();
        let line = std::mem::take(&mut self.line);
        if !line.is_empty() {
            self.consume(&line, &mut update)?;
        }
        self.dispatch(&mut update)?;
        if !self.streaming {
            if self.raw.iter().all(u8::is_ascii_whitespace) {
                return Err(EMPTY.into());
            }
            let value: Value = serde_json::from_slice(&self.raw).map_err(|_| UNREADABLE)?;
            if let Some(message) = error_message(&value) {
                return Err(format!("AI 接口返回错误：{message}"));
            }
            let reply = value["choices"][0]["message"]
                .as_object()
                .ok_or(UNREADABLE)?;
            let content = reply
                .get("content")
                .and_then(Value::as_str)
                .unwrap_or_default();
            self.append(content, &mut update)?;
        }
        let text = self.text.trim();
        if text.is_empty() {
            return Err(EMPTY.into());
        }
        Ok(text.to_owned())
    }

    fn consume(&mut self, line: &[u8], update: &mut StreamUpdate) -> Result<()> {
        let line = line.strip_suffix(b"\n").unwrap_or(line);
        let line = line.strip_suffix(b"\r").unwrap_or(line);
        if line.is_empty() {
            return self.dispatch(update);
        }
        // Comments, event names and ids carry nothing a summary needs.
        let Some(data) = line.strip_prefix(b"data:") else {
            return Ok(());
        };
        let data = data.strip_prefix(b" ").unwrap_or(data);
        if !self.streaming {
            self.streaming = true;
            self.raw = Vec::new();
        }
        match &mut self.event {
            Some(event) => {
                event.push(b'\n');
                event.extend_from_slice(data);
            }
            None => self.event = Some(data.to_vec()),
        }
        if self
            .event
            .as_ref()
            .is_some_and(|event| event.len() > MAX_RAW)
        {
            return Err(TOO_LARGE.into());
        }
        Ok(())
    }

    fn dispatch(&mut self, update: &mut StreamUpdate) -> Result<()> {
        let Some(data) = self.event.take() else {
            return Ok(());
        };
        if self.done || data.iter().all(u8::is_ascii_whitespace) {
            return Ok(());
        }
        if data == b"[DONE]" {
            self.done = true;
            return Ok(());
        }
        let value: Value = serde_json::from_slice(&data).map_err(|_| UNREADABLE)?;
        if let Some(message) = error_message(&value) {
            return Err(format!("AI 接口返回错误：{message}"));
        }
        let delta = &value["choices"][0]["delta"];
        if let Some(content) = delta["content"].as_str() {
            self.append(content, update)?;
        }
        let reasoning = ["reasoning_content", "reasoning"]
            .iter()
            .any(|key| delta[*key].as_str().is_some_and(|text| !text.is_empty()));
        if reasoning && !self.thinking && self.text.is_empty() {
            self.thinking = true;
            update.thinking = true;
        }
        Ok(())
    }

    fn append(&mut self, text: &str, update: &mut StreamUpdate) -> Result<()> {
        self.units += text.encode_utf16().count();
        if self.units > MAX_TEXT {
            return Err(TOO_LONG.into());
        }
        self.text.push_str(text);
        update.text.push_str(text);
        Ok(())
    }
}

/// Collapses whitespace and shortens text to at most `max` characters.
fn clip(text: &str, max: usize) -> String {
    let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
    match text.char_indices().nth(max) {
        Some((end, _)) => format!("{}…", &text[..end]),
        None => text,
    }
}

/// The `error` member OpenAI-compatible servers use to report failures.
fn error_message(value: &Value) -> Option<String> {
    match value.get("error")? {
        Value::Object(error) => {
            let text = clip(
                error
                    .get("message")
                    .and_then(Value::as_str)
                    .unwrap_or_default(),
                300,
            );
            Some(if text.is_empty() {
                "未知错误".into()
            } else {
                text
            })
        }
        Value::String(text) => Some(clip(text, 300)).filter(|text| !text.is_empty()),
        _ => None,
    }
}

/// The message for a response with an unsuccessful HTTP status.
pub fn http_error(status: u16, body: &[u8]) -> String {
    let reason = match status {
        401 | 403 => "API Key 无效或没有访问权限",
        404 => "接口地址或模型不存在，请检查地址是否需要包含 /v1",
        408 | 504 => "AI 接口响应超时",
        413 => "请求内容过多，请缩短时间范围",
        429 => "请求过于频繁或额度不足",
        500..=599 => "AI 服务暂时不可用",
        _ => "AI 接口请求失败",
    };
    let text = String::from_utf8_lossy(body);
    let detail = match serde_json::from_str::<Value>(&text) {
        Ok(value) => error_message(&value).or_else(|| {
            ["message", "detail"]
                .iter()
                .find_map(|key| value.get(*key).and_then(Value::as_str))
                .map(|message| clip(message, 200))
                .filter(|message| !message.is_empty())
        }),
        // A proxy's HTML error page says nothing useful in one line.
        Err(_) if text.trim_start().starts_with('<') => None,
        Err(_) => Some(clip(&text, 200)).filter(|text| !text.is_empty()),
    };
    match detail {
        Some(detail) => format!("{reason}（{status}）：{detail}"),
        None => format!("{reason}（{status}）。"),
    }
}

/// Reads saved settings. A damaged file, or a key protected by another
/// Windows account, falls back field by field instead of blocking startup.
pub fn load_settings(directory: &Path, unprotect: impl Fn(&[u8]) -> Result<Vec<u8>>) -> AiSettings {
    let mut settings = AiSettings::default();
    let Some(value) = fs::read(directory.join(SETTINGS_FILE))
        .ok()
        .and_then(|raw| serde_json::from_slice::<Value>(&raw).ok())
    else {
        return settings;
    };
    for key in ["baseUrl", "model", "format"] {
        let mut patch = Map::new();
        patch.insert(key.into(), value[key].clone());
        if let Ok(next) = settings.patch(&Value::Object(patch)) {
            settings = next;
        }
    }
    settings.api_key = value["apiKey"]
        .as_str()
        .and_then(decode_hex)
        .and_then(|blob| unprotect(&blob).ok())
        .and_then(|key| String::from_utf8(key).ok())
        .filter(|key| valid_key(key));
    settings
}

/// Replaces the saved settings atomically. The key is written only in
/// protected form; backups and exports never include this file.
pub fn save_settings(
    directory: &Path,
    settings: &AiSettings,
    protect: impl Fn(&[u8]) -> Result<Vec<u8>>,
) -> Result<()> {
    let key = match &settings.api_key {
        Some(key) => Some(encode_hex(
            &protect(key.as_bytes()).map_err(|_| "无法加密保存 API Key。")?,
        )),
        None => None,
    };
    let content = json!({ "version": 1, "baseUrl": settings.base_url, "model": settings.model, "apiKey": key, "format": settings.format });
    let file = directory.join(SETTINGS_FILE);
    let temporary = directory.join("ai.json.tmp");
    let operation = || -> std::io::Result<()> {
        let mut output = OpenOptions::new()
            .create(true)
            .truncate(true)
            .write(true)
            .open(&temporary)?;
        serde_json::to_writer_pretty(&mut output, &content)?;
        output.write_all(b"\n")?;
        output.sync_all()?;
        drop(output);
        fs::rename(&temporary, &file)
    };
    if operation().is_err() {
        let _ = fs::remove_file(&temporary);
        return Err(SAVE_FAILED.into());
    }
    Ok(())
}

fn encode_hex(bytes: &[u8]) -> String {
    let mut text = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        let _ = write!(text, "{byte:02x}");
    }
    text
}

fn decode_hex(text: &str) -> Option<Vec<u8>> {
    if !text.len().is_multiple_of(2) || !text.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return None;
    }
    (0..text.len())
        .step_by(2)
        .map(|index| u8::from_str_radix(&text[index..index + 2], 16).ok())
        .collect()
}
