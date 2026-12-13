//! Native material selection. Unsupported platforms and failed effects stay opaque.
use serde::Deserialize;
use std::sync::Mutex;
use tauri::{AppHandle, Manager, Url};
#[cfg(target_os = "macos")]
#[path = "appearance/macos.rs"]
mod platform;
#[cfg(target_os = "windows")]
#[path = "appearance/windows.rs"]
mod platform;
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

/// All values are derived from OS APIs; no page-controlled inputs or IPC.
/// The default disables native effects when appearance settings are unavailable.
#[derive(Clone, Debug, Default, PartialEq)]
pub(super) struct NativeSnapshot {
    reduced: bool,
    effects_available: bool,
    accent: Option<[u8; 3]>,
}

struct Bridge {
    preference: Preference,
    origin: Mutex<Option<Url>>,
    observing: std::sync::atomic::AtomicBool,
    material: Mutex<Option<(Material, Material)>>,
}

pub(crate) fn install(app: &tauri::App, cloud: bool) -> Result<(), &'static str> {
    let preference = Preference::from_config(app.config())?;
    app.manage(Bridge {
        preference: if cloud { Preference::None } else { preference },
        origin: Mutex::new(None),
        observing: std::sync::atomic::AtomicBool::new(false),
        material: Mutex::new(None),
    });
    Ok(())
}

pub(crate) fn set_origin(app: &AppHandle, url: &Url) {
    // Only called by the verified readiness path or the validated cloud config.
    if let Some(bridge) = app.try_state::<Bridge>() {
        *bridge.origin.lock().unwrap() =
            matches!(url.scheme(), "http" | "https").then(|| url.clone());
    }
}

pub(crate) fn start(app: &AppHandle) {
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    let observing = platform::observe(app);
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let observing = false;
    app.state::<Bridge>()
        .observing
        .store(observing, std::sync::atomic::Ordering::Relaxed);
    refresh(app);
}

pub(crate) fn stop() {
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    platform::stop();
}

pub(crate) fn schedule_refresh(app: &AppHandle) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || refresh(&handle));
}

fn desired(preference: Preference, snapshot: &NativeSnapshot) -> Material {
    if snapshot.reduced || !snapshot.effects_available {
        Material::None
    } else {
        available(preference)
    }
}

fn refresh(app: &AppHandle) {
    let Some(bridge) = app.try_state::<Bridge>() else {
        return;
    };
    let Some(window) = crate::app::product_window(app) else {
        return;
    };
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    let mut snapshot = platform::snapshot();
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let mut snapshot = NativeSnapshot::default();
    if !bridge.observing.load(std::sync::atomic::Ordering::Relaxed) {
        snapshot.effects_available = false;
    }
    let requested = desired(bridge.preference, &snapshot);
    let mut previous = bridge.material.lock().unwrap();
    let material = if let Some((_, actual)) = previous.filter(|(last, _)| *last == requested) {
        actual
    } else {
        // Default, unsupported and cloud windows never enter the transparent
        // WKWebView path (even setting a webview background invokes private API).
        let actual = if available(bridge.preference) == Material::None {
            Material::None
        } else {
            apply(&window, requested)
        };
        *previous = Some((requested, actual));
        actual
    };
    drop(previous);
    let origin = bridge.origin.lock().unwrap().clone();
    let Some(origin) = origin else { return };
    // Evaluate only in the trusted webview origin. JS repeats this check to
    // close a navigation race and rejects subframes (also on Windows).
    if window.url().ok().is_some_and(|url| permits(&origin, &url)) {
        let _ = window.eval(script(&origin, material, &snapshot));
    }
}

fn permits(origin: &Url, url: &Url) -> bool {
    url.scheme() == origin.scheme()
        && url.origin() == origin.origin()
        && url.username().is_empty()
        && url.password().is_none()
}

fn luminance(rgb: [u8; 3]) -> f64 {
    let linear = rgb.map(|v| {
        let c = f64::from(v) / 255.0;
        if c <= 0.04045 {
            c / 12.92
        } else {
            ((c + 0.055) / 1.055).powf(2.4)
        }
    });
    linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722
}

fn accent_pair(rgb: [u8; 3]) -> (String, &'static str) {
    let light = (luminance(rgb) + 0.05) / 0.05;
    let dark = 1.05 / (luminance(rgb) + 0.05);
    (
        format!("#{:02x}{:02x}{:02x}", rgb[0], rgb[1], rgb[2]),
        if light >= dark { "#000000" } else { "#ffffff" },
    )
}

