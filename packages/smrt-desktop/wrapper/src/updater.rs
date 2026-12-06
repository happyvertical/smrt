//! Updater client policy: what the installed wrapper will and will not trust.
//!
//! The wrapper never ships an updater identity of its own. A product opts in by
//! giving `plugins.updater` an HTTPS `endpoints` list and its own minisign
//! `pubkey` (`smrt desktop build` writes both from the product's
//! `updaterEndpoint` / `updaterPublicKey`). With no endpoint, such as a Linux
//! `.deb` build, an unsigned development build or a product that has not
//! configured a feed, the updater is never registered and nothing is fetched.
//!
//! [`UpdaterSettings::from_plugin_config`] is the gate: it refuses a
//! non-HTTPS endpoint, a missing, placeholder or malformed key, and every
//! `dangerous*` / `allowDowngrades` switch, whatever the build profile. The
//! plugin itself only warns about an `http` endpoint in a debug build and
//! authenticates the downloaded bytes against the key; [`check`] and [`fetch`]
//! add the rest: a stale or equal version is not an update, an update whose
//! download is not HTTPS is refused, and no failure (unreachable feed, bad
//! feed, wrong platform, bad signature) can do more than return a
//! [`Failure`]. Nothing here installs: [`Pending::install`] is the only call
//! that does, and it takes bytes that [`fetch`] has already authenticated.
//!
//! The updater is driven from Rust only. No capability grants an `updater:*`
//! permission, so the sidecar's remote origin has no path to it.

use std::time::Duration;

use base64::Engine;
use serde_json::Value;
use tauri::{AppHandle, Runtime, Url};
use tauri_plugin_updater::{Update, UpdaterExt};

/// Written by `smrt desktop build` when a product has no `updaterPublicKey`
/// (`MISSING_UPDATER_KEY_PLACEHOLDER` in `src/builder/constants.ts`). It must
/// never be accepted as a key.
pub const MISSING_KEY_PLACEHOLDER: &str = "PLACEHOLDER-NO-UPDATER-KEY-CONFIGURED";

/// Plugin settings that would weaken the check. A product config that sets any
/// of them is refused rather than honoured.
const FORBIDDEN_KEYS: &[&str] = &[
    "dangerousInsecureTransportProtocol",
    "dangerous-insecure-transport-protocol",
    "dangerousAcceptInvalidCerts",
    "dangerous-accept-invalid-certs",
    "dangerousAcceptInvalidHostnames",
    "dangerous-accept-invalid-hostnames",
    "allowDowngrades",
    "allow-downgrades",
];

const CHECK_TIMEOUT: Duration = Duration::from_secs(20);
const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(600);

/// A validated, enabled updater configuration.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UpdaterSettings {
    pub pubkey: String,
    pub endpoints: Vec<Url>,
}

/// What the product configuration asks for.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum UpdaterMode {
    /// No endpoint is configured: no plugin, no menu entry, no request.
    Disabled,
    Enabled(UpdaterSettings),
    /// The configuration is present but unacceptable. Fixed text, safe to log.
    Rejected(&'static str),
}

impl UpdaterMode {
    /// Read `plugins.updater` of the Tauri config.
    pub fn from_plugin_config(config: Option<&Value>) -> Self {
        let Some(config) = config.and_then(Value::as_object) else {
            return Self::Disabled;
        };
        if FORBIDDEN_KEYS.iter().any(|key| config.contains_key(*key)) {
            return Self::Rejected("updater configuration weakens a safety check");
        }
        let endpoints = match config.get("endpoints") {
            None | Some(Value::Null) => return Self::Disabled,
            Some(Value::Array(items)) if items.is_empty() => return Self::Disabled,
            Some(Value::Array(items)) => items,
            Some(_) => return Self::Rejected("updater endpoints must be a list"),
        };
        let mut urls = Vec::with_capacity(endpoints.len());
        for item in endpoints {
            let Some(url) = item.as_str().and_then(|text| Url::parse(text).ok()) else {
                return Self::Rejected("updater endpoint is not a URL");
            };
            if !is_acceptable_endpoint(&url) {
                return Self::Rejected("updater endpoint must be a plain HTTPS URL");
            }
            urls.push(url);
        }
        let Some(pubkey) = config.get("pubkey").and_then(Value::as_str) else {
            return Self::Rejected("updater public key is missing");
        };
        if !is_minisign_public_key(pubkey) {
            return Self::Rejected("updater public key is a placeholder or not a minisign key");
        }
        Self::Enabled(UpdaterSettings {
            pubkey: pubkey.to_owned(),
            endpoints: urls,
        })
    }
}

