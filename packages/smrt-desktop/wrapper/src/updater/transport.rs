use std::time::Duration;

use reqwest::{redirect, Client, Response, StatusCode};
use serde_json::Value;
use tauri::Url;

const REQUEST_TIMEOUT: Duration = Duration::from_secs(120);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
const FEED_LIMIT: usize = 1024 * 1024;
const PAYLOAD_LIMIT: usize = 256 * 1024 * 1024;

pub(super) fn https_url(url: &Url) -> bool {
    url.scheme() == "https"
        && url.host().is_some()
        && url.username().is_empty()
        && url.password().is_none()
        && url.fragment().is_none()
}

pub(super) fn client() -> Result<Client, reqwest::Error> {
    // Rustls selects and installs the provider enabled by its crate features
    // when building a configuration. Reqwest's no-provider client uses it.
    if rustls::crypto::CryptoProvider::get_default().is_none() {
        let _ = rustls::ClientConfig::builder();
    }
    Client::builder()
        .user_agent("tauri-plugin-updater/2.14.1")
        .https_only(true)
        .connect_timeout(CONNECT_TIMEOUT)
        .timeout(REQUEST_TIMEOUT)
        .redirect(redirect::Policy::custom(|attempt| {
            if !https_url(attempt.url()) || attempt.previous().len() >= 10 {
                return attempt.error("invalid updater redirect");
            }
            attempt.follow()
        }))
        .build()
}

/// Mirror the pinned updater's URL substitutions before handing the response
/// to its public restore_update parser. The wrapper ships App, NSIS, and Debian installers.
pub(super) fn endpoint(template: &Url, version: &str) -> Result<Url, ()> {
    let (target, installer) = if cfg!(target_os = "windows") {
        ("windows", "nsis")
    } else if cfg!(target_os = "linux") {
        ("linux", "deb")
    } else {
        ("darwin", "app")
    };
    let version = version.replace('+', "%2B");
    let mut expanded = template.as_str().to_owned();
    for (key, value) in [
        ("current_version", version.as_str()),
        ("target", target),
        ("arch", std::env::consts::ARCH),
        ("bundle_type", installer),
    ] {
        expanded = expanded
            .replace(&format!("%7B%7B{key}%7D%7D"), value)
            .replace(&format!("{{{{{key}}}}}"), value);
    }
    Url::parse(&expanded).ok().filter(https_url).ok_or(())
}

async fn read_body(mut response: Response, limit: usize) -> Result<Vec<u8>, ()> {
    if response
        .content_length()
        .is_some_and(|size| size > limit as u64)
    {
        return Err(());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| ())? {
        if chunk.len() > limit - bytes.len() {
            return Err(());
        }
        let needed = bytes.len() + chunk.len();
        if needed > bytes.capacity() {
            let capacity = needed.max(bytes.capacity().saturating_mul(2).min(limit));
            bytes
                .try_reserve_exact(capacity - bytes.len())
                .map_err(|_| ())?;
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

pub(super) async fn feed(client: &Client, endpoint: Url) -> Result<Option<Value>, ()> {
    let response = get(client, endpoint, "application/json").await?;
    parse_feed(response).await
}

async fn parse_feed(response: Response) -> Result<Option<Value>, ()> {
    if response.status() == StatusCode::NO_CONTENT {
        return Ok(None);
    }
    if response.status() != StatusCode::OK {
        return Err(());
    }
    let bytes = read_body(response, FEED_LIMIT).await?;
    serde_json::from_slice(&bytes).map(Some).map_err(|_| ())
}

pub(super) async fn payload(client: &Client, url: Url) -> Result<Vec<u8>, ()> {
    let response = get(client, url, "application/octet-stream").await?;
    if response.status() != StatusCode::OK {
        return Err(());
    }
    read_body(response, PAYLOAD_LIMIT).await
}

async fn get(client: &Client, url: Url, accept: &str) -> Result<Response, ()> {
    if !https_url(&url) {
        return Err(());
    }
    client
        .get(url)
        .header(reqwest::header::ACCEPT, accept)
        .send()
        .await
        .and_then(Response::error_for_status)
        .map_err(|_| ())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::thread;

    #[test]
    fn preserves_upstream_template_expansion_and_https_authority() {
        let template = Url::parse(
            "https://updates.example.org/{{target}}/{{arch}}/{{current_version}}?format={{bundle_type}}",
        )
        .unwrap();
        assert_eq!(
            endpoint(&template, "1.0.0+build.1").unwrap().as_str(),
            format!(
                "https://updates.example.org/{}/{}/1.0.0%2Bbuild.1?format={}",
                if cfg!(target_os = "windows") {
                    "windows"
                } else if cfg!(target_os = "linux") {
                    "linux"
                } else {
                    "darwin"
                },
                std::env::consts::ARCH,
                if cfg!(target_os = "windows") {
                    "nsis"
                } else if cfg!(target_os = "linux") {
                    "deb"
                } else {
                    "app"
                }
            )
        );
        for url in [
            "http://updates.example.org",
            "https://user@updates.example.org",
            "https://updates.example.org/#fragment",
        ] {
            assert!(!https_url(&Url::parse(url).unwrap()));
        }
    }

    async fn response(raw: &'static [u8]) -> Response {
        // Exercise production TLS initialization before using a plain loopback
        // test socket for the framing checks.
        let _tls_client = client().unwrap();
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let addr = listener.local_addr().unwrap();
        thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut request = [0; 1024];
            assert!(stream.read(&mut request).unwrap() > 0);
            stream.write_all(raw).unwrap();
        });
        Client::builder()
            .no_proxy()
            .build()
            .unwrap()
            .get(format!("http://{addr}/"))
            .send()
            .await
            .unwrap()
    }

    #[test]
    fn stops_at_the_byte_limit_for_declared_and_unknown_lengths() {
        tauri::async_runtime::block_on(async {
            let declared = response(b"HTTP/1.1 200 OK\r\nContent-Length: 6\r\n\r\n123456").await;
            assert!(read_body(declared, 5).await.is_err());
            let chunked = b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n3\r\n123\r\n3\r\n456\r\n0\r\n\r\n";
            assert!(read_body(response(chunked).await, 5).await.is_err());
            assert_eq!(
                read_body(response(chunked).await, 6).await.unwrap(),
                b"123456"
            );
        });
    }
    #[test]
    fn accepts_a_no_update_status_and_rejects_partial_and_malformed_feeds() {
        tauri::async_runtime::block_on(async {
            let empty = response(b"HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n").await;
            assert_eq!(parse_feed(empty).await, Ok(None));
            let partial =
                response(b"HTTP/1.1 206 Partial Content\r\nContent-Length: 2\r\n\r\n{}").await;
            assert!(parse_feed(partial).await.is_err());
            let malformed = response(b"HTTP/1.1 200 OK\r\nContent-Length: 1\r\n\r\n{").await;
            assert!(parse_feed(malformed).await.is_err());
        });
    }
}
