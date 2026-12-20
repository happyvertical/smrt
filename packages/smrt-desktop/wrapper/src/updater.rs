//! The native tray owns update checks and consent. Webviews have no updater API.

use std::path::Path;

use rfd::{AsyncMessageDialog, MessageButtons, MessageDialogResult, MessageLevel};
use serde_json::{json, Value};
use tauri::plugin::{Plugin, TauriPlugin};
use tauri::utils::config::Config;
use tauri::{AppHandle, Manager, Url, Wry};
use tauri_plugin_updater::{Update, UpdaterExt};

#[cfg(target_os = "macos")]
#[path = "updater/bundle.rs"]
mod bundle;
#[cfg(any(test, target_os = "linux"))]
#[path = "updater/linux.rs"]
mod linux;
#[path = "updater/transport.rs"]
mod transport;
#[cfg(any(test, target_os = "windows"))]
#[path = "updater/windows.rs"]
mod windows;

use crate::app::{install_update, product_window, show_product_window, Lifecycle, Wrapper};

/// Only a signed, compatible bundle can reach the supervisor drain.
pub(crate) struct VerifiedUpdate {
    #[cfg(not(target_os = "linux"))]
    update: Update,
    #[cfg(not(target_os = "linux"))]
    bytes: Vec<u8>,
    #[cfg(target_os = "linux")]
    package: linux::DebPackage,
}

impl VerifiedUpdate {
    pub(crate) fn install(self) -> tauri_plugin_updater::Result<()> {
        #[cfg(not(target_os = "linux"))]
        return self.update.install(self.bytes);
        #[cfg(target_os = "linux")]
        self.package.install()
    }
}

/// Initialize upstream Rust state without registering its JS command handler,
/// initialization scripts, or other WebView hooks.
pub(crate) struct NativePlugin {
    updater: TauriPlugin<Wry, tauri_plugin_updater::Config>,
    config: Value,
}

impl Plugin<Wry> for NativePlugin {
    fn name(&self) -> &'static str {
        "updater"
    }

    fn initialize(
        &mut self,
        app: &AppHandle,
        _config: Value,
    ) -> Result<(), Box<dyn std::error::Error>> {
        self.updater.initialize(app, self.config.clone())
    }
}

fn updater_settings(config: &Config) -> Option<(&str, Url)> {
    let updater = config.plugins.0.get("updater")?;
    let pubkey = updater.get("pubkey")?.as_str()?.trim();
    let [endpoint] = updater.get("endpoints")?.as_array()?.as_slice() else {
        return None;
    };
    let endpoint = Url::parse(endpoint.as_str()?).ok()?;
    (!pubkey.is_empty() && transport::https_url(&endpoint)).then_some((pubkey, endpoint))
}

fn native_config(config: &Config) -> Option<Value> {
    let (pubkey, endpoint) = updater_settings(config)?;
    // Only the product's key and endpoint cross into the native plugin.
    // Do not forward transport exceptions or the downgrade setting.
    Some(json!({
        "pubkey": pubkey,
        "endpoints": [endpoint.as_str()],
        "requireSignedVersion": true
    }))
}

fn supported_bundle() -> bool {
    #[cfg(target_os = "linux")]
    return matches!(
        tauri::utils::platform::bundle_type(),
        Some(tauri::utils::config::BundleType::Deb)
    );
    #[cfg(not(target_os = "linux"))]
    true
}

pub(crate) fn native_plugin(config: &Config) -> Option<NativePlugin> {
    if !supported_bundle() {
        return None;
    }
    Some(NativePlugin {
        updater: tauri_plugin_updater::Builder::new().build(),
        config: native_config(config)?,
    })
}

pub(crate) fn configured(app: &AppHandle) -> bool {
    supported_bundle() && native_config(app.config()).is_some()
}

