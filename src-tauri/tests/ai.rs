use serde_json::{json, Value};
use sidetask_core::ai::*;
use std::{collections::HashMap, fs};

fn contract() -> Value {
    serde_json::from_str(include_str!("../../tests/fixtures/ai-contract.json")).unwrap()
}

fn settings(value: &Value) -> AiSettings {
    AiSettings {
        base_url: value["baseUrl"].as_str().unwrap().into(),
        model: value["model"].as_str().unwrap().into(),
        api_key: value["apiKey"].as_str().map(str::to_owned),
        format: value["format"].as_str().unwrap_or_default().into(),
    }
}

fn plain(settings: &AiSettings) -> Value {
    json!({ "baseUrl": settings.base_url, "model": settings.model, "apiKey": settings.api_key, "format": settings.format })
}

fn expect<T>(result: Result<T, String>, case: &Value, check: impl FnOnce(T)) {
    match case["error"].as_str() {
        Some(error) => assert_eq!(result.err().as_deref(), Some(error), "{case}"),
        None => check(result.unwrap_or_else(|error| panic!("{error}: {case}"))),
    }
}

#[test]
fn endpoints_follow_the_shared_contract() {
    for case in contract()["endpoints"].as_array().unwrap() {
        expect(chat_endpoint(case["base"].as_str().unwrap()), case, |url| {
            assert_eq!(url, case["url"].as_str().unwrap(), "{case}")
        });
    }
}

#[test]
fn settings_follow_the_shared_contract() {
    for case in contract()["settings"].as_array().unwrap() {
        let before = settings(&case["before"]);
        expect(before.patch(&case["patch"]), case, |after| {
            assert_eq!(plain(&after), case["after"], "{case}");
            if !case["public"].is_null() {
                assert_eq!(after.public(), case["public"], "{case}");
            }
        });
    }
}

#[test]
fn requests_follow_the_shared_contract() {
    for case in contract()["requests"].as_array().unwrap() {
        expect(
            chat_request(&settings(&case["settings"]), &case["messages"]),
            case,
            |request| {
                assert_eq!(request.url, case["url"].as_str().unwrap(), "{case}");
                assert!(request.headers.ends_with("\r\n"), "{case}");
                let headers: HashMap<&str, &str> = request
                    .headers
                    .trim_end()
                    .split("\r\n")
                    .map(|line| line.split_once(": ").unwrap())
                    .collect();
                assert_eq!(json!(headers), case["headers"], "{case}");
                let body: Value = serde_json::from_slice(&request.body).unwrap();
                assert_eq!(body, case["body"], "{case}");
            },
        );
    }
}

#[test]
fn requests_limit_the_prompt_size() {
    let settings = AiSettings {
        base_url: "http://127.0.0.1:1/v1".into(),
        model: "m".into(),
        api_key: None,
        ..AiSettings::default()
    };
    let message = |length: usize| json!([{ "role": "user", "content": "任".repeat(length) }]);
    assert!(chat_request(&settings, &message(200_000)).is_ok());
    assert_eq!(
        chat_request(&settings, &message(200_001)).err().as_deref(),
        Some("所选范围的任务内容过多，请缩短时间范围。")
    );
}

fn read(body: &[u8], size: usize) -> (Result<String, String>, String, bool, bool) {
    let mut stream = ChatStream::default();
    let (mut streamed, mut thinking) = (String::new(), false);
    for chunk in body.chunks(size) {
        match stream.push(chunk) {
            Ok(update) => {
                streamed.push_str(&update.text);
                thinking |= update.thinking;
            }
            Err(error) => return (Err(error), streamed, thinking, false),
        }
    }
    let done = stream.done();
    (stream.finish(), streamed, thinking, done)
}

#[test]
fn streams_follow_the_shared_contract_in_any_chunking() {
    for case in contract()["streams"].as_array().unwrap() {
        let body = case["body"].as_str().unwrap().as_bytes();
        for size in [body.len().max(1), 1, 7] {
            let (result, streamed, thinking, done) = read(body, size);
            let name = format!("{} ({size} bytes per chunk)", case["name"]);
            expect(result, case, |text| {
                assert_eq!(text, case["text"].as_str().unwrap(), "{name}");
                assert_eq!(streamed, case["streamed"].as_str().unwrap(), "{name}");
                assert_eq!(thinking, case["thinking"].as_bool().unwrap(), "{name}");
                assert_eq!(done, case["done"].as_bool().unwrap(), "{name}");
            });
        }
    }
}

