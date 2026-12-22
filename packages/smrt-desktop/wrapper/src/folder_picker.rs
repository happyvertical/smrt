//! Native folder picker for the local window.
//!
//! The sidecar offers a pick and hands the page a link with a one-use ticket.
//! Only a real click (or Enter) on that link in the companion's own page opens
//! the dialog: the script below adds a capability that page scripts cannot
//! read from it, and [`action`] checks the capability, the page's origin and
//! the ticket. The chosen path goes to the sidecar, never to the page.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use tauri::{AppHandle, Manager, Url};

use crate::app::{is_quitting, MAIN_WINDOW};
use crate::document_ui::Documents;
use crate::env::LaunchSecret;
use crate::host::Host;

/// Scheme of the links; navigation to it is always denied.
pub(crate) const SCHEME: &str = "smrt-desktop-action";
const ACTION: &str = "pick-folder";

const CLICK_SCRIPT: &str = r#"
(() => {
  // Strict, so that a replaced built-in cannot reach the click handler through
  // `caller` or a stack trace and call it with a made-up trusted event.
  'use strict';
  if (window.top !== window) return;
  const capability = '__SMRT_FOLDER_CAPABILITY__';
  // A page may listen for `navigate`, whose event names the destination. This
  // listener is first and hides every navigation to the scheme. The originals
  // are kept because a page can replace them.
  const { apply } = Reflect;
  const { startsWith } = String.prototype;
  const { encodeURIComponent, URL } = window;
  const stop = Event.prototype.stopImmediatePropagation;
  const getter = (type, name) => Object.getOwnPropertyDescriptor(type.prototype, name).get;
  if (window.navigation) {
    const destination = getter(NavigateEvent, 'destination');
    const url = getter(NavigationDestination, 'url');
    window.navigation.addEventListener('navigate', (event) => {
      const target = apply(url, apply(destination, event, []), []);
      if (apply(startsWith, target, ['smrt-desktop-action:'])) apply(stop, event, []);
    }, true);
  }
  window.addEventListener('click', (event) => {
    if (!event.isTrusted || event.button !== 0) return;
    const anchor = event.target instanceof Element ? event.target.closest('a[href^="smrt-desktop-action:"]') : null;
    if (!anchor) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const ticket = new URL(anchor.href).searchParams.get('ticket') ?? '';
    window.location.href = 'smrt-desktop-action://pick-folder/?cap=' + capability + '&ticket=' + encodeURIComponent(ticket);
  }, true);
})();
"#;

/// Managed state of the local window.
pub(crate) struct FolderPicker {
    capability: LaunchSecret,
    open: AtomicBool,
}

impl FolderPicker {
    pub(crate) fn new() -> Result<Self, getrandom::Error> {
        Ok(Self {
            capability: LaunchSecret::generate()?,
            open: AtomicBool::new(false),
        })
    }

    pub(crate) fn script(&self) -> String {
        CLICK_SCRIPT.replace("__SMRT_FOLDER_CAPABILITY__", self.capability.expose())
    }
}

/// The ticket, if `url` is exactly what the click script builds.
fn ticket(url: &Url, capability: &str) -> Option<String> {
    if url.scheme() != SCHEME || url.host_str() != Some(ACTION) || url.path() != "/" {
        return None;
    }
    let query: Vec<_> = url.query_pairs().collect();
    match query.as_slice() {
        [(cap, given), (name, ticket)]
            if cap == "cap" && given == capability && name == "ticket" && !ticket.is_empty() =>
        {
            Some(ticket.to_string())
        }
        _ => None,
    }
}

struct Open(AppHandle);
impl Drop for Open {
    fn drop(&mut self) {
        self.0
            .state::<FolderPicker>()
            .open
            .store(false, Ordering::SeqCst);
    }
}

/// Handle a navigation to [`SCHEME`]. Anything unexpected does nothing.
pub(crate) fn action(app: &AppHandle, url: &Url) {
    let Some(ticket) = ticket(url, app.state::<FolderPicker>().capability.expose()) else {
        return;
    };
    let handle = app.clone();
    // After this navigation callback returns: the dialog runs its own loop.
    std::thread::spawn(move || {
        let app = handle.clone();
        let _ = handle.run_on_main_thread(move || show(&app, &ticket));
    });
}

fn show(app: &AppHandle, ticket: &str) {
    if is_quitting(app) {
        return;
    }
    let Some(window) = app.get_webview_window(MAIN_WINDOW) else {
        return;
    };
    let from_companion = window.url().is_ok_and(|current| {
        app.state::<Documents>()
            .origin
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .as_ref()
            .is_some_and(|origin| origin.origin() == current.origin())
    });
    if !from_companion {
        return;
    }
    if app
        .state::<FolderPicker>()
        .open
        .swap(true, Ordering::SeqCst)
    {
        return;
    }
    let open = Open(app.clone());
    let Some(offer) = app.state::<Arc<Host>>().claim_folder_offer(ticket) else {
        return;
    };
    let dialog = rfd::AsyncFileDialog::new()
        .set_parent(&window)
        .set_title(offer.title().unwrap_or("Choose a folder"))
        .pick_folder();
    tauri::async_runtime::spawn(async move {
        let picked = dialog.await;
        offer.finish(picked.as_ref().map(|folder| folder.path()));
        drop(open);
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_click_scripts_url_carries_a_ticket() {
        let parse = |url: &str| ticket(&Url::parse(url).unwrap(), "secret");
        assert_eq!(
            parse("smrt-desktop-action://pick-folder/?cap=secret&ticket=abc").as_deref(),
            Some("abc")
        );
        for url in [
            // What the page itself holds.
            "smrt-desktop-action://pick-folder/?ticket=abc",
            "smrt-desktop-action://pick-folder/?cap=guess&ticket=abc",
            "smrt-desktop-action://pick-folder/?cap=secret&ticket=",
            "smrt-desktop-action://pick-folder/?cap=secret&ticket=abc&x=1",
            "smrt-desktop-action://pick-folder/other?cap=secret&ticket=abc",
            "smrt-desktop-action://other/?cap=secret&ticket=abc",
            "http://pick-folder/?cap=secret&ticket=abc",
        ] {
            assert_eq!(parse(url), None, "{url}");
        }
    }

    #[test]
    fn the_script_carries_the_capability_of_this_run_only() {
        let (one, two) = (FolderPicker::new().unwrap(), FolderPicker::new().unwrap());
        assert!(one.script().contains(one.capability.expose()));
        assert!(!one.script().contains("__SMRT_FOLDER_CAPABILITY__"));
        assert_ne!(one.script(), two.script());
    }
}
