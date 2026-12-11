//! Native material selection. Unsupported platforms and failed effects stay opaque.
use serde::Deserialize;
use tauri::utils::config::Config;

#[derive(Clone, Copy, Debug, Default, Deserialize, Eq, PartialEq)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Preference {
    #[default]
    None,
    Auto,
    Vibrancy,
    Mica,
    Acrylic,
}

impl Preference {
    pub(crate) fn from_config(config: &Config) -> Result<Self, &'static str> {
        parse(
            config
                .plugins
                .0
                .get("smrt-desktop")
                .and_then(|v| v.get("windowMaterial")),
        )
    }
}

fn parse(value: Option<&serde_json::Value>) -> Result<Preference, &'static str> {
    value.map_or(Ok(Preference::None), |v| {
        serde_json::from_value(v.clone()).map_err(|_| "invalid windowMaterial")
    })
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) enum Material {
    None,
    Vibrancy,
    Mica,
    Acrylic,
}

#[derive(Clone, Copy)]
#[allow(
    dead_code,
    reason = "platforms are selected under cfg and tested together"
)]
enum Platform {
    MacOS(u32, u32),
    Windows(u32),
    Unsupported,
}

fn select(preference: Preference, platform: Platform) -> Material {
    match (preference, platform) {
        (Preference::Auto | Preference::Vibrancy, Platform::MacOS(major, minor))
            if major > 10 || (major == 10 && minor >= 14) =>
        {
            Material::Vibrancy
        }
        // Use only the documented DWM system backdrop floor (Windows 11 22H2).
        (Preference::Auto | Preference::Mica, Platform::Windows(build)) if build >= 22621 => {
            Material::Mica
        }
        (Preference::Acrylic, Platform::Windows(build)) if build >= 22621 => Material::Acrylic,
        _ => Material::None,
    }
}

pub(crate) fn available(preference: Preference) -> Material {
    #[cfg(target_os = "macos")]
    let platform = {
        let version = objc2_foundation::NSProcessInfo::processInfo().operatingSystemVersion();
        Platform::MacOS(version.majorVersion as u32, version.minorVersion as u32)
    };
    #[cfg(target_os = "windows")]
    let platform = Platform::Windows(windows_version::OsVersion::current().build);
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let platform = Platform::Unsupported;
    select(preference, platform)
}

/// Unlike Tauri's set_effects, the underlying API reports application failure.
/// The returned material is the capability exposed to the page.
pub(crate) fn apply(window: &tauri::WebviewWindow, material: Material) -> Material {
    #[cfg(target_os = "macos")]
    let result = match material {
        Material::Vibrancy => window_vibrancy::clear_vibrancy(window).and_then(|_| {
            window_vibrancy::apply_vibrancy(
                window,
                window_vibrancy::NSVisualEffectMaterial::UnderWindowBackground,
                Some(window_vibrancy::NSVisualEffectState::FollowsWindowActiveState),
                None,
            )
        }),
        _ => window_vibrancy::clear_vibrancy(window).map(|_| ()),
    };
    #[cfg(target_os = "windows")]
    let result = match material {
        Material::Mica => window_vibrancy::apply_mica(window, None),
        Material::Acrylic => window_vibrancy::apply_acrylic(window, None),
        _ => {
            let mica = window_vibrancy::clear_mica(window);
            let acrylic = window_vibrancy::clear_acrylic(window);
            mica.and(acrylic)
        }
    };
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let result: Result<(), ()> = Err(());
    let actual = if result.is_ok() {
        material
    } else {
        Material::None
    };
    if actual == Material::None {
        // A solid native/webview floor even if the DOM requests transparency.
        let _ = window.set_background_color(Some(tauri::window::Color(255, 255, 255, 255)));
    } else {
        let _ = window.set_background_color(Some(tauri::window::Color(0, 0, 0, 0)));
    }
    actual
}