async fn find_update(app: &AppHandle, client: &reqwest::Client) -> Result<Option<Update>, ()> {
    let (_, template) = updater_settings(app.config()).ok_or(())?;
    let endpoint = transport::endpoint(&template, &app.package_info().version.to_string())?;
    let Some(release) = transport::feed(client, endpoint).await? else {
        return Ok(None);
    };
    let updater = app
        .updater_builder()
        .version_comparator(|current, release| release.version.cmp_precedence(&current).is_gt());
    // Debian-specific feed keys cannot be confused with AppImage or RPM.
    #[cfg(target_os = "linux")]
    let updater = updater.target(format!("linux-{}-deb", std::env::consts::ARCH));
    let updater = updater.build().map_err(|_| ())?;
    match updater.restore_update(release).map_err(|_| ())? {
        Some(update) if !transport::https_url(&update.download_url) => Err(()),
        update => Ok(update),
    }
}

async fn prepare_update(
    app: &AppHandle,
    client: &reqwest::Client,
    update: Update,
) -> Result<VerifiedUpdate, ()> {
    let bytes = transport::payload(client, update.download_url.clone()).await?;
    #[cfg(target_os = "macos")]
    let product_identity = app.config().identifier.clone();
    #[cfg(any(target_os = "windows", target_os = "linux"))]
    let product_identity = app.config().product_name.clone().ok_or(())?;
    let executable = tauri::utils::platform::current_exe().map_err(|_| ())?;
    tauri::async_runtime::spawn_blocking(move || {
        verify_package(update, bytes, &product_identity, &executable)
    })
    .await
    .map_err(|_| ())?
}

pub(crate) fn verify_package(
    update: Update,
    bytes: Vec<u8>,
    product_identity: &str,
    executable: &Path,
) -> Result<VerifiedUpdate, ()> {
    update.verify(&bytes).map_err(|_| ())?;
    #[cfg(target_os = "windows")]
    {
        let _ = executable;
        windows::verify(
            &bytes,
            &update.signature,
            &update.version,
            product_identity,
            std::env::consts::ARCH,
        )?;
    }
    #[cfg(target_os = "macos")]
    bundle::verify(&bytes, product_identity, &update.version, executable).map_err(|_error| {
        #[cfg(test)]
        eprintln!("updater bundle preflight: {_error}");
    })?;
    #[cfg(target_os = "linux")]
    return linux::DebPackage::prepare(
        &bytes,
        &update.signature,
        &update.current_version,
        &update.version,
        product_identity,
        executable,
    )
    .map(|package| VerifiedUpdate { package });
    #[cfg(not(target_os = "linux"))]
    Ok(VerifiedUpdate { update, bytes })
}

pub(crate) fn begin_verified_update(
    app: &AppHandle,
    verified: VerifiedUpdate,
) -> Option<VerifiedUpdate> {
    // Quit can win before this transition. Installing owns shutdown after it wins.
    app.state::<Wrapper>()
        .transition(Lifecycle::CheckingForUpdate, Lifecycle::InstallingUpdate)
        .then_some(verified)
}

pub(crate) fn check(app: &AppHandle) {
    let wrapper = app.state::<Wrapper>();
    if !configured(app) || !wrapper.transition(Lifecycle::Running, Lifecycle::CheckingForUpdate) {
        return;
    }
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        check_once(&handle).await;
        handle
            .state::<Wrapper>()
            .transition(Lifecycle::CheckingForUpdate, Lifecycle::Running);
    });
}