fn is_acceptable_endpoint(url: &Url) -> bool {
    url.scheme() == "https"
        && url.host_str().is_some_and(|host| !host.is_empty())
        && url.username().is_empty()
        && url.password().is_none()
        && url.query().is_none()
        && url.fragment().is_none()
}

fn is_minisign_public_key(text: &str) -> bool {
    if text == MISSING_KEY_PLACEHOLDER {
        return false;
    }
    base64::engine::general_purpose::STANDARD
        .decode(text)
        .ok()
        .and_then(|bytes| String::from_utf8(bytes).ok())
        .is_some_and(|decoded| minisign_verify::PublicKey::decode(&decoded).is_ok())
}

/// Why a check or download produced nothing. Fixed text: never a URL, a path
/// or a response body.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Failure {
    /// No endpoint produced a usable feed: unreachable, an error status or a
    /// body that is not a release manifest.
    Unreachable,
    /// The feed answered but is not a release manifest.
    MalformedFeed,
    /// The feed has no entry for this platform.
    NoPlatform,
    /// The update's download is not a plain HTTPS URL.
    InsecureDownload,
    /// The download failed or its signature does not match the configured key.
    Unauthenticated,
    /// Anything else (including an updater that could not be built).
    Other,
}

impl Failure {
    pub fn describe(self) -> &'static str {
        match self {
            Self::Unreachable => "update feed unreachable or unusable",
            Self::MalformedFeed => "update feed malformed",
            Self::NoPlatform => "update feed has no build for this platform",
            Self::InsecureDownload => "update download is not a plain HTTPS URL",
            Self::Unauthenticated => "update download failed or is not signed by the product key",
            Self::Other => "update check failed",
        }
    }
}

fn classify(error: &tauri_plugin_updater::Error) -> Failure {
    use tauri_plugin_updater::Error as E;
    match error {
        E::Reqwest(_) | E::ReleaseNotFound | E::Network(_) => Failure::Unreachable,
        E::Serialization(_) | E::Semver(_) | E::UrlParse(_) => Failure::MalformedFeed,
        E::TargetNotFound(_) | E::TargetsNotFound(_) => Failure::NoPlatform,
        E::Minisign(_) | E::Base64(_) | E::SignatureUtf8(_) => Failure::Unauthenticated,
        _ => Failure::Other,
    }
}

/// The result of asking the feed.
pub enum CheckOutcome {
    /// The feed advertises nothing newer than the running version (a stale or
    /// equal version is this, not an error).
    UpToDate,
    Available(Pending),
    Failed(Failure),
}

/// An advertised update that has not been downloaded.
pub struct Pending {
    update: Box<Update>,
}

/// An update whose bytes the product key has authenticated.
pub struct Authenticated {
    update: Box<Update>,
    bytes: Vec<u8>,
}

impl Pending {
    pub fn version(&self) -> &str {
        &self.update.version
    }
}

/// Ask the configured feed whether a strictly newer, signed build exists.
pub async fn check<R: Runtime>(app: &AppHandle<R>, settings: &UpdaterSettings) -> CheckOutcome {
    check_with(app, settings, None, true).await
}

/// [`check`] with the platform key and the HTTPS-download requirement
/// explicit. Only tests pass anything but `(None, true)`: they serve the
/// feed and the artifact from loopback `http`.
async fn check_with<R: Runtime>(
    app: &AppHandle<R>,
    settings: &UpdaterSettings,
    build_target: Option<&str>,
    require_https_download: bool,
) -> CheckOutcome {
    let mut builder = app.updater_builder().timeout(CHECK_TIMEOUT);
    if let Some(target) = build_target {
        builder = builder.target(target);
    }
    // The settings were validated at start; these are the same endpoints.
    let builder = match builder.endpoints(settings.endpoints.clone()) {
        Ok(builder) => builder,
        Err(error) => return CheckOutcome::Failed(classify(&error)),
    };
    let updater = match builder.build() {
        Ok(updater) => updater,
        Err(error) => return CheckOutcome::Failed(classify(&error)),
    };
    match updater.check().await {
        // The plugin's default comparator already requires remote > current.
        Ok(None) => CheckOutcome::UpToDate,
        Ok(Some(mut update)) => {
            if require_https_download
                && (update.download_url.scheme() != "https"
                    || !update.download_url.username().is_empty()
                    || update.download_url.password().is_some())
            {
                return CheckOutcome::Failed(Failure::InsecureDownload);
            }
            update.timeout = Some(DOWNLOAD_TIMEOUT);
            CheckOutcome::Available(Pending {
                update: Box::new(update),
            })
        }
        Err(error) => CheckOutcome::Failed(classify(&error)),
    }
}

