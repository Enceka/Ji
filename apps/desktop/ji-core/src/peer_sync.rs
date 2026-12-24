use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream, UdpSocket};
use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use rand::Rng;
use serde_json::json;

use crate::crypto::{EncryptedSyncPackage, decrypt_envelope, encrypt_envelope, is_encrypted_payload};
use crate::models::{MergeResult, SyncEnvelope};
use crate::remote::RemoteError;
use crate::sqlite_store::SqliteStore;

pub const DEFAULT_PEER_SYNC_PORT: u16 = 17820;
const MAX_BODY_BYTES: usize = 32 * 1024 * 1024;

pub fn generate_pair_code() -> String {
    let n: u32 = rand::thread_rng().gen_range(100_000..1_000_000);
    format!("{n:06}")
}

pub fn detect_lan_ip() -> String {
    if let Ok(sock) = UdpSocket::bind("0.0.0.0:0") {
        if sock.connect("8.8.8.8:80").is_ok() {
            if let Ok(addr) = sock.local_addr() {
                let ip = addr.ip().to_string();
                if !ip.starts_with("127.") && ip != "0.0.0.0" {
                    return ip;
                }
            }
        }
    }
    "127.0.0.1".to_string()
}

fn constant_time_eq(a: &str, b: &str) -> bool {
    let ab = a.as_bytes();
    let bb = b.as_bytes();
    if ab.len() != bb.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in ab.iter().zip(bb.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn normalize_peer_base(raw: &str) -> Result<String, RemoteError> {
    let trimmed = raw.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return Err(RemoteError::Message("请填写对方设备地址（如 http://192.168.1.8:17820）".into()));
    }
    if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        Ok(trimmed.to_string())
    } else {
        Ok(format!("http://{trimmed}"))
    }
}

pub struct PeerSyncServerHandle {
    pub port: u16,
    pub lan_url: String,
    pub pair_code: String,
    running: Arc<AtomicBool>,
}

impl PeerSyncServerHandle {
    pub fn start(
        db_path: PathBuf,
        preferred_port: u16,
        pair_code: String,
        passphrase: String,
        on_merged: Option<Arc<dyn Fn(MergeResult) + Send + Sync>>,
    ) -> Result<Self, RemoteError> {
        let listener = if preferred_port != 0 {
            TcpListener::bind(("0.0.0.0", preferred_port))
                .or_else(|_| TcpListener::bind(("0.0.0.0", 0)))
        } else {
            TcpListener::bind(("0.0.0.0", 0))
        }
        .map_err(|e| RemoteError::Message(format!("启动局域网服务失败：{e}")))?;

        let port = listener
            .local_addr()
            .map_err(|e| RemoteError::Message(format!("读取监听端口失败：{e}")))?
            .port();
        listener
            .set_nonblocking(true)
            .map_err(|e| RemoteError::Message(format!("配置监听失败：{e}")))?;

        let lan_ip = detect_lan_ip();
        let lan_url = format!("http://{lan_ip}:{port}");
        let running = Arc::new(AtomicBool::new(true));
        let running_worker = running.clone();
        let expected_code = pair_code.trim().to_string();
        let pass = passphrase.trim().to_string();

        std::thread::spawn(move || {
            while running_worker.load(Ordering::Relaxed) {
                match listener.accept() {
                    Ok((stream, _addr)) => {
                        let _ = stream.set_nonblocking(false);
                        let _ = stream.set_read_timeout(Some(Duration::from_secs(30)));
                        let _ = stream.set_write_timeout(Some(Duration::from_secs(30)));
                        handle_connection(stream, &db_path, &expected_code, &pass, on_merged.as_deref());
                    }
                    Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                        std::thread::sleep(Duration::from_millis(50));
                    }
                    Err(_) => {
                        std::thread::sleep(Duration::from_millis(100));
                    }
                }
            }
        });

        Ok(Self {
            port,
            lan_url,
            pair_code,
            running,
        })
    }

    pub fn stop(&self) {
        self.running.store(false, Ordering::Relaxed);
    }
}

impl Drop for PeerSyncServerHandle {
    fn drop(&mut self) {
        self.stop();
    }
}

fn write_http_response(stream: &mut TcpStream, status_line: &str, body: &str) {
    let bytes = body.as_bytes();
    let header = format!(
        "HTTP/1.1 {status_line}\r\n\
         Content-Type: application/json; charset=utf-8\r\n\
         Content-Length: {}\r\n\
         Access-Control-Allow-Origin: *\r\n\
         Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n\
         Access-Control-Allow-Headers: Content-Type, X-Ji-Pair-Code\r\n\
         Connection: close\r\n\r\n",
        bytes.len()
    );
    let _ = stream.write_all(header.as_bytes());
    let _ = stream.write_all(bytes);
    let _ = stream.flush();
}

