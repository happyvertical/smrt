//! Main-thread test harness for macOS's native Wry event loop.
#![allow(
    dead_code,
    unused_imports,
    reason = "the fixture exercises a subset of the included wrapper modules"
)]

#[cfg(target_os = "macos")]
#[path = "../../src/app.rs"]
mod app;
#[cfg(target_os = "macos")]
#[path = "../../src/appearance.rs"]
mod appearance;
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
#[path = "../../src/env.rs"]
mod env;
#[cfg(target_os = "macos")]
#[path = "../../src/folder_picker.rs"]
mod folder_picker;
#[cfg(target_os = "macos")]
#[path = "../../src/health.rs"]
mod health;
#[cfg(target_os = "macos")]
#[path = "../../src/host.rs"]
mod host;
#[cfg(target_os = "macos")]
#[path = "../../src/idle_sleep.rs"]
mod idle_sleep;
#[cfg(target_os = "macos")]
#[path = "../../src/log.rs"]
mod log;
#[cfg(target_os = "macos")]
#[path = "../../src/manifest.rs"]
mod manifest;
#[cfg(target_os = "macos")]
#[path = "../../src/permissions.rs"]
mod permissions;
#[cfg(target_os = "macos")]
#[path = "../../src/port.rs"]
mod port;
#[cfg(target_os = "macos")]
#[path = "../../src/process.rs"]
mod process;
#[cfg(target_os = "macos")]
mod scenario;
#[cfg(target_os = "macos")]
#[path = "../../src/shutdown.rs"]
mod shutdown;
#[cfg(target_os = "macos")]
#[path = "../../src/signals.rs"]
mod signals;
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