/// Download the update and authenticate it against the product key. Nothing is
/// installed; a bad signature returns [`Failure::Unauthenticated`].
pub async fn fetch(pending: Pending) -> Result<Authenticated, Failure> {
    let update = pending.update;
    let bytes =
        update
            .download(|_, _| {}, || {})
            .await
            .map_err(|error| match classify(&error) {
                Failure::Other | Failure::Unreachable => Failure::Unauthenticated,
                other => other,
            })?;
    // `download` verified already; verifying again keeps the install gate
    // independent of that detail.
    update
        .verify(&bytes)
        .map_err(|_| Failure::Unauthenticated)?;
    Ok(Authenticated { update, bytes })
}

impl Authenticated {
    pub fn version(&self) -> &str {
        &self.update.version
    }

    /// Replace the installed app. On Windows the plugin runs the installer and
    /// exits the process; on macOS the caller relaunches.
    pub fn install(self) -> Result<(), Failure> {
        self.update.install(&self.bytes).map_err(|_| Failure::Other)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;
    use std::thread;
    use tauri::test::{mock_builder, mock_context, noop_assets, MockRuntime};

    // Throwaway fixtures made by `scripts/minisign-fixture.mjs` from keys that
    // were generated on the spot and discarded: only public keys and
    // signatures of PAYLOAD are committed. KEY_A is the "product" key; KEY_B
    // is some other key.
    const PAYLOAD: &[u8] = b"smrt-updater-test-payload";
    const KEY_A: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDY0ODhGMzBFMjBGQzcwNzAKUldSd2NQd2dEdk9JWk9BUUdBREtUc0YrR0lwUGd5a1NnTkZMc0NLWmlEdGpqTUNvWXBBOVBxaVkK";
    const SIG_A: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVSd2NQd2dEdk9JWkdFQWxyQUpsd09NUmVHQlJOTHRtenlLREFlVitDbzlDbUV3L0xzb0xma2JaeWZVWlVmaEpiTDNUd0tPUGQrM00wNERNaTRKb2JLQUd5YjZvdFc5QndzPQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzk0MjEzODAzCWZpbGU6cGF5bG9hZC5iaW4KMTRUYmFSdTJsL29yaVBtZVRCOHB0d1BZVlUxVWJHemx5dFpZbmRNSVVFZTZjRC81NFQ0T0M3YmhBVWhpaExhcGk4aFM5aUZ2RytFMmhOclp3Q1BXQ3c9PQo=";
    const SIG_B: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVUM2l0U2t6MDBaaXpjS2hrVjljNFV4MjZTQTkwYms5U0oyVlJSdlZTSWdYNzJpSWEyQ2djL3R0dlhBSEtOT2gva1FSem92WC9aT1phSERha09ReGZ4R01kRkw5VDJtcXc0PQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzk0MjEzODAzCWZpbGU6cGF5bG9hZC5iaW4KK21yemRoZzkrTkkxdTJIMVpBQ1diRFdHcHVxVzhqRnQ5ajh4SStwYWdMSlRmV25iRG1HR3drQVJ5RUplS3B0dXNQWWU0UTJsSWdHb2VHVzMwcCtnQWc9PQo=";
    const KEY_B: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDhCMTk0RENGQTRENDhBRjcKUldUM2l0U2t6MDBaaTNyVUYvcXB3dXNmQUZkU1BsaFdSa2Nkb05yYitqMnRCelNDZ05ZZE9GUkgK";
    const TARGET: &str = "test-target";

    fn config(endpoints: Value, pubkey: &str) -> Value {
        json!({ "endpoints": endpoints, "pubkey": pubkey })
    }

    fn mode(config: Value) -> UpdaterMode {
        UpdaterMode::from_plugin_config(Some(&config))
    }

    // ---- configuration gate ------------------------------------------------

    #[test]
    fn no_endpoint_means_no_updater() {
        assert_eq!(UpdaterMode::from_plugin_config(None), UpdaterMode::Disabled);
        // The Linux .deb overlay: an empty list, whatever the key.
        assert_eq!(mode(config(json!([]), KEY_A)), UpdaterMode::Disabled);
        assert_eq!(
            mode(json!({ "pubkey": MISSING_KEY_PLACEHOLDER })),
            UpdaterMode::Disabled
        );
    }

    #[test]
    fn a_https_endpoint_with_a_minisign_key_is_enabled() {
        let url = "https://releases.consumer.example/desktop/latest.json";
        match mode(config(json!([url]), KEY_A)) {
            UpdaterMode::Enabled(settings) => {
                assert_eq!(settings.pubkey, KEY_A);
                assert_eq!(settings.endpoints.len(), 1);
                assert_eq!(settings.endpoints[0].as_str(), url);
            }
            other => panic!("expected enabled, got {other:?}"),
        }
    }

    #[test]
    fn a_non_https_or_decorated_endpoint_is_rejected() {
        for endpoint in [
            "http://releases.consumer.example/latest.json",
            "http://127.0.0.1:8080/latest.json",
            "ftp://releases.consumer.example/latest.json",
            "file:///tmp/latest.json",
            "https://user:pw@releases.consumer.example/latest.json",
            "https://releases.consumer.example/latest.json?channel=x",
            "https://releases.consumer.example/latest.json#frag",
            "not a url",
        ] {
            assert!(
                matches!(
                    mode(config(json!([endpoint]), KEY_A)),
                    UpdaterMode::Rejected(_)
                ),
                "{endpoint} must be rejected"
            );
        }
        // One bad endpoint poisons the list; so does a non-list.
        assert!(matches!(
            mode(config(
                json!([
                    "https://a.example/latest.json",
                    "http://b.example/latest.json"
                ]),
                KEY_A
            )),
            UpdaterMode::Rejected(_)
        ));
        assert!(matches!(
            mode(config(json!("https://a.example/latest.json"), KEY_A)),
            UpdaterMode::Rejected(_)
        ));
    }

    #[test]
    fn a_missing_placeholder_or_malformed_key_is_rejected() {
        let endpoint = json!(["https://releases.consumer.example/latest.json"]);
        let garbage = base64::engine::general_purpose::STANDARD.encode("not a minisign key");
        for key in [
            MISSING_KEY_PLACEHOLDER,
            "",
            "!!!not base64!!!",
            garbage.as_str(),
        ] {
            assert!(
                matches!(
                    mode(config(endpoint.clone(), key)),
                    UpdaterMode::Rejected(_)
                ),
                "{key:?} must be rejected"
            );
        }
        assert!(matches!(
            mode(json!({ "endpoints": endpoint })),
            UpdaterMode::Rejected(_)
        ));
    }

    #[test]
    fn safety_switches_are_refused_not_honoured() {
        for key in FORBIDDEN_KEYS {
            let mut value = config(json!(["https://releases.consumer.example/l.json"]), KEY_A);
            value[*key] = json!(true);
            assert!(
                matches!(mode(value), UpdaterMode::Rejected(_)),
                "{key} must be refused"
            );
        }
    }

    #[test]
    fn the_wrapper_template_carries_no_endpoint_of_its_own() {
        let template: Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).expect("template parses");
        let updater = template.pointer("/plugins/updater");
        assert_eq!(
            UpdaterMode::from_plugin_config(updater),
            UpdaterMode::Disabled,
            "a consumer must not inherit an SMRT updater endpoint"
        );
    }

