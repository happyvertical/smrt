//! Policy for a remote renderer. The companion stays native to the wrapper.
use tauri::{Url, WebviewUrl};

pub(crate) struct CloudOrigin(Url);

impl CloudOrigin {
    pub(crate) fn from_config(
        config: &tauri::utils::config::Config,
    ) -> Result<Option<Self>, &'static str> {
        let Some(plugin) = config.plugins.0.get("smrt-desktop") else {
            return Ok(None);
        };
        let Some(value) = plugin.get("cloudOrigin") else {
            return Ok(None);
        };
        let origin = value
            .as_str()
            .and_then(Self::parse)
            .ok_or("invalid cloudOrigin")?;
        // Setup installs the navigation and popup policy before the first load.
        // Tauri must never create a window from the static configuration.
        if plugin.get("privateDocuments").is_some()
            || config.app.with_global_tauri
            || !config.app.security.capabilities.is_empty()
            || !matches!(config.app.windows.as_slice(), [window] if !window.create && window.label == crate::app::MAIN_WINDOW)
        {
            return Err("invalid cloud window configuration");
        }
        Ok(Some(origin))
    }

    fn parse(value: &str) -> Option<Self> {
        let url = Url::parse(value).ok()?;
        let origin = url.origin().ascii_serialization();
        let domain = url.domain()?;
        if url.scheme() != "https"
            || url.port() == Some(0)
            || value.strip_suffix('/').unwrap_or(value) != origin
            || domain.len() > 253
            || !domain.contains('.')
            || domain.ends_with(".localhost")
            || !domain.split('.').all(is_dns_label)
        {
            return None;
        }
        Some(Self(url))
    }

    pub(crate) fn permits(&self, url: &Url) -> bool {
        url.scheme() == "https"
            && url.origin() == self.0.origin()
            && url.username().is_empty()
            && url.password().is_none()
    }

    pub(crate) fn window_url(&self) -> WebviewUrl {
        WebviewUrl::External(self.0.clone())
    }

    pub(crate) fn log_line(&self) -> String {
        format!(
            "window mode=cloud origin={}",
            self.0.origin().ascii_serialization()
        )
    }
}