fn read_http_request(stream: &mut TcpStream) -> Option<(String, String, Vec<(String, String)>, Vec<u8>)> {
    let mut buf = Vec::with_capacity(4096);
    let mut chunk = [0u8; 4096];
    let header_end;
    loop {
        let n = stream.read(&mut chunk).ok()?;
        if n == 0 {
            return None;
        }
        buf.extend_from_slice(&chunk[..n]);
        if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            header_end = pos + 4;
            break;
        }
        if buf.len() > 64 * 1024 {
            return None;
        }
    }

    let head_str = std::str::from_utf8(&buf[..header_end - 4]).ok()?;
    let mut lines = head_str.split("\r\n");
    let req_line = lines.next()?;
    let mut parts = req_line.split_whitespace();
    let method = parts.next()?.to_uppercase();
    let path = parts.next()?.split('?').next().unwrap_or("/").to_string();

    let mut headers = Vec::new();
    let mut content_length = 0usize;
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            let key = k.trim().to_lowercase();
            let val = v.trim().to_string();
            if key == "content-length" {
                content_length = val.parse().unwrap_or(0);
            }
            headers.push((key, val));
        }
    }
    if content_length > MAX_BODY_BYTES {
        return None;
    }

    let mut body = buf[header_end..].to_vec();
    while body.len() < content_length {
        let remaining = content_length - body.len();
        let to_read = remaining.min(chunk.len());
        let n = stream.read(&mut chunk[..to_read]).ok()?;
        if n == 0 {
            break;
        }
        body.extend_from_slice(&chunk[..n]);
    }
    body.truncate(content_length);
    Some((method, path, headers, body))
}