    #[test]
    fn no_capability_grants_the_updater_to_a_webview() {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("capabilities");
        let mut seen = 0;
        for entry in std::fs::read_dir(dir).expect("capabilities dir") {
            seen += 1;
            let text = std::fs::read_to_string(entry.expect("entry").path()).expect("read");
            assert!(
                !text.contains("updater"),
                "the updater is driven from Rust only"
            );
        }
        assert!(seen > 0, "the default capability must exist");
        let conf = include_str!("../tauri.conf.json");
        assert!(!conf.contains("updater:"), "no inline updater permission");
    }

    // ---- runtime behaviour against a loopback feed -------------------------

    struct Feed {
        base: String,
        package_hits: Arc<AtomicUsize>,
    }

    /// Serves `GET /latest.json` with `feed` (a closure of the package URL)
    /// and `GET /pkg` with `package`. One connection at a time, closed after
    /// each response; the thread ends with the process.
    fn serve(
        feed: impl Fn(&str) -> (u16, String) + Send + 'static,
        package: &'static [u8],
    ) -> Feed {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
        let base = format!("http://{}", listener.local_addr().expect("addr"));
        let package_hits = Arc::new(AtomicUsize::new(0));
        let hits = package_hits.clone();
        let own = base.clone();
        thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                let mut stream = stream;
                let mut buffer = [0u8; 4096];
                let read = stream.read(&mut buffer).unwrap_or(0);
                let request = String::from_utf8_lossy(&buffer[..read]).into_owned();
                let path = request.split_whitespace().nth(1).unwrap_or("").to_owned();
                let (status, content_type, body): (u16, &str, Vec<u8>) = if path == "/pkg" {
                    hits.fetch_add(1, Ordering::SeqCst);
                    (200, "application/octet-stream", package.to_vec())
                } else {
                    let (status, body) = feed(&format!("{own}/pkg"));
                    (status, "application/json", body.into_bytes())
                };
                let head = format!(
                    "HTTP/1.1 {status} X\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    body.len()
                );
                let _ = stream.write_all(head.as_bytes());
                let _ = stream.write_all(&body);
            }
        });
        Feed { base, package_hits }
    }

    fn manifest(version: &str, platform: &str, signature: &str) -> impl Fn(&str) -> (u16, String) {
        let (version, platform, signature) = (
            version.to_owned(),
            platform.to_owned(),
            signature.to_owned(),
        );
        move |package| {
            (
                200,
                json!({
                    "version": version,
                    "platforms": { platform.clone(): { "url": package, "signature": signature } }
                })
                .to_string(),
            )
        }
    }

    fn app(current: &str, pubkey: &str) -> tauri::App<MockRuntime> {
        let mut context = mock_context(noop_assets());
        context.package_info_mut().version = current.parse().expect("semver");
        context
            .config_mut()
            .plugins
            .0
            .insert("updater".into(), json!({ "pubkey": pubkey }));
        mock_builder()
            .plugin(tauri_plugin_updater::Builder::new().build())
            .build(context)
            .expect("mock app")
    }

    fn settings(endpoint: &str, pubkey: &str) -> UpdaterSettings {
        UpdaterSettings {
            pubkey: pubkey.to_owned(),
            endpoints: vec![Url::parse(&format!("{endpoint}/latest.json")).expect("url")],
        }
    }

    fn run_check(
        current: &str,
        pubkey: &str,
        endpoint: &str,
        require_https_download: bool,
    ) -> CheckOutcome {
        let app = app(current, pubkey);
        tauri::async_runtime::block_on(check_with(
            app.handle(),
            &settings(endpoint, pubkey),
            Some(TARGET),
            require_https_download,
        ))
    }

    fn available(outcome: CheckOutcome) -> Pending {
        match outcome {
            CheckOutcome::Available(pending) => pending,
            CheckOutcome::UpToDate => panic!("expected an update, got up to date"),
            CheckOutcome::Failed(failure) => panic!("expected an update, got {failure:?}"),
        }
    }

    fn failed(outcome: CheckOutcome) -> Failure {
        match outcome {
            CheckOutcome::Failed(failure) => failure,
            CheckOutcome::UpToDate => panic!("expected a failure, got up to date"),
            CheckOutcome::Available(_) => panic!("expected a failure, got an update"),
        }
    }

    #[test]
    fn a_higher_signed_version_is_discovered_and_authenticated() {
        let feed = serve(manifest("2.0.0", TARGET, SIG_A), PAYLOAD);
        let pending = available(run_check("1.0.0", KEY_A, &feed.base, false));
        assert_eq!(pending.version(), "2.0.0");
        let authenticated =
            tauri::async_runtime::block_on(fetch(pending)).expect("signed by the product key");
        assert_eq!(authenticated.version(), "2.0.0");
        // Never installed here: that would replace the test executable.
    }

    #[test]
    fn a_signature_from_another_key_is_refused() {
        let feed = serve(manifest("2.0.0", TARGET, SIG_B), PAYLOAD);
        let pending = available(run_check("1.0.0", KEY_A, &feed.base, false));
        let error = tauri::async_runtime::block_on(fetch(pending)).err();
        assert_eq!(error, Some(Failure::Unauthenticated));
        // The artifact really was downloaded and then refused.
        assert_eq!(feed.package_hits.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn the_right_signature_over_other_bytes_is_refused() {
        let feed = serve(manifest("2.0.0", TARGET, SIG_A), b"tampered-payload");
        let pending = available(run_check("1.0.0", KEY_A, &feed.base, false));
        let error = tauri::async_runtime::block_on(fetch(pending)).err();
        assert_eq!(error, Some(Failure::Unauthenticated));
        // The artifact really was downloaded and then refused.
        assert_eq!(feed.package_hits.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn a_product_key_that_did_not_sign_the_build_refuses_it() {
        // The same feed and artifact, a different product's key.
        let feed = serve(manifest("2.0.0", TARGET, SIG_A), PAYLOAD);
        let pending = available(run_check("1.0.0", KEY_B, &feed.base, false));
        let error = tauri::async_runtime::block_on(fetch(pending)).err();
        assert_eq!(error, Some(Failure::Unauthenticated));
        // The artifact really was downloaded and then refused.
        assert_eq!(feed.package_hits.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn an_equal_or_older_version_is_not_an_update_and_downloads_nothing() {
        for advertised in ["1.0.0", "0.9.0", "1.0.0-rc.1"] {
            let feed = serve(manifest(advertised, TARGET, SIG_A), PAYLOAD);
            let outcome = run_check("1.0.0", KEY_A, &feed.base, false);
            assert!(
                matches!(outcome, CheckOutcome::UpToDate),
                "{advertised} must not update 1.0.0"
            );
            assert_eq!(feed.package_hits.load(Ordering::SeqCst), 0);
        }
    }

    #[test]
    fn a_feed_with_no_build_for_this_platform_is_a_failure_not_an_update() {
        let feed = serve(manifest("2.0.0", "some-other-platform", SIG_A), PAYLOAD);
        assert_eq!(
            failed(run_check("1.0.0", KEY_A, &feed.base, false)),
            Failure::NoPlatform
        );
    }

    #[test]
    fn a_malformed_feed_is_a_failure() {
        for body in ["not json", "{}", "{\"version\":\"nope\",\"platforms\":{}}"] {
            let feed = serve(move |_| (200, body.to_owned()), PAYLOAD);
            let outcome = run_check("1.0.0", KEY_A, &feed.base, false);
            // The plugin folds an unparsable body into "no valid release".
            assert!(
                matches!(
                    failed(outcome),
                    Failure::Unreachable | Failure::MalformedFeed
                ),
                "{body}"
            );
        }
    }

    #[test]
    fn a_server_error_is_a_failure() {
        let feed = serve(|_| (500, "boom".to_owned()), PAYLOAD);
        assert_eq!(
            failed(run_check("1.0.0", KEY_A, &feed.base, false)),
            Failure::Unreachable
        );
    }

    #[test]
    fn an_unreachable_feed_fails_quietly_and_leaves_the_app_running() {
        // A port that was just closed: connection refused.
        let closed = {
            let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
            format!("http://{}", listener.local_addr().expect("addr"))
        };
        let app = app("1.0.0", KEY_A);
        let outcome = tauri::async_runtime::block_on(check_with(
            app.handle(),
            &settings(&closed, KEY_A),
            Some(TARGET),
            false,
        ));
        assert_eq!(failed(outcome), Failure::Unreachable);
        // The app handle is still usable: nothing was torn down.
        assert_eq!(app.package_info().version.to_string(), "1.0.0");
    }

    #[test]
    fn an_update_whose_download_is_not_https_is_refused() {
        let feed = serve(manifest("2.0.0", TARGET, SIG_A), PAYLOAD);
        assert_eq!(
            failed(run_check("1.0.0", KEY_A, &feed.base, true)),
            Failure::InsecureDownload
        );
        assert_eq!(feed.package_hits.load(Ordering::SeqCst), 0);
    }
}
