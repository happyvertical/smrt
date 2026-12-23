//! Reusable Tauri 2 wrapper that supervises a stock Node sidecar.
//!
//! The behaviour lives in small, individually tested modules; `app` is the
//! thin Tauri glue (tray, window, single instance, sidecar launch).

mod documents;
pub mod env;
pub mod health;
pub mod host;
pub mod idle_sleep;
pub mod log;
pub mod manifest;
pub mod port;
pub mod process;
pub mod shutdown;
pub mod signals;
pub mod supervisor;

mod app;
mod appearance;
mod cloud;
mod document_ui;
mod folder_picker;
mod permissions;
#[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
mod updater;

pub use app::run;