fn is_dns_label(label: &str) -> bool {
    !label.is_empty()
        && label.len() <= 63
        && !label.starts_with('-')
        && !label.ends_with('-')
        && label
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

#[cfg(all(target_os = "macos", target_arch = "aarch64"))]
pub(crate) mod macos {
    use super::CloudOrigin;
    use std::ffi::CStr;

    extern "C" {
        fn CC_SHA256(data: *const libc::c_void, len: u32, digest: *mut u8) -> *mut u8;
    }

    /// Reject older and indeterminate versions before Wry can fall back to
    /// WKWebsiteDataStore::defaultDataStore, which holds local mode's cookies.
    pub(crate) fn require_named_store() -> Result<(), &'static str> {
        let mut value = [0u8; 32];
        let mut size = value.len();
        // SAFETY: All pointers refer to live buffers with their declared
        // lengths. The null new-value pointer makes this a read-only query.
        let status = unsafe {
            libc::sysctlbyname(
                c"kern.osproductversion".as_ptr(),
                value.as_mut_ptr().cast(),
                &mut size,
                std::ptr::null_mut(),
                0,
            )
        };
        let version = value
            .get(..size)
            .and_then(|value| CStr::from_bytes_with_nul(value).ok())
            .and_then(|version| version.to_str().ok());
        if status == 0 && version.is_some_and(supports_named_store) {
            Ok(())
        } else {
            Err("cloudOrigin requires macOS 14 or later")
        }
    }

    fn supports_named_store(version: &str) -> bool {
        let Some((major, rest)) = version.split_once('.') else {
            return false;
        };
        major.parse::<u32>().is_ok_and(|value| value >= 14)
            && rest.split('.').all(|part| part.parse::<u32>().is_ok())
    }

    pub(crate) fn profile_id(
        product_identifier: &str,
        origin: &CloudOrigin,
    ) -> Result<[u8; 16], &'static str> {
        let origin = origin.0.origin().ascii_serialization();
        let name = format!("smrt-desktop-cloud-webkit-v1\n{product_identifier}\n{origin}");
        let length = name
            .len()
            .try_into()
            .map_err(|_| "invalid cloud profile identity")?;
        let mut digest = [0u8; 32];
        // SAFETY: The input buffer is length bytes and the digest buffer
        // holds the 32 bytes required by CommonCrypto's SHA-256 API.
        let result = unsafe { CC_SHA256(name.as_ptr().cast(), length, digest.as_mut_ptr()) };
        if result.is_null() {
            return Err("cloud profile identity unavailable");
        }
        let mut id = [0u8; 16];
        id.copy_from_slice(&digest[..16]);
        // RFC 9562 custom UUID, with the RFC variant.
        id[6] = (id[6] & 0x0f) | 0x80;
        id[8] = (id[8] & 0x3f) | 0x80;
        Ok(id)
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn named_store_requires_a_known_supported_macos_version() {
            assert!(supports_named_store("14.0"));
            assert!(supports_named_store("26.6.2"));
            assert!(!supports_named_store("13.6.4"));
            assert!(!supports_named_store("14.unknown"));
            assert!(!supports_named_store("14"));
            assert!(!supports_named_store(""));
        }

        #[test]
        fn persistent_profile_is_stable_and_separate_by_product_and_origin() {
            let origin = CloudOrigin::parse("https://work.example").unwrap();
            let with_slash = CloudOrigin::parse("https://work.example/").unwrap();
            let other_origin = CloudOrigin::parse("https://work.example:8443").unwrap();
            let id = profile_id("com.example.work", &origin).unwrap();
            assert_eq!(id, profile_id("com.example.work", &with_slash).unwrap());
            assert_ne!(id, profile_id("com.example.other", &origin).unwrap());
            assert_ne!(id, profile_id("com.example.work", &other_origin).unwrap());
            assert_eq!(
                id,
                [
                    0xc2, 0xda, 0xe4, 0x6b, 0x6c, 0x46, 0x81, 0x40, 0xb4, 0x9f, 0x6c, 0x45, 0x00,
                    0xbb, 0x42, 0x2f
                ]
            );
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use tauri::utils::config::Config;

    fn config() -> Config {
        serde_json::from_str(include_str!("../tauri.conf.json")).unwrap()
    }

    #[test]
    fn validates_exact_origin_again_at_native_startup() {
        for input in [
            "https://work.example",
            "https://work.example/",
            "https://work.example:8443",
        ] {
            assert!(CloudOrigin::parse(input).is_some(), "{input}");
        }
        for input in [
            "http://work.example",
            "https://WORK.example",
            "https://work.example:443",
            "https://work.example:0",
            "https://work.example/path",
            "https://work.example/other/..",
            "https://work.example?",
            "https://work.example#",
            "https://user:password@work.example",
            "https://@work.example",
            "https://work.example ",
            "https://*.work.example",
            "https://work.example.",
            "https://local",
            "https://work.localhost",
            "https://127.0.0.1",
            "https://[::1]",
        ] {
            assert!(CloudOrigin::parse(input).is_none(), "{input}");
        }
    }

    #[test]
    fn pins_navigation_and_redirect_destinations_to_the_same_https_origin() {
        let origin = CloudOrigin::parse("https://work.example:8443").unwrap();
        for target in [
            "https://work.example:8443/",
            "https://work.example:8443/inbox?sort=new#latest",
        ] {
            assert!(origin.permits(&Url::parse(target).unwrap()), "{target}");
        }
        for target in [
            "https://work.example/",
            "http://work.example:8443/",
            "https://work.example.other:8443/",
            "https://sub.work.example:8443/",
            "https://user:password@work.example:8443/",
            "blob:https://work.example:8443/object",
            "http://127.0.0.1:49152/",
            "tauri://localhost/",
            "smrt-document://localhost/",
            "smrt-private-document://open/",
            "about:blank",
            "file:///tmp/page",
        ] {
            assert!(!origin.permits(&Url::parse(target).unwrap()), "{target}");
        }
    }

    #[test]
    fn requires_a_single_deferred_window_and_no_configured_native_access() {
        let mut config = config();
        assert!(CloudOrigin::from_config(&config).unwrap().is_none());

        config
            .plugins
            .0
            .insert("smrt-desktop".into(), json!({"cloudOrigin": null}));
        assert!(CloudOrigin::from_config(&config).is_err());

        config.plugins.0.insert(
            "smrt-desktop".into(),
            json!({"cloudOrigin": "https://work.example"}),
        );
        let url = CloudOrigin::from_config(&config)
            .unwrap()
            .unwrap()
            .window_url();
        assert_eq!(
            url,
            WebviewUrl::External(Url::parse("https://work.example/").unwrap())
        );

        let mut restored = config.clone();
        restored.app.windows[0].create = true;
        assert!(CloudOrigin::from_config(&restored).is_err());
        config.app.windows.push(config.app.windows[0].clone());
        assert!(CloudOrigin::from_config(&config).is_err());
        config.app.windows.pop();

        config.app.with_global_tauri = true;
        assert!(CloudOrigin::from_config(&config).is_err());
        config.app.with_global_tauri = false;
        config.plugins.0.insert(
            "smrt-desktop".into(),
            json!({"cloudOrigin": "https://work.example", "privateDocuments": {"routes": ["/private/pdf"]}}),
        );
        assert!(CloudOrigin::from_config(&config).is_err());
    }
}