async fn check_once(app: &AppHandle) {
    let wrapper = app.state::<Wrapper>();
    #[cfg(target_os = "linux")]
    if !linux::tools_available() {
        check_message(app, "Updates require PolicyKit and Debian package tools. Install them or update through your system package manager.", MessageLevel::Error).await;
        return;
    }
    let client = match transport::client() {
        Ok(client) => client,
        Err(_) => {
            check_message(
                app,
                "This installation cannot check for updates.",
                MessageLevel::Error,
            )
            .await;
            return;
        }
    };
    let update = match find_update(app, &client).await {
        Ok(Some(update)) => update,
        Ok(None) => {
            check_message(app, "You’re using the latest version.", MessageLevel::Info).await;
            return;
        }
        _ => {
            check_message(
                app,
                "The update check failed. Try again later.",
                MessageLevel::Error,
            )
            .await;
            return;
        }
    };

    if wrapper.lifecycle() != Lifecycle::CheckingForUpdate {
        return;
    }
    let product = &app.package_info().name;
    let Some(window) = product_window(app) else {
        return;
    };
    show_product_window(app);
    #[cfg(not(target_os = "linux"))]
    let description = format!(
        "{product} {} is available. Install it and restart {product}?",
        update.version
    );
    #[cfg(target_os = "linux")]
    let description = format!(
        "{product} {} is available. Install it with the system package manager and restart {product}? Administrator authorization may be required.", update.version
    );
    let consent = AsyncMessageDialog::new()
        .set_parent(&window)
        .set_title("Install Update")
        .set_description(description)
        .set_buttons(MessageButtons::OkCancelCustom(
            "Install".into(),
            "Cancel".into(),
        ))
        .show()
        .await;
    if consent != MessageDialogResult::Custom("Install".into())
        || wrapper.lifecycle() != Lifecycle::CheckingForUpdate
    {
        return;
    }

    let verified = match prepare_update(app, &client, update).await {
        Ok(verified) => verified,
        Err(_) => {
            check_message(
                app,
                "The update could not be downloaded or verified. Try again later.",
                MessageLevel::Error,
            )
            .await;
            return;
        }
    };

    let Some(verified) = begin_verified_update(app, verified) else {
        return;
    };
    let handle = app.clone();
    let installed =
        tauri::async_runtime::spawn_blocking(move || install_update(&handle, verified)).await;
    match installed {
        Ok(Ok(())) => app.request_restart(),
        failure => {
            let message = match failure {
                Ok(Err(message)) => message,
                _ => "The update was interrupted. Quit and reopen the app.",
            };
            wrapper.transition(Lifecycle::InstallingUpdate, Lifecycle::CheckingForUpdate);
            check_message(app, message, MessageLevel::Error).await;
        }
    }
}

async fn check_message(app: &AppHandle, message: &str, level: MessageLevel) {
    if !matches!(
        app.state::<Wrapper>().lifecycle(),
        Lifecycle::CheckingForUpdate | Lifecycle::RepairRequired
    ) {
        return;
    }
    let Some(window) = product_window(app) else {
        return;
    };
    show_product_window(app);
    AsyncMessageDialog::new()
        .set_parent(&window)
        .set_title("Software Update")
        .set_description(message)
        .set_level(level)
        .show()
        .await;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn native_config_requires_one_https_endpoint_and_a_key() {
        for updater in [
            json!({"pubkey": "product-key"}),
            json!({"endpoints": ["https://updates.example.org/feed.json"]}),
            json!({"pubkey": "", "endpoints": ["https://updates.example.org/feed.json"]}),
            json!({"pubkey": "product-key", "endpoints": []}),
            json!({"pubkey": "product-key", "endpoints": ["http://updates.example.org/feed.json"]}),
            json!({"pubkey": "product-key", "endpoints": ["https://user@updates.example.org/feed.json"]}),
            json!({"pubkey": "product-key", "endpoints": ["https://one.example.org", "https://two.example.org"]}),
        ] {
            let mut config = Config::default();
            config.plugins.0.insert("updater".into(), updater);
            assert!(native_plugin(&config).is_none());
        }
    }

    #[test]
    fn native_config_uses_product_authority_and_ignores_insecure_overrides() {
        let mut config = Config::default();
        config.plugins.0.insert(
            "updater".into(),
            json!({
                "pubkey": "product-key",
                "endpoints": ["https://updates.example.org/feed.json"],
                "dangerousInsecureTransportProtocol": true,
                "dangerousAcceptInvalidCerts": true,
                "dangerousAcceptInvalidHostnames": true,
                "allowDowngrades": true,
                "requireSignedVersion": false
            }),
        );
        assert_eq!(
            native_config(&config),
            Some(json!({
                "pubkey": "product-key",
                "endpoints": ["https://updates.example.org/feed.json"],
                "requireSignedVersion": true
            }))
        );
        assert_eq!(native_plugin(&config).is_some(), supported_bundle());
    }
}
