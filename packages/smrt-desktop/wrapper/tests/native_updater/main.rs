//! Main-thread test harness for macOS's native Wry event loop.
#![allow(
    dead_code,
    unused_imports,
    reason = "the fixture exercises a subset of the included wrapper modules"
)]

#[cfg(target_os = "macos")]
pub use smrt_desktop_wrapper::{env, health, log, manifest, port, process, shutdown, signals};

#[cfg(target_os = "macos")]
#[path = "../../src/app.rs"]
mod app;
#[cfg(target_os = "macos")]
#[path = "../../src/cloud.rs"]
mod cloud;
#[cfg(target_os = "macos")]
#[path = "../../src/document_ui.rs"]
mod document_ui;
#[cfg(target_os = "macos")]
#[path = "../../src/documents.rs"]
mod documents;
#[cfg(target_os = "macos")]
mod scenario;
#[cfg(target_os = "macos")]
#[path = "../../src/supervisor.rs"]
mod supervisor;
#[cfg(target_os = "macos")]
#[path = "../../src/updater.rs"]
mod updater;

fn main() {
    #[cfg(target_os = "macos")]
    if std::env::var_os("SMRT_NATIVE_UPDATER_PROOF").as_deref() == Some(std::ffi::OsStr::new("1")) {
        scenario::run();
    } else {
        eprintln!("skipping installed macOS updater fixture (set SMRT_NATIVE_UPDATER_PROOF=1)");
    }
}