fn handle_connection(
    mut stream: TcpStream,
    db_path: &PathBuf,
    expected_code: &str,
    passphrase: &str,
    on_merged: Option<&(dyn Fn(MergeResult) + Send + Sync)>,
) {
    let Some((method, path, headers, body)) = read_http_request(&mut stream) else {
        write_http_response(&mut stream, "400 Bad Request", r#"{"error":"无效请求"}"#);
        return;
    };

    if method == "OPTIONS" {
        write_http_response(&mut stream, "204 No Content", "");
        return;
    }

    let got_code = headers
        .iter()
        .find(|(k, _)| k == "x-ji-pair-code")
        .map(|(_, v)| v.as_str())
        .unwrap_or("");
    if !constant_time_eq(got_code, expected_code) {
        write_http_response(&mut stream, "401 Unauthorized", r#"{"error":"配对码不正确"}"#);
        return;
    }

    if method == "GET" && path == "/ji-peer-ping" {
        let resp = json!({
            "ok": true,
            "app": "ji",
            "protocol": "ji-peer-sync-v1",
            "encrypted": !passphrase.is_empty(),
        })
        .to_string();
        write_http_response(&mut stream, "200 OK", &resp);
        return;
    }

    if method == "POST" && path == "/ji-peer-sync" {
        let body_str = match String::from_utf8(body) {
            Ok(s) => s,
            Err(_) => {
                write_http_response(&mut stream, "400 Bad Request", r#"{"error":"请求编码无效"}"#);
                return;
            }
        };

        let incoming: SyncEnvelope = if is_encrypted_payload(body_str.as_bytes()) {
            if passphrase.is_empty() {
                write_http_response(
                    &mut stream,
                    "400 Bad Request",
                    r#"{"error":"对方启用了端到端加密，请在本机填入一致的加密口令"}"#,
                );
                return;
            }
            let pkg: EncryptedSyncPackage = match serde_json::from_str(&body_str) {
                Ok(p) => p,
                Err(_) => {
                    write_http_response(&mut stream, "400 Bad Request", r#"{"error":"加密数据包格式无效"}"#);
                    return;
                }
            };
            match decrypt_envelope(&pkg, passphrase) {
                Ok(env) => env,
                Err(_) => {
                    write_http_response(
                        &mut stream,
                        "400 Bad Request",
                        r#"{"error":"解密失败，请确认两端加密口令一致"}"#,
                    );
                    return;
                }
            }
        } else {
            if !passphrase.is_empty() {
                write_http_response(
                    &mut stream,
                    "400 Bad Request",
                    r#"{"error":"本机已启用加密口令，请对方填入一致口令后再同步"}"#,
                );
                return;
            }
            match serde_json::from_str(&body_str) {
                Ok(env) => env,
                Err(_) => {
                    write_http_response(&mut stream, "400 Bad Request", r#"{"error":"同步数据包格式无效"}"#);
                    return;
                }
            }
        };

        let store = match SqliteStore::open(db_path) {
            Ok(s) => s,
            Err(_) => {
                write_http_response(&mut stream, "500 Internal Server Error", r#"{"error":"本机数据库访问失败"}"#);
                return;
            }
        };

        let merged = match store.merge_sync_envelope(&incoming) {
            Ok(m) => m,
            Err(_) => {
                write_http_response(&mut stream, "500 Internal Server Error", r#"{"error":"合并同步数据失败"}"#);
                return;
            }
        };
        if let Some(cb) = on_merged {
            cb(merged);
        }

        let outbound = match store.export_sync_envelope(None) {
            Ok(e) => e,
            Err(_) => {
                write_http_response(&mut stream, "500 Internal Server Error", r#"{"error":"导出同步数据失败"}"#);
                return;
            }
        };

        let resp_body = if !passphrase.is_empty() {
            match encrypt_envelope(&outbound, passphrase, None, None, None)
                .ok()
                .and_then(|pkg| serde_json::to_string(&pkg).ok())
            {
                Some(enc) => enc,
                None => {
                    write_http_response(&mut stream, "500 Internal Server Error", r#"{"error":"加密响应失败"}"#);
                    return;
                }
            }
        } else {
            match serde_json::to_string(&outbound) {
                Ok(s) => s,
                Err(_) => {
                    write_http_response(&mut stream, "500 Internal Server Error", r#"{"error":"序列化响应失败"}"#);
                    return;
                }
            }
        };

        write_http_response(&mut stream, "200 OK", &resp_body);
        return;
    }

    write_http_response(&mut stream, "404 Not Found", r#"{"error":"接口不存在"}"#);
}

pub struct PeerSyncClient;

impl PeerSyncClient {
    fn make_agent(timeout_sec: u64) -> ureq::Agent {
        ureq::Agent::config_builder()
            .timeout_global(Some(Duration::from_secs(timeout_sec)))
            .http_status_as_error(false)
            .build()
            .into()
    }

    pub fn ping(base_url: &str, pair_code: &str) -> Result<(), RemoteError> {
        let base = normalize_peer_base(base_url)?;
        let code = pair_code.trim();
        if code.is_empty() {
            return Err(RemoteError::Message("请填写 6 位配对码".into()));
        }
        let url = format!("{base}/ji-peer-ping");
        let resp = Self::make_agent(10)
            .get(&url)
            .header("X-Ji-Pair-Code", code)
            .call()
            .map_err(|_| RemoteError::Message("连接失败，请确认两台设备在同一局域网且对方已开启服务".into()))?;
        let status = resp.status().as_u16();
        if status == 401 {
            return Err(RemoteError::Message("配对码不正确，请核对对方屏幕上的 6 位配对码".into()));
        }
        if !(200..300).contains(&status) {
            return Err(RemoteError::Message(format!("连接失败（状态码 {status}）")));
        }
        Ok(())
    }

    pub fn sync_with_peer(
        store: &SqliteStore,
        base_url: &str,
        pair_code: &str,
        passphrase: &str,
    ) -> Result<MergeResult, RemoteError> {
        let base = normalize_peer_base(base_url)?;
        let code = pair_code.trim();
        let pass = passphrase.trim();
        if code.is_empty() {
            return Err(RemoteError::Message("请填写 6 位配对码".into()));
        }

        let local_env = store
            .export_sync_envelope(None)
            .map_err(|e| RemoteError::Message(e.to_string()))?;
        let req_body = if !pass.is_empty() {
            let pkg = encrypt_envelope(&local_env, pass, None, None, None)
                .map_err(|e| RemoteError::Message(e.to_string()))?;
            serde_json::to_string(&pkg).map_err(|e| RemoteError::Message(e.to_string()))?
        } else {
            serde_json::to_string(&local_env).map_err(|e| RemoteError::Message(e.to_string()))?
        };

        let url = format!("{base}/ji-peer-sync");
        let mut resp = Self::make_agent(30)
            .post(&url)
            .header("Content-Type", "application/json")
            .header("X-Ji-Pair-Code", code)
            .send(req_body.as_bytes())
            .map_err(|_| RemoteError::Message("连接失败，请确认两台设备在同一局域网且对方已开启服务".into()))?;

        let status = resp.status().as_u16();
        let resp_text = resp
            .body_mut()
            .read_to_string()
            .map_err(|_| RemoteError::Message("读取对方同步响应失败".into()))?;
        if status == 401 {
            return Err(RemoteError::Message("配对码不正确，请核对对方屏幕上的 6 位配对码".into()));
        }
        if !(200..300).contains(&status) {
            if let Ok(v) = serde_json::from_str::<serde_json::Value>(&resp_text) {
                if let Some(err) = v.get("error").and_then(|e| e.as_str()) {
                    return Err(RemoteError::Message(err.to_string()));
                }
            }
            return Err(RemoteError::Message(format!("同步失败（状态码 {status}）")));
        }

        let remote_env: SyncEnvelope = if is_encrypted_payload(resp_text.as_bytes()) {
            if pass.is_empty() {
                return Err(RemoteError::Message("对方返回了加密数据，请填写一致的加密口令".into()));
            }
            let pkg: EncryptedSyncPackage = serde_json::from_str(&resp_text)
                .map_err(|_| RemoteError::Message("解析加密同步数据失败".into()))?;
            decrypt_envelope(&pkg, pass)
                .map_err(|_| RemoteError::Message("解密对方数据失败，请核对加密口令".into()))?
        } else {
            serde_json::from_str(&resp_text)
                .map_err(|_| RemoteError::Message("解析对方同步数据失败".into()))?
        };

        store
            .merge_sync_envelope(&remote_env)
            .map_err(|e| RemoteError::Message(e.to_string()))
    }
}