fn script(origin: &Url, material: Material, snapshot: &NativeSnapshot) -> String {
    let material = match material {
        Material::None => None,
        Material::Vibrancy => Some("vibrancy"),
        Material::Mica => Some("mica"),
        Material::Acrylic => Some("acrylic"),
    };
    let (accent, text) = snapshot
        .accent
        .map(accent_pair)
        .map_or((None, None), |(a, t)| (Some(a), Some(t)));
    let state = serde_json::json!({
        "origin": origin.origin().ascii_serialization(),
        "protocol": format!("{}:", origin.scheme()),
        "material": material,
        "reduced": snapshot.reduced,
        "accent": accent,
        "text": text
    });
    include_str!("appearance.js").replace("/*__SMRT_NATIVE_APPEARANCE__*/ null", &state.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accessibility_always_disables_requested_material() {
        let snapshot = NativeSnapshot {
            reduced: true,
            effects_available: true,
            accent: Some([0, 122, 255]),
        };
        for preference in [
            Preference::Auto,
            Preference::Vibrancy,
            Preference::Mica,
            Preference::Acrylic,
        ] {
            assert_eq!(desired(preference, &snapshot), Material::None);
        }
        let normal = NativeSnapshot {
            reduced: false,
            effects_available: true,
            accent: None,
        };
        assert_eq!(
            desired(Preference::Auto, &normal),
            available(Preference::Auto)
        );
        assert_eq!(
            desired(Preference::Auto, &NativeSnapshot::default()),
            Material::None
        );
        assert!(!NativeSnapshot::default().reduced);
    }

    #[test]
    fn accent_foreground_is_at_least_four_point_five_to_one() {
        for red in (0..=255).step_by(15) {
            for green in (0..=255).step_by(15) {
                for blue in (0..=255).step_by(15) {
                    let rgb = [red, green, blue];
                    let (accent, foreground) = accent_pair(rgb);
                    let l = luminance(rgb);
                    let contrast = if foreground == "#ffffff" {
                        1.05 / (l + 0.05)
                    } else {
                        (l + 0.05) / 0.05
                    };
                    assert!(contrast >= 4.5, "{accent} {foreground}: {contrast}");
                }
            }
        }
        assert_eq!(accent_pair([255, 255, 255]).1, "#000000");
        assert_eq!(accent_pair([0, 0, 0]).1, "#ffffff");
    }

    #[test]
    fn script_serializes_vetted_metadata() {
        let snapshot = NativeSnapshot {
            reduced: false,
            effects_available: true,
            accent: Some([0, 122, 255]),
        };
        let origin = Url::parse("https://example.com/").unwrap();
        for (material, name) in [
            (Material::Vibrancy, Some("vibrancy")),
            (Material::Mica, Some("mica")),
            (Material::Acrylic, Some("acrylic")),
            (Material::None, None),
        ] {
            let js = script(&origin, material, &snapshot);
            let state: serde_json::Value = serde_json::from_str(
                js.split("const state = ")
                    .nth(1)
                    .unwrap()
                    .split(';')
                    .next()
                    .unwrap(),
            )
            .unwrap();
            assert_eq!(state["origin"], "https://example.com");
            assert_eq!(state["protocol"], "https:");
            assert_eq!(state["material"], serde_json::json!(name));
            assert_eq!(state["accent"], "#007aff");
            assert!(js.contains("window.top !== window"));
            assert!(js.contains("location.origin !== state.origin"));
            assert!(!js.contains("__SMRT_NATIVE_APPEARANCE__"));
        }
        let js = script(
            &Url::parse("http://127.0.0.1:1234").unwrap(),
            Material::None,
            &NativeSnapshot::default(),
        );
        assert!(js.contains("\"accent\":null"));
        assert!(js.contains("\"reduced\":false"));
    }

    #[test]
    fn bridge_requires_the_expected_scheme_and_origin() {
        let origin = Url::parse("http://127.0.0.1:1234").unwrap();
        let local = origin.join("/tasks").unwrap();
        let blob = Url::parse("blob:http://127.0.0.1:1234/object").unwrap();
        assert_eq!(origin.origin(), blob.origin());
        assert!(permits(&origin, &local));
        assert!(!permits(&origin, &blob));
        assert!(!permits(
            &origin,
            &Url::parse("https://127.0.0.1:1234").unwrap()
        ));
    }

    #[test]
    fn material_config_is_closed_and_defaults_opaque() {
        assert_eq!(parse(None), Ok(Preference::None));
        for (value, expected) in [
            ("none", Preference::None),
            ("auto", Preference::Auto),
            ("vibrancy", Preference::Vibrancy),
            ("mica", Preference::Mica),
            ("acrylic", Preference::Acrylic),
        ] {
            assert_eq!(parse(Some(&serde_json::json!(value))), Ok(expected));
        }
        for value in [
            serde_json::Value::Null,
            serde_json::json!(1),
            serde_json::json!("blur"),
            serde_json::json!({}),
        ] {
            assert!(parse(Some(&value)).is_err());
        }
    }

    #[test]
    fn materials_require_supported_platform_and_version() {
        for preference in [
            Preference::None,
            Preference::Auto,
            Preference::Vibrancy,
            Preference::Mica,
            Preference::Acrylic,
        ] {
            for platform in [
                Platform::Unsupported,
                Platform::MacOS(10, 13),
                Platform::Windows(22000),
                Platform::Windows(19045),
            ] {
                assert_eq!(select(preference, platform), Material::None);
            }
        }
        assert_eq!(
            select(Preference::Auto, Platform::MacOS(10, 14)),
            Material::Vibrancy
        );
        assert_eq!(
            select(Preference::Vibrancy, Platform::MacOS(26, 0)),
            Material::Vibrancy
        );
        assert_eq!(
            select(Preference::Auto, Platform::Windows(22621)),
            Material::Mica
        );
        assert_eq!(
            select(Preference::Mica, Platform::Windows(26100)),
            Material::Mica
        );
        assert_eq!(
            select(Preference::Acrylic, Platform::Windows(22621)),
            Material::Acrylic
        );
        assert_eq!(
            select(Preference::Acrylic, Platform::MacOS(26, 0)),
            Material::None
        );
        assert_eq!(
            select(Preference::Vibrancy, Platform::Windows(26100)),
            Material::None
        );
    }
}
