//! What the product's page may ask the computer for.
//!
//! The only device a product page gets is the microphone, for dictation, and
//! only while the window shows the companion's own loopback origin: the local
//! window can follow a link elsewhere, and that page gets nothing. A page asks
//! when it opens the microphone, so nothing is requested at startup. Camera and
//! screen capture are always refused. Everything else keeps the webview's own
//! behaviour.

use tauri::webview::{PermissionKind, PermissionResponse};
use tauri::Url;

/// macOS asks the person itself, with the usage text in `macos/Info.plist`, so
/// the webview must not ask a second time. WebKitGTK has no prompt of its own
/// and refuses unless told otherwise. WebView2 does ask, so it is left to.
const COMPANION_MICROPHONE: PermissionResponse = if cfg!(windows) {
    PermissionResponse::Default
} else {
    PermissionResponse::Allow
};

/// `page` is the last page the window loaded, `companion` the running
/// companion's origin (none while it starts, restarts or has failed).
pub(crate) fn respond(
    kind: PermissionKind,
    page: Option<&Url>,
    companion: Option<&Url>,
) -> PermissionResponse {
    match kind {
        PermissionKind::Microphone => match (page, companion) {
            (Some(page), Some(companion)) if page.origin() == companion.origin() => {
                COMPANION_MICROPHONE
            }
            _ => PermissionResponse::Deny,
        },
        PermissionKind::Camera | PermissionKind::DisplayCapture => PermissionResponse::Deny,
        _ => PermissionResponse::Default,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn url(value: &str) -> Url {
        value.parse().expect("test url")
    }

    #[test]
    fn only_the_companions_page_gets_the_microphone() {
        let companion = url("http://127.0.0.1:4100");
        let ask = |page: Option<&str>, companion: Option<&Url>| {
            let page = page.map(url);
            respond(PermissionKind::Microphone, page.as_ref(), companion)
        };
        assert_eq!(
            ask(Some("http://127.0.0.1:4100/orders?x=1"), Some(&companion)),
            COMPANION_MICROPHONE
        );
        for page in [
            None,
            Some("http://127.0.0.1:4101/"),
            Some("http://localhost:4100/"),
            Some("https://127.0.0.1:4100/"),
            Some("https://example.com/"),
            Some("tauri://localhost/"),
            Some("about:blank"),
        ] {
            assert_eq!(
                ask(page, Some(&companion)),
                PermissionResponse::Deny,
                "{page:?}"
            );
        }
        assert_eq!(
            ask(Some("http://127.0.0.1:4100/"), None),
            PermissionResponse::Deny
        );
    }

    #[test]
    fn camera_and_screen_are_refused_and_the_rest_is_unchanged() {
        let page = url("http://127.0.0.1:4100/");
        let ask = |kind| respond(kind, Some(&page), Some(&page));
        assert_eq!(ask(PermissionKind::Camera), PermissionResponse::Deny);
        assert_eq!(
            ask(PermissionKind::DisplayCapture),
            PermissionResponse::Deny
        );
        for kind in [
            PermissionKind::ClipboardRead,
            PermissionKind::Notifications,
            PermissionKind::Geolocation,
            PermissionKind::Other,
        ] {
            assert_eq!(ask(kind), PermissionResponse::Default);
        }
    }

    #[test]
    fn the_macos_bundle_says_why_it_asks() {
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).expect("config");
        assert_eq!(
            config["bundle"]["macOS"]["infoPlist"],
            "src/macos/Info.plist"
        );
        let plist = include_str!("macos/Info.plist");
        assert!(plist.contains("<key>NSMicrophoneUsageDescription</key>"));
        assert_eq!(plist.matches("UsageDescription</key>").count(), 1);
    }
}