#[test]
fn streams_reject_invalid_text_and_oversized_replies() {
    let mut stream = ChatStream::default();
    assert_eq!(
        stream.push(b"data: {\"choices\":[{\"delta\":{\"content\":\"\xff\"}}]}\n\n"),
        Err("AI 接口返回了无法识别的数据。".into())
    );
    let mut stream = ChatStream::default();
    let chunk = format!(
        "data: {}\n\n",
        json!({ "choices": [{ "delta": { "content": "长".repeat(60_000) } }] })
    );
    assert_eq!(
        stream.push(chunk.as_bytes()).unwrap().text.chars().count(),
        60_000
    );
    assert_eq!(
        stream.push(chunk.as_bytes()),
        Err("AI 返回的内容过长，已停止。".into())
    );
    let mut stream = ChatStream::default();
    let line = vec![b'x'; 1024 * 1024];
    for _ in 0..4 {
        stream.push(&line).unwrap();
    }
    assert_eq!(stream.push(b"x"), Err("AI 接口返回的内容过大。".into()));
}

#[test]
fn http_errors_follow_the_shared_contract() {
    for case in contract()["httpErrors"].as_array().unwrap() {
        let status = case["status"].as_u64().unwrap() as u16;
        let body = case["body"].as_str().unwrap().as_bytes();
        assert_eq!(
            http_error(status, body),
            case["message"].as_str().unwrap(),
            "{case}"
        );
    }
}

fn protect(bytes: &[u8]) -> Result<Vec<u8>, String> {
    Ok(bytes.iter().rev().map(|byte| byte ^ 0x5a).collect())
}

fn unprotect(bytes: &[u8]) -> Result<Vec<u8>, String> {
    Ok(bytes.iter().rev().map(|byte| byte ^ 0x5a).collect())
}

#[test]
fn settings_persist_with_only_a_protected_key() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path();
    assert_eq!(load_settings(path, unprotect), AiSettings::default());
    let saved = AiSettings {
        base_url: "https://api.example.com/v1".into(),
        model: "m1".into(),
        api_key: Some("sk-secret-value".into()),
        format: "1、项目执行\n（1）开源情报".into(),
    };
    save_settings(path, &saved, protect).unwrap();
    let raw = fs::read_to_string(path.join("ai.json")).unwrap();
    assert!(!raw.contains("sk-secret-value"), "{raw}");
    assert!(!path.join("ai.json.tmp").exists());
    assert_eq!(load_settings(path, unprotect), saved);

    // A key protected by another Windows account is dropped; the rest stays.
    let foreign = |_: &[u8]| -> Result<Vec<u8>, String> { Err("其他账户".into()) };
    let keyless = AiSettings {
        api_key: None,
        ..saved.clone()
    };
    assert_eq!(load_settings(path, foreign), keyless);
    save_settings(path, &keyless, protect).unwrap();
    assert_eq!(load_settings(path, unprotect), keyless);

    let failing = |_: &[u8]| -> Result<Vec<u8>, String> { Err("失败".into()) };
    assert_eq!(
        save_settings(path, &saved, failing),
        Err("无法加密保存 API Key。".into())
    );
    assert_eq!(load_settings(path, unprotect), keyless);

    fs::write(
        path.join("ai.json"),
        r#"{"baseUrl":"ftp://x","model":"m2","apiKey":"zz"}"#,
    )
    .unwrap();
    let expected = AiSettings {
        model: "m2".into(),
        ..AiSettings::default()
    };
    assert_eq!(load_settings(path, unprotect), expected);
    fs::write(path.join("ai.json"), "{").unwrap();
    assert_eq!(load_settings(path, unprotect), AiSettings::default());

    let missing = path.join("missing");
    assert_eq!(
        save_settings(&missing, &saved, protect),
        Err("AI 设置保存失败，请检查数据目录是否可写。".into())
    );
}
