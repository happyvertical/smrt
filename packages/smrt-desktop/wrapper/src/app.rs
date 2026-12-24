//! Thin Tauri glue: single instance, tray, window, sidecar launch.
//!
//! The supervisor owns child-process state. Unit tests cover native lifecycle
//! decisions here, and installed smoke exercises their Tauri wiring.

use std::ffi::OsString;
use std::io;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, TryLockError};
use std::thread;
use std::time::{Duration, Instant};

use tauri::image::Image;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{TrayIcon, TrayIconBuilder};
use tauri::webview::PageLoadEvent;
#[cfg(target_os = "macos")]
use tauri::WebviewWindow;
use tauri::{AppHandle, Manager, RunEvent, Url, WindowEvent, Wry};
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;

use crate::cloud::CloudOrigin;
use crate::env::{resolve_data_dir, window_log_line, window_url};
use crate::host::{Host, HostChannel, HOST_CHANNEL_ENV, HOST_CHANNEL_VERSION};
use crate::log::Logger;
use crate::manifest::{read_manifest_file, MANIFEST_FILE_NAME};
use crate::process::{
    signal_graceful, signal_kill, ExitInfo, ExitLatch, LaunchPlan, Launcher, ManagedChild,
    OutputTail,
};
use crate::signals::{block_termination_signals, wait_for_termination_signal};
use crate::supervisor::{emergency_kill, Phase, Supervisor, SupervisorConfig, SupervisorParams};
#[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
use crate::updater;

pub(crate) const MAIN_WINDOW: &str = "main";
const CLOUD_WINDOW: &str = "cloud";
const TRAY_OPEN: &str = "smrt-desktop:show-window";
const TRAY_RETRY: &str = "smrt-desktop:restart-companion";
#[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
const TRAY_UPDATE: &str = "smrt-desktop:check-for-updates";
const TRAY_QUIT: &str = "smrt-desktop:quit";
const LOG_FILE: &str = "supervisor.log";
const TRAY_ICON: &[u8] = include_bytes!("../icons/32x32.png");
/// Opt-in debugging switch: log a truncated tail of the child's output when a
/// start fails. Off by default because a runtime can print one-time secrets.
const LOG_OUTPUT_ENV: &str = "SMRT_DESKTOP_LOG_SIDECAR_OUTPUT";

#[cfg(target_os = "macos")]
const PRINT_TRANSACTION: &str = "smrt-desktop:print-transaction";

#[cfg(target_os = "macos")]
#[derive(Default)]
enum PrintDocument {
    #[default]
    Loading,
    Committed(Url),
    Finished(Url),
}

#[cfg(target_os = "macos")]
#[derive(Default)]
struct PrintPreview {
    ready_port: Option<u16>,
    document: PrintDocument,
}

#[cfg(target_os = "macos")]
impl PrintPreview {
    fn set_port(&mut self, port: Option<u16>) {
        self.ready_port = port;
        self.loading();
    }

    fn loading(&mut self) {
        self.document = PrintDocument::Loading;
    }

    fn committed(&mut self, url: &Url) {
        self.document = if transaction_print_route(url, self.ready_port) {
            PrintDocument::Committed(url.clone())
        } else {
            PrintDocument::Loading
        };
    }

    fn finished(&mut self, url: &Url) {
        // A late finish after a companion reset must have a matching commit
        // in the current launch, even when the supervisor reuses the port.
        self.document = match &self.document {
            PrintDocument::Committed(committed) if committed == url => {
                PrintDocument::Finished(url.clone())
            }
            _ => PrintDocument::Loading,
        };
    }

    fn permits(&self, current: &Url) -> bool {
        matches!(&self.document, PrintDocument::Finished(url) if url == current)
    }
}

#[cfg(target_os = "macos")]
fn transaction_print_route(url: &Url, ready_port: Option<u16>) -> bool {
    if url.scheme() != "http"
        || url.host_str() != Some("127.0.0.1")
        || ready_port.is_none()
        || url.port() != ready_port
        || !url.username().is_empty()
        || url.password().is_some()
        || url.fragment().is_some()
    {
        return false;
    }

    // Keep the generated app's ASCII transaction identifier grammar here. Raw
    // percent escapes cannot pass as separators or as a second spelling.
    let valid_segment = |segment: &str| {
        (1..=128).contains(&segment.len())
            && segment
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || b"_.:-".contains(&byte))
    };
    let mut path = url.path().split('/');
    match (
        path.next(),
        path.next(),
        path.next(),
        path.next(),
        path.next(),
        path.next(),
    ) {
        (Some(""), Some("m"), Some(model), Some(id), Some("print"), None)
            if id != "new" && valid_segment(model) && valid_segment(id) => {}
        _ => return false,
    }

    let mut paper = false;
    let mut draft = false;
    if let Some(query) = url.query() {
        for entry in query.split('&') {
            match entry {
                "paper=a4" | "paper=letter" if !paper => paper = true,
                "draft=invoice" if !draft => draft = true,
                _ => return false,
            }
        }
    }
    true
}

#[cfg(target_os = "macos")]
struct TransactionPrint {
    item: MenuItem<Wry>,
    preview: Mutex<PrintPreview>,
}

#[cfg(target_os = "macos")]
impl TransactionPrint {
    fn install(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
        // WKWebView's native print operation is available from macOS 11.
        if objc2_foundation::NSProcessInfo::processInfo()
            .operatingSystemVersion()
            .majorVersion
            < 11
        {
            return Ok(());
        }
        let menu = app.menu().ok_or("missing native app menu")?;
        let file = menu
            .items()?
            .into_iter()
            .find_map(|item| {
                let submenu = item.as_submenu()?;
                (submenu.text().ok()?.as_str() == "File").then(|| submenu.clone())
            })
            .ok_or("missing native File menu")?;
        let item = MenuItem::with_id(app, PRINT_TRANSACTION, "Print…", false, Some("Cmd+P"))?;
        file.append(&item)?;
        app.manage(Self {
            item,
            preview: Mutex::default(),
        });
        Ok(())
    }

    fn update(app: &AppHandle, change: impl FnOnce(&mut PrintPreview)) {
        let Some(print) = app.try_state::<Self>() else {
            return;
        };
        change(&mut locked(&print.preview));
        Self::refresh_menu(app);
    }

    fn refresh_menu(app: &AppHandle) {
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || {
            if let Some(print) = handle.try_state::<Self>() {
                let enabled = print.active_preview(&handle).is_some();
                let _ = print.item.set_enabled(enabled);
            }
        });
    }

    fn active_preview(&self, app: &AppHandle) -> Option<(WebviewWindow, Url)> {
        let window = app.get_webview_window(MAIN_WINDOW)?;
        if !window.is_focused().ok()? || !window.is_visible().ok()? {
            return None;
        }
        let current = window.url().ok()?;
        locked(&self.preview)
            .permits(&current)
            .then_some((window, current))
    }

    fn on_menu_event(app: &AppHandle, event: &tauri::menu::MenuEvent) {
        if event.id().as_ref() != PRINT_TRANSACTION {
            return;
        }
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || {
            let Some(print) = handle.try_state::<Self>() else {
                return;
            };
            let wrapper = handle.state::<Wrapper>();
            let Some((window, current)) = print.active_preview(&handle) else {
                return;
            };
            if wrapper.lifecycle() != Lifecycle::Running {
                return;
            }
            let phase = locked(&wrapper.supervisor).as_ref().map(Supervisor::phase);
            if let Some(Phase::Ready { port, .. }) = phase {
                // The user invoked the native menu. WebKit prints the current
                // document in this same main-thread turn; the app server owns
                // authorization for the rendered records.
                if transaction_print_route(&current, Some(port)) {
                    let _ = window.print();
                }
            }
        });
    }
}

struct TrayUi {
    tray: TrayIcon<Wry>,
    status: MenuItem<Wry>,
    retry: MenuItem<Wry>,
    #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
    update: Option<MenuItem<Wry>>,
}

#[derive(Default)]
pub(crate) struct Wrapper {
    supervisor: Mutex<Option<Supervisor>>,
    tray: Mutex<Option<TrayUi>>,
    lifecycle: Mutex<Lifecycle>,
    shown_once: AtomicBool,
}

#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub(crate) enum Lifecycle {
    #[default]
    Running,
    #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
    CheckingForUpdate,
    #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
    InstallingUpdate,
    #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
    RepairRequired,
    Quitting,
}

impl Lifecycle {
    fn start_quit(&mut self) -> bool {
        match self {
            Self::Quitting => return false,
            #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
            Self::InstallingUpdate => return false,
            _ => {}
        }
        *self = Self::Quitting;
        true
    }

    #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
    fn transition(&mut self, from: Self, to: Self) -> bool {
        if *self != from {
            return false;
        }
        *self = to;
        true
    }
}

impl Wrapper {
    #[cfg(all(test, target_os = "macos"))]
    #[allow(
        dead_code,
        reason = "used by the standalone installed updater test target"
    )]
    pub(crate) fn with_fixture_supervisor(supervisor: Supervisor) -> Self {
        Self {
            supervisor: Mutex::new(Some(supervisor)),
            ..Self::default()
        }
    }

    fn is_quitting(&self) -> bool {
        *locked(&self.lifecycle) == Lifecycle::Quitting
    }

    fn start_quit(&self) -> bool {
        locked(&self.lifecycle).start_quit()
    }

    #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
    pub(crate) fn lifecycle(&self) -> Lifecycle {
        *locked(&self.lifecycle)
    }

    #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
    pub(crate) fn transition(&self, from: Lifecycle, to: Lifecycle) -> bool {
        locked(&self.lifecycle).transition(from, to)
    }

    #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
    fn record_restore_failure(&self, error: &tauri_plugin_updater::Error) -> bool {
        if !matches!(
            error,
            tauri_plugin_updater::Error::PreviousAppNotRestored(_)
        ) {
            return false;
        }
        self.transition(Lifecycle::InstallingUpdate, Lifecycle::RepairRequired);
        true
    }
}

#[derive(Debug, PartialEq, Eq)]
enum TrayAction {
    ShowWindow,
    RestartCompanion,
    #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
    CheckForUpdates,
    Quit,
}

impl TrayAction {
    fn from_menu_id(id: &str) -> Option<Self> {
        match id {
            TRAY_OPEN => Some(Self::ShowWindow),
            TRAY_RETRY => Some(Self::RestartCompanion),
            #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
            TRAY_UPDATE => Some(Self::CheckForUpdates),
            TRAY_QUIT => Some(Self::Quit),
            _ => None,
        }
    }
}

#[derive(Debug, PartialEq, Eq)]
enum CloseAction {
    Allow,
    Hide,
    Quit,
}

/// Cloud windows stay supervised when closed. Only the legacy local window
/// honors the native packager's opt-in quit-on-close setting.
fn close_action(label: &str, quitting: bool, local_quits_on_close: bool) -> CloseAction {
    if quitting {
        return CloseAction::Allow;
    }
    match label {
        CLOUD_WINDOW => CloseAction::Hide,
        MAIN_WINDOW if local_quits_on_close => CloseAction::Quit,
        MAIN_WINDOW => CloseAction::Hide,
        _ => CloseAction::Allow,
    }
}

fn locked<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|p| p.into_inner())
}

/// Launches the sidecar through the Tauri shell plugin (`externalBin`).
struct TauriLauncher {
    app: AppHandle,
    host: Arc<Host>,
}

#[cfg(all(target_os = "macos", target_arch = "aarch64"))]
fn apple_bridge_executable(app: &AppHandle) -> Option<String> {
    let enabled = app
        .config()
        .plugins
        .0
        .get("smrt-desktop")
        .and_then(|value| value.get("appleFoundationModels"))
        .and_then(serde_json::Value::as_bool);
    if enabled != Some(true) {
        return None;
    }
    // Tauri installs externalBin executables alongside the wrapper in
    // Contents/MacOS. Never resolve through a resource, PATH or app data dir.
    let path = tauri::utils::platform::current_exe()
        .ok()?
        .with_file_name("smrt-apple-foundation-models");
    if !path.symlink_metadata().ok()?.is_file() {
        return None;
    }
    path.to_str().map(String::from)
}

struct TauriChild {
    pid: u32,
    /// Shared with the host channel, which writes the sidecar's stdin.
    child: Arc<Mutex<Option<CommandChild>>>,
    channel: HostChannel,
    latch: ExitLatch,
    tail: OutputTail,
    stderr: OutputTail,
    diagnostics: OutputTail,
}

impl Launcher for TauriLauncher {
    fn launch(&self, plan: &LaunchPlan) -> io::Result<Box<dyn ManagedChild>> {
        let to_io = |error: tauri_plugin_shell::Error| match error {
            tauri_plugin_shell::Error::Io(error) => error,
            other => io::Error::other(other),
        };
        let command = self
            .app
            .shell()
            .sidecar(&plan.program)
            .map_err(to_io)?
            .args(&plan.args)
            .env_clear()
            .envs(plan.env.clone())
            .env(HOST_CHANNEL_ENV, HOST_CHANNEL_VERSION)
            .current_dir(&plan.cwd)
            // SIGKILL / job-object kill reaches grandchildren, and a dropped
            // handle (panic unwinding) kills the group.
            .set_process_group(true)
            .kill_on_drop(true);
        #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
        let command = if let Some(executable) = apple_bridge_executable(&self.app) {
            command.env("SMRT_DESKTOP_APPLE_BRIDGE", executable)
        } else {
            command
        };
        let (mut events, child) = command.spawn().map_err(to_io)?;
        let pid = child.pid();
        let child = Arc::new(Mutex::new(Some(child)));
        let stdin = child.clone();
        let channel = self
            .host
            .open(pid, move |bytes| match locked(&stdin).as_mut() {
                Some(child) => child.write(bytes).map_err(io::Error::other),
                None => Err(io::ErrorKind::BrokenPipe.into()),
            })?;
        let reader_channel = channel.clone();
        let latch = ExitLatch::default();
        let tail = OutputTail::default();
        let diagnostics = OutputTail::redacted(&plan.env);
        let reader_diagnostics = diagnostics.clone();
        let stderr = OutputTail::redacted(&plan.env);
        let reader_stderr = stderr.clone();
        let (reader_latch, reader_tail) = (latch.clone(), tail.clone());
        thread::Builder::new()
            .name("smrt-sidecar-events".into())
            .spawn(move || {
                while let Some(event) = events.blocking_recv() {
                    match event {
                        CommandEvent::Stdout(bytes) => {
                            let line = String::from_utf8_lossy(&bytes);
                            if let Some(line) = reader_channel.accept(&line) {
                                reader_tail.push(line);
                                reader_diagnostics.push(line);
                            }
                        }
                        CommandEvent::Stderr(bytes) => {
                            let line = String::from_utf8_lossy(&bytes);
                            reader_tail.push(&line);
                            reader_stderr.push(&line);
                            reader_diagnostics.push(&line);
                        }
                        CommandEvent::Error(_) => reader_tail.push("process event error"),
                        CommandEvent::Terminated(payload) => {
                            reader_channel.close();
                            reader_latch.set(ExitInfo {
                                code: payload.code,
                                signal: payload.signal,
                            });
                        }
                        _ => {}
                    }
                }
                // Channel closed without `Terminated`: nothing more will come.
                reader_channel.close();
                reader_latch.set(ExitInfo {
                    code: None,
                    signal: None,
                });
            })?;
        Ok(Box::new(TauriChild {
            pid,
            child,
            channel,
            latch,
            tail,
            stderr,
            diagnostics,
        }))
    }
}

impl TauriChild {
    /// Take the process handle for a kill. A sidecar that stopped reading can
    /// block a write that holds the lock; killing it closes the pipe.
    fn take_child(&self) -> Option<CommandChild> {
        let deadline = Instant::now() + Duration::from_millis(250);
        loop {
            match self.child.try_lock() {
                Ok(mut child) => return child.take(),
                Err(TryLockError::Poisoned(child)) => return child.into_inner().take(),
                Err(TryLockError::WouldBlock) if Instant::now() < deadline => {
                    thread::sleep(Duration::from_millis(10));
                }
                Err(TryLockError::WouldBlock) => break,
            }
        }
        if self.latch.get().is_none() {
            let _ = signal_kill(self.pid);
        }
        locked(&self.child).take()
    }
}

impl Drop for TauriChild {
    fn drop(&mut self) {
        self.channel.close();
        // Dropping the handle kills what is left of the process group.
        drop(self.take_child());
    }
}

impl ManagedChild for TauriChild {
    fn pid(&self) -> u32 {
        self.pid
    }

    fn try_exit(&mut self) -> Option<ExitInfo> {
        self.latch.get()
    }

    fn wait_for_exit(&mut self, timeout: std::time::Duration) -> Option<ExitInfo> {
        self.latch.wait(timeout)
    }

    fn request_graceful_stop(&mut self) -> io::Result<()> {
        if self.latch.get().is_some() {
            return Ok(());
        }
        signal_graceful(self.pid)
    }

    fn force_kill(&mut self) -> io::Result<()> {
        match self.take_child() {
            Some(child) => child.kill().map_err(io::Error::other),
            None => Ok(()),
        }
    }

    fn output_tail(&self) -> Vec<String> {
        self.tail.snapshot()
    }
    fn stderr_tail(&self) -> Vec<String> {
        self.stderr.snapshot()
    }
    fn diagnostic_tail(&self) -> Vec<String> {
        self.diagnostics.snapshot()
    }
}

pub(crate) fn product_window(app: &AppHandle) -> Option<tauri::WebviewWindow> {
    app.get_webview_window(MAIN_WINDOW)
        .or_else(|| app.get_webview_window(CLOUD_WINDOW))
}

/// Reloads after a page process ends, unless the page itself keeps failing.
#[cfg(target_os = "macos")]
#[derive(Default)]
struct PageReloads(Vec<Instant>);

#[cfg(target_os = "macos")]
impl PageReloads {
    const LIMIT: usize = 3;
    const WINDOW: Duration = Duration::from_secs(60);

    fn allow(&mut self, now: Instant) -> bool {
        self.0
            .retain(|at| now.saturating_duration_since(*at) < Self::WINDOW);
        if self.0.len() >= Self::LIMIT {
            return false;
        }
        self.0.push(now);
        true
    }
}

pub(crate) fn is_quitting(app: &AppHandle) -> bool {
    app.try_state::<Wrapper>()
        .is_some_and(|wrapper| wrapper.is_quitting())
}

pub(crate) fn show_product_window(app: &AppHandle) {
    if is_quitting(app) {
        return;
    }
    if let Some(window) = product_window(app) {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn status_text(text: &str) -> String {
    let mut text: String = text.chars().take(140).collect();
    if text.chars().count() == 140 {
        text.push('\u{2026}');
    }
    text
}

/// The wrapper's own bundled page, shown until the product is ready.
fn is_starting_page(url: &Url) -> bool {
    url.scheme() == "tauri" || (url.scheme() == "http" && url.host_str() == Some("tauri.localhost"))
}

/// WKWebView goes back a page when Backspace is pressed outside a text field,
/// which silently discards a half-filled form. Only text editing may use it.
/// The window listener runs after the page's own handlers, so a page that
/// gives Backspace a meaning still gets the key first.
const KEEP_PAGE_ON_BACKSPACE: &str = r#"
(() => {
  const untyped = new Set(['button', 'checkbox', 'color', 'file', 'image', 'radio', 'range', 'reset', 'submit']);
  window.addEventListener('keydown', (event) => {
    if (event.key !== 'Backspace' || event.defaultPrevented) return;
    const field = event.composedPath()[0];
    if (!(field instanceof Element)) return event.preventDefault();
    if (field instanceof HTMLElement && field.isContentEditable) return;
    if (field instanceof HTMLTextAreaElement && !field.readOnly && !field.disabled) return;
    if (field instanceof HTMLInputElement && !field.readOnly && !field.disabled && !untyped.has(field.type)) return;
    event.preventDefault();
  });
})();
"#;

/// Update tray text and (on first ready) point the window at the sidecar.
/// `ready_url` is the origin plus the manifest's owner route and the launch
/// secret query; the route answers with a redirect that carries the one-time owner link to the
/// webview, so this process never sees that link. Safe to call from any thread.
fn publish(app: &AppHandle, status: String, retryable: bool, ready_url: Option<String>) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        let wrapper = handle.state::<Wrapper>();
        if wrapper.is_quitting() {
            return;
        }
        if let Some(ui) = locked(&wrapper.tray).as_ref() {
            let _ = ui.status.set_text(&status);
            let _ = ui.retry.set_enabled(retryable);
            let _ = ui.tray.set_tooltip(Some(&status));
            #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
            if wrapper.lifecycle() == Lifecycle::RepairRequired {
                if let Some(update) = &ui.update {
                    let _ = update.set_enabled(false);
                }
            }
        }
        let Some(target) = ready_url else { return };
        let Some(window) = handle.get_webview_window(MAIN_WINDOW) else {
            return;
        };
        if let Ok(url) = target.parse() {
            crate::appearance::set_origin(&handle, &url);
            let _ = window.navigate(url);
        }
        // Only the first ready state raises the window; later restarts must
        // not pop it up if the user hid it.
        if !wrapper.shown_once.swap(true, Ordering::SeqCst) {
            show_product_window(&handle);
        }
    });
}

fn on_phase(
    app: &AppHandle,
    logger: &Logger,
    owner_route: Option<&str>,
    cloud_mode: bool,
    phase: &Phase,
) {
    logger.info(&format!("phase: {}", phase.status_line()));
    if cloud_mode {
        // Companion restarts update the tray only. The cloud window never
        // receives the companion URL or its per-launch owner-link secret.
        publish(
            app,
            status_text(&phase.status_line()),
            matches!(phase, Phase::Failed(_)),
            None,
        );
        return;
    }
    #[cfg(target_os = "macos")]
    TransactionPrint::update(app, |preview| {
        preview.set_port(match phase {
            Phase::Ready { port, .. } => Some(*port),
            _ => None,
        });
    });
    if let Some(documents) = app.try_state::<crate::document_ui::Documents>() {
        *locked(&documents.origin) = match phase {
            Phase::Ready { origin, .. } => origin.parse().ok(),
            _ => None,
        };
    }
    let (retryable, target) = match phase {
        Phase::Failed(_) => (true, None),
        Phase::Ready {
            origin,
            launch_secret,
            ..
        } => {
            // Origin and route only: neither the launch secret (the window URL's
            // query) nor the redirect's Location (which carries the owner token)
            // is logged.
            logger.info(&window_log_line(origin, owner_route));
            (false, Some(window_url(origin, owner_route, launch_secret)))
        }
        _ => (false, None),
    };
    publish(app, status_text(&phase.status_line()), retryable, target);
}

fn build_tray(app: &AppHandle, cloud_mode: bool) -> tauri::Result<TrayUi> {
    let status = MenuItem::with_id(
        app,
        "smrt-desktop:status",
        "Starting\u{2026}",
        false,
        None::<&str>,
    )?;
    let open_label = if cloud_mode { "Show Window" } else { "Open" };
    let open = MenuItem::with_id(app, TRAY_OPEN, open_label, true, None::<&str>)?;
    let retry = MenuItem::with_id(app, TRAY_RETRY, "Restart", false, None::<&str>)?;
    let quit = MenuItem::with_id(app, TRAY_QUIT, "Quit", true, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let menu = Menu::with_items(app, &[&status, &open, &retry, &separator])?;
    #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
    let update = if updater::configured(app) {
        let item = MenuItem::with_id(app, TRAY_UPDATE, "Check for Updates…", true, None::<&str>)?;
        menu.append(&item)?;
        Some(item)
    } else {
        None
    };
    menu.append(&quit)?;
    let tray = TrayIconBuilder::with_id("main")
        .icon(Image::from_bytes(TRAY_ICON)?)
        .tooltip("Starting\u{2026}")
        .menu(&menu)
        .on_menu_event(
            |app, event| match TrayAction::from_menu_id(event.id().as_ref()) {
                Some(TrayAction::ShowWindow) => show_product_window(app),
                Some(TrayAction::RestartCompanion) => {
                    let wrapper = app.state::<Wrapper>();
                    let supervisor = locked(&wrapper.supervisor);
                    if !wrapper.is_quitting() {
                        if let Some(supervisor) = supervisor.as_ref() {
                            supervisor.retry();
                        }
                    }
                }
                #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
                Some(TrayAction::CheckForUpdates) => updater::check(app),
                Some(TrayAction::Quit) => begin_quit(app),
                None => {}
            },
        )
        .build(app)?;
    Ok(TrayUi {
        tray,
        status,
        retry,
        #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
        update,
    })
}

/// Stop the sidecar (blocking) exactly once, then leave the process.
fn begin_quit(app: &AppHandle) {
    let wrapper = app.state::<Wrapper>();
    if !wrapper.start_quit() {
        return;
    }
    let handle = app.clone();
    let spawned = thread::Builder::new()
        .name("smrt-quit".into())
        .spawn(move || {
            stop_supervisor(&handle);
            handle.exit(0);
        });
    if spawned.is_err() {
        stop_supervisor(app);
        app.exit(0);
    }
}

fn stop_supervisor(app: &AppHandle) {
    let wrapper = app.state::<Wrapper>();
    let supervisor = locked(&wrapper.supervisor).take();
    if let Some(supervisor) = supervisor {
        supervisor.shutdown();
    }
}

#[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
pub(crate) fn install_update(
    app: &AppHandle,
    update: updater::VerifiedUpdate,
) -> Result<(), &'static str> {
    let wrapper = app.state::<Wrapper>();
    let supervisor = locked(&wrapper.supervisor).take();
    if let Some(previous) = &supervisor {
        if !previous.shutdown_confirmed() {
            *locked(&wrapper.supervisor) = supervisor;
            return Err(
                "The companion could not be stopped. Quit and reopen the app before trying again.",
            );
        }
    }

    let failure = match update.install() {
        Ok(()) => return Ok(()),
        Err(error) if wrapper.record_restore_failure(&error) => {
            publish(app, "Reinstall required".into(), false, None);
            #[cfg(target_os = "linux")]
            return Err("The package installation failed. Quit and repair or reinstall the app with your system package manager.");
            #[cfg(not(target_os = "linux"))]
            return Err(
                "The previous app could not be restored. Quit and manually reinstall the app.",
            );
        }
        #[cfg(target_os = "linux")]
        Err(tauri_plugin_updater::Error::Io(error))
            if error.kind() == io::ErrorKind::PermissionDenied =>
        {
            "The update was not authorized. Try again or use your system package manager."
        }
        Err(_) => "The update could not be installed. You can try again later.",
    };

    if let Some(previous) = supervisor {
        match previous.restart_stopped() {
            Ok(restarted) => *locked(&wrapper.supervisor) = Some(restarted),
            Err(_) => {
                publish(app, "Companion unavailable".into(), false, None);
                return Err("The update could not be installed and the companion could not restart. Quit and reopen the app.");
            }
        }
    }
    Err(failure)
}

fn build_local_window(
    app: &tauri::App,
    main_config: &tauri::utils::config::WindowConfig,
) -> Result<(), Box<dyn std::error::Error>> {
    #[cfg(target_os = "macos")]
    TransactionPrint::install(app.handle())?;
    let preference = crate::appearance::Preference::from_config(app.config())?;
    let material = crate::appearance::available(preference);
    let mut main_config = main_config.clone();
    main_config.transparent = material != crate::appearance::Material::None;
    main_config.window_effects = None;
    // Keep the OS-owned titlebar, caption buttons and resize affordances.
    main_config.decorations = true;
    app.manage(crate::document_ui::Documents::default());
    let documents_enabled = app
        .config()
        .plugins
        .0
        .get("smrt-desktop")
        .and_then(|v| v.get("privateDocuments"))
        .is_some();
    let action_key = if documents_enabled {
        let mut random = [0u8; 32];
        getrandom::fill(&mut random).map_err(|_| "document capability unavailable")?;
        random
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect::<String>()
    } else {
        String::new()
    };
    *locked(&app.state::<crate::document_ui::Documents>().action_key) = action_key.clone();
    let folder_picker = crate::folder_picker::FolderPicker::new()
        .map_err(|_| "folder picker capability unavailable")?;
    let folder_script = folder_picker.script();
    app.manage(folder_picker);
    let popup_app = app.handle().clone();
    let nav_app = app.handle().clone();
    let page = Arc::new(Mutex::new(None::<Url>));
    let loaded_page = page.clone();
    let permission_app = app.handle().clone();
    let main = tauri::WebviewWindowBuilder::from_config(app, &main_config)?
        .on_permission_request(move |_, kind| {
            crate::permissions::respond(
                kind,
                locked(&page).as_ref(),
                locked(
                    &permission_app
                        .state::<crate::document_ui::Documents>()
                        .origin,
                )
                .as_ref(),
            )
        })
        .on_page_load(move |window, _payload| {
            *locked(&loaded_page) = Some(_payload.url().clone());
            #[cfg(target_os = "macos")]
            TransactionPrint::update(window.app_handle(), |preview| match _payload.event() {
                // On WKWebView, Started is emitted at navigation commit.
                PageLoadEvent::Started => preview.committed(_payload.url()),
                PageLoadEvent::Finished => preview.finished(_payload.url()),
            });
            crate::appearance::schedule_refresh(window.app_handle());
            // Going back past the product's first page returns here, and
            // nothing would lead out again: the product is already running.
            if matches!(_payload.event(), PageLoadEvent::Finished)
                && is_starting_page(_payload.url())
                && window.state::<Wrapper>().shown_once.load(Ordering::SeqCst)
            {
                let _ = window.eval("history.forward()");
            }
        });
    let main = main.initialization_script(KEEP_PAGE_ON_BACKSPACE);
    let main = main.initialization_script(folder_script);
    let main = if documents_enabled {
        main.initialization_script(
            crate::document_ui::ANCHOR_SCRIPT
                .replace("__SMRT_PRIVATE_ACTION_CAPABILITY__", &action_key),
        )
        .on_new_window(move |_, _| {
            crate::document_ui::unsupported(&popup_app);
            tauri::webview::NewWindowResponse::Deny
        })
    } else {
        main
    };
    // Keep WebKit's download delegate absent: its shouldPerformDownload
    // path bypasses navigation policy before response-time download callbacks.
    // Trusted main-frame anchors use the guarded native retrieval instead.
    main.on_navigation(move |url| {
        if url.scheme() == crate::folder_picker::SCHEME {
            crate::folder_picker::action(&nav_app, url);
            return false;
        }
        if documents_enabled && url.scheme() == "smrt-private-document" {
            crate::document_ui::action(&nav_app, url);
            return false;
        }
        // Opt-out products retain the original navigation and popup behavior.
        let allowed = !documents_enabled
            || is_starting_page(url)
            || nav_app
                .state::<crate::document_ui::Documents>()
                .origin
                .lock()
                .unwrap()
                .as_ref()
                .is_some_and(|origin| {
                    url.origin() == origin.origin()
                        && url.username().is_empty()
                        && url.password().is_none()
                });
        #[cfg(target_os = "macos")]
        if allowed {
            TransactionPrint::update(&nav_app, PrintPreview::loading);
        }
        allowed
    })
    .build()?;
    Ok(())
}

fn setup(
    app: &mut tauri::App,
    cloud: Option<(CloudOrigin, [u8; 16])>,
) -> Result<(), Box<dyn std::error::Error>> {
    let handle = app.handle().clone();
    // The machine-local root, never the roaming one: on Windows `app_data_dir`
    // is `%APPDATA%` (Roaming), which would copy the SQLite files, pid and
    // socket state to other machines. On macOS and Linux the two coincide.
    let app_local_data_dir = app.path().app_local_data_dir()?;
    let resource_dir = app.path().resource_dir()?;
    let logger = Arc::new(Logger::new(app.path().app_log_dir()?, LOG_FILE));
    logger.info("wrapper starting");
    let product = app
        .config()
        .product_name
        .clone()
        .unwrap_or_else(|| app.package_info().name.clone());
    let inhibitor_name = product.clone();
    let host = Host::new(
        Arc::new(move || crate::idle_sleep::acquire(&inhibitor_name)),
        cloud.is_none(),
        logger.clone(),
    );
    app.manage(host.clone());

    app.manage(Wrapper::default());
    let mut main_config = app
        .config()
        .app
        .windows
        .iter()
        .find(|window| window.label == MAIN_WINDOW)
        .ok_or("missing main window configuration")?
        .clone();
    // Both windows carry the product's own name, not the wrapper's placeholder
    // title: the overlay's `productName`.
    main_config.title = product;
    let cloud_mode = cloud.is_some();
    crate::appearance::install(app, cloud_mode)?;
    if let Some((origin, profile_id)) = cloud {
        let log_line = origin.log_line();
        if let tauri::WebviewUrl::External(url) = origin.window_url() {
            crate::appearance::set_origin(&handle, &url);
        }
        main_config.transparent = false;
        main_config.window_effects = None;
        main_config.label = CLOUD_WINDOW.into();
        main_config.url = origin.window_url();
        tauri::WebviewWindowBuilder::from_config(app, &main_config)?
            .initialization_script(KEEP_PAGE_ON_BACKSPACE)
            .on_page_load(|window, _| crate::appearance::schedule_refresh(window.app_handle()))
            // A named store keeps cloud cookies across launches without
            // sharing the default profile used by the loopback window.
            .incognito(false)
            .data_store_identifier(profile_id)
            .devtools(false)
            .on_navigation(move |url| origin.permits(url))
            .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
            // A hosted page is not the companion: no microphone or camera.
            .on_permission_request(|_, kind| crate::permissions::respond(kind, None, None))
            .build()?;
        logger.info(&log_line);
        show_product_window(&handle);
    } else {
        build_local_window(app, &main_config)?;
    }
    crate::appearance::start(&handle);
    let ui = build_tray(&handle, cloud_mode)?;
    let wrapper = handle.state::<Wrapper>();
    *locked(&wrapper.tray) = Some(ui);
    // A termination signal during setup must wait until supervisor creation
    // either installs the handle or returns without a child.
    let mut supervisor_slot = locked(&wrapper.supervisor);
    spawn_signal_thread(&handle, logger.clone());

    let manifest = match read_manifest_file(&resource_dir.join(MANIFEST_FILE_NAME)) {
        Ok(manifest) => manifest,
        Err(message) => {
            logger.error(&format!("manifest: {message}"));
            publish(
                &handle,
                status_text(&format!("Unavailable: {message}")),
                false,
                None,
            );
            return Ok(());
        }
    };
    let data_dir = match resolve_data_dir(&app_local_data_dir, &manifest.data_directory) {
        Ok(path) => path,
        Err(error) => {
            logger.error(&format!("data directory: {error}"));
            publish(
                &handle,
                status_text(&format!("Unavailable: {error}")),
                false,
                None,
            );
            return Ok(());
        }
    };

    let owner_route = manifest.owner_claim_route.clone();
    if let Some(documents) = handle.try_state::<crate::document_ui::Documents>() {
        *locked(&documents.owner_route) = owner_route.clone();
    }
    let config = SupervisorConfig {
        log_failure_output: std::env::var_os(LOG_OUTPUT_ENV).is_some_and(|v| v == "1"),
        ..SupervisorConfig::default()
    };
    let listener_app = handle.clone();
    let listener_log = logger.clone();
    let supervisor = Supervisor::start(SupervisorParams {
        manifest,
        resource_dir,
        data_dir,
        inherited_env: utf8_env(std::env::vars_os()),
        launcher: Arc::new(TauriLauncher {
            app: handle.clone(),
            host,
        }),
        logger,
        config,
        listener: Arc::new(move |phase| {
            on_phase(
                &listener_app,
                &listener_log,
                owner_route.as_deref(),
                cloud_mode,
                phase,
            )
        }),
    })?;
    *supervisor_slot = Some(supervisor);
    Ok(())
}

/// Keep only environment pairs whose name and value are both valid Unicode.
///
/// `std::env::vars()` panics on anything else, which on Linux is a realistic
/// environment; a skipped pair is simply not inherited by the sidecar.
fn utf8_env(vars: impl IntoIterator<Item = (OsString, OsString)>) -> Vec<(String, String)> {
    vars.into_iter()
        .filter_map(|(key, value)| Some((key.into_string().ok()?, value.into_string().ok()?)))
        .collect()
}

/// Turn SIGTERM/SIGINT/SIGHUP into an orderly quit; a second signal while the
/// quit is still running forces the issue.
fn spawn_signal_thread(app: &AppHandle, logger: Arc<Logger>) {
    let app = app.clone();
    let _ = thread::Builder::new()
        .name("smrt-signals".into())
        .spawn(move || {
            while let Some(signal) = wait_for_termination_signal() {
                if app.state::<Wrapper>().is_quitting() {
                    logger.warn(&format!("signal {signal} during quit; killing the sidecar"));
                    emergency_kill();
                    std::process::exit(1);
                }
                logger.info(&format!("signal {signal}: quitting"));
                begin_quit(&app);
            }
        });
}

/// Kill the sidecar if the main thread dies of a panic, so it is not orphaned
/// holding the data directory's writer lease.
fn install_panic_hook() {
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        if thread::current().name() == Some("main") {
            emergency_kill();
        }
        previous(info);
    }));
}

/// Product opt-in; existing tray apps keep their hide-on-close behavior.
fn quits_on_close(config: Option<&serde_json::Value>) -> bool {
    config
        .and_then(|value| value.get("closeBehavior"))
        .and_then(|value| value.as_str())
        == Some("quit")
}

fn cloud_launch(
    config: &tauri::utils::config::Config,
) -> Result<Option<(CloudOrigin, [u8; 16])>, &'static str> {
    let Some(origin) = CloudOrigin::from_config(config)? else {
        return Ok(None);
    };
    #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
    {
        crate::cloud::macos::require_named_store()?;
        let profile_id = crate::cloud::macos::profile_id(&config.identifier, &origin)?;
        Ok(Some((origin, profile_id)))
    }
    #[cfg(not(all(target_os = "macos", target_arch = "aarch64")))]
    {
        let _ = origin;
        Err("cloudOrigin requires Darwin arm64")
    }
}

/// Run the desktop wrapper.
pub(crate) fn desktop_context() -> tauri::Context<Wry> {
    tauri::generate_context!()
}

pub fn run() {
    // Before any other thread exists, so every thread inherits the mask.
    block_termination_signals();
    install_panic_hook();
    let context = desktop_context();
    let cloud = match cloud_launch(context.config()) {
        Ok(cloud) => cloud,
        Err(error) => {
            eprintln!("smrt-desktop-wrapper failed to start: {error}");
            std::process::exit(1);
        }
    };
    let mut builder = tauri::Builder::default();
    if cloud.is_none() {
        builder =
            builder.register_uri_scheme_protocol("smrt-document", crate::document_ui::protocol);
    }
    // Must be registered first. A second launch focuses the first window.
    builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
        show_product_window(app);
    }));
    #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
    if let Some(updater) = updater::native_plugin(context.config()) {
        builder = builder.plugin(updater);
    }
    #[cfg(target_os = "macos")]
    {
        let page_reloads = Mutex::new(PageReloads::default());
        builder = builder
            .on_menu_event(|app, event| TransactionPrint::on_menu_event(app, &event))
            .on_web_content_process_terminate(move |webview| {
                if webview.label() == MAIN_WINDOW {
                    TransactionPrint::update(webview.app_handle(), PrintPreview::loading);
                }
                // macOS may end a page's process to reclaim memory. Nothing else
                // loads the page again, which leaves an empty window.
                if locked(&page_reloads).allow(Instant::now()) {
                    let _ = webview.reload();
                }
            });
    }
    let app = builder
        .plugin(tauri_plugin_shell::init())
        .setup(move |app| setup(app, cloud))
        .on_window_event(|window, event| {
            #[cfg(target_os = "macos")]
            if window.label() == MAIN_WINDOW && matches!(event, WindowEvent::Focused(_)) {
                TransactionPrint::refresh_menu(window.app_handle());
            }
            if matches!(
                event,
                WindowEvent::ThemeChanged(_) | WindowEvent::Focused(true)
            ) {
                crate::appearance::schedule_refresh(window.app_handle());
            }
            if let WindowEvent::CloseRequested { api, .. } = event {
                let handle = window.app_handle();
                let quitting = handle
                    .try_state::<Wrapper>()
                    .is_some_and(|wrapper| wrapper.is_quitting());
                let local_quits_on_close =
                    quits_on_close(handle.config().plugins.0.get("smrt-desktop"));
                match close_action(window.label(), quitting, local_quits_on_close) {
                    CloseAction::Hide => {
                        api.prevent_close();
                        let _ = window.hide();
                    }
                    CloseAction::Quit => {
                        api.prevent_close();
                        begin_quit(handle);
                    }
                    CloseAction::Allow => {}
                }
            }
        })
        .build(context);
    let app = match app {
        Ok(app) => app,
        Err(error) => {
            eprintln!("smrt-desktop-wrapper failed to start: {error}");
            std::process::exit(1);
        }
    };
    app.run(|handle, event| match event {
        // `None` means the user asked to quit (for example Cmd+Q); stop the
        // sidecar first. `Some` is our own `exit()` after shutdown.
        RunEvent::ExitRequested { api, code, .. } if code.is_none() => {
            api.prevent_exit();
            begin_quit(handle);
        }
        #[cfg(target_os = "macos")]
        RunEvent::Reopen {
            has_visible_windows: false,
            ..
        } if handle.get_webview_window(CLOUD_WINDOW).is_some() => {
            show_product_window(handle);
        }
        RunEvent::Exit => {
            crate::appearance::stop();
            stop_supervisor(handle);
        }
        _ => {}
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(target_os = "macos")]
    #[test]
    fn a_page_that_keeps_failing_stops_reloading_for_a_minute() {
        let start = Instant::now();
        let mut reloads = PageReloads::default();
        for second in 0..3 {
            assert!(reloads.allow(start + Duration::from_secs(second)));
        }
        assert!(!reloads.allow(start + Duration::from_secs(3)));
        assert!(reloads.allow(start + Duration::from_secs(60)));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn transaction_print_route_accepts_only_the_preview_contract() {
        let route = "http://127.0.0.1:40123/m/Farm.Sale:Draft/9831-4_print/print";
        for suffix in [
            "",
            "?paper=a4",
            "?paper=letter",
            "?draft=invoice",
            "?paper=a4&draft=invoice",
            "?draft=invoice&paper=letter",
        ] {
            let url = format!("{route}{suffix}").parse().unwrap();
            assert!(transaction_print_route(&url, Some(40123)), "{url}");
        }

        for suffix in [
            "?",
            "?paper=legal",
            "?paper=a4&paper=letter",
            "?lang=es",
            "?paper=A4",
            "?draft=Invoice",
            "?draft=purchase-order",
            "?draft=invoice&draft=invoice",
            "?paper=%61%34",
            "?paper=a4&",
            "?paper=a4&launchSecret=test",
            "?paper=a4;lang=en",
            "#",
            "#preview",
            "/",
        ] {
            let url = format!("{route}{suffix}").parse().unwrap();
            assert!(!transaction_print_route(&url, Some(40123)), "{url}");
        }

        for url in [
            "https://127.0.0.1:40123/m/Sales/id/print",
            "http://127.0.0.2:40123/m/Sales/id/print",
            "http://127.0.0.1.evil.test:40123/m/Sales/id/print",
            "http://localhost:40123/m/Sales/id/print",
            "http://[::1]:40123/m/Sales/id/print",
            "http://127.0.0.1:40124/m/Sales/id/print",
            "http://127.0.0.1/m/Sales/id/print",
            "http://user:password@127.0.0.1:40123/m/Sales/id/print",
            "http://user@127.0.0.1:40123/m/Sales/id/print",
            "http://127.0.0.1:40123/m//id/print",
            "http://127.0.0.1:40123/m/Sales//print",
            "http://127.0.0.1:40123/m/Sales/id",
            "http://127.0.0.1:40123/m/Sales/new/print",
            "http://127.0.0.1:40123/m/Sales/one%2ftwo/print",
            "http://127.0.0.1:40123/m/Sales/one%5Ctwo/print",
            "http://127.0.0.1:40123/m/Sales/one%252ftwo/print",
            "http://127.0.0.1:40123/m/Sales/id/print/extra",
            "http://127.0.0.1:40123/prefix/m/Sales/id/print",
        ] {
            assert!(
                !transaction_print_route(&url.parse().unwrap(), Some(40123)),
                "{url}"
            );
        }
        let long_id = "a".repeat(129);
        let url = format!("http://127.0.0.1:40123/m/Sales/{long_id}/print");
        assert!(!transaction_print_route(&url.parse().unwrap(), Some(40123)));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn transaction_print_readiness_requires_a_current_finished_document() {
        let mut preview = PrintPreview::default();
        let a4 = "http://127.0.0.1:40123/m/Sales/id/print?paper=a4"
            .parse()
            .unwrap();
        let letter = "http://127.0.0.1:40123/m/Sales/id/print?paper=letter"
            .parse()
            .unwrap();
        preview.committed(&a4);
        preview.finished(&a4);
        assert!(!preview.permits(&a4));

        preview.set_port(Some(40123));
        preview.finished(&a4);
        assert!(!preview.permits(&a4));
        preview.committed(&a4);
        assert!(!preview.permits(&a4));
        preview.finished(&a4);
        assert!(preview.permits(&a4));
        assert!(!preview.permits(&letter));
        preview.loading();
        assert!(!preview.permits(&a4));
        preview.committed(&letter);
        preview.finished(&a4);
        assert!(!preview.permits(&a4));
        assert!(!preview.permits(&letter));
        preview.committed(&letter);
        preview.finished(&letter);
        assert!(preview.permits(&letter));

        preview.set_port(None);
        preview.committed(&letter);
        preview.finished(&letter);
        assert!(!preview.permits(&letter));
        preview.set_port(Some(40124));
        preview.committed(&letter);
        preview.finished(&letter);
        assert!(!preview.permits(&letter));
        preview.set_port(Some(40123));
        preview.committed(&letter);
        preview.set_port(None);
        preview.set_port(Some(40123));
        preview.finished(&letter);
        assert!(
            !preview.permits(&letter),
            "a reused port still requires a load"
        );
    }

    /// D7 (owner-confirmed): the data directory and the
    /// log live under `app_local_data_dir`. Tauri's `app_data_dir` is Roaming
    /// on Windows; SQLite and pid/socket state must not roam. This guards the
    /// non-test source from calling the roaming resolver again.
    #[test]
    fn wrapper_state_uses_the_local_data_dir_never_the_roaming_one() {
        let source = include_str!("app.rs");
        let production = source
            .split("\n#[cfg(test)]\nmod tests")
            .next()
            .expect("split always yields a first part");
        let roaming_call = [".app_data", "_dir("].concat();
        assert!(
            !production.contains(&roaming_call),
            "app.rs must resolve the data directory with app_local_data_dir"
        );
        assert!(production.contains(".app_local_data_dir()"));
    }

    #[test]
    fn only_the_bundled_page_counts_as_the_starting_page() {
        for own in ["tauri://localhost/", "http://tauri.localhost/index.html"] {
            assert!(is_starting_page(&Url::parse(own).unwrap()));
        }
        for product in ["http://127.0.0.1:4797/", "https://example.test/"] {
            assert!(!is_starting_page(&Url::parse(product).unwrap()));
        }
    }

    #[test]
    fn close_behavior_defaults_to_hide_and_quit_is_explicit() {
        assert!(!quits_on_close(None));
        assert!(!quits_on_close(Some(
            &serde_json::json!({"closeBehavior":"hide"})
        )));
        assert!(quits_on_close(Some(
            &serde_json::json!({"closeBehavior":"quit"})
        )));
    }

    #[test]
    fn cloud_close_hides_even_with_legacy_quit_configuration() {
        for local_quits in [false, true] {
            assert_eq!(
                close_action(CLOUD_WINDOW, false, local_quits),
                CloseAction::Hide
            );
            assert_eq!(
                close_action(CLOUD_WINDOW, true, local_quits),
                CloseAction::Allow
            );
        }
        assert_eq!(close_action(MAIN_WINDOW, false, false), CloseAction::Hide);
        assert_eq!(close_action(MAIN_WINDOW, false, true), CloseAction::Quit);
        assert_eq!(close_action(MAIN_WINDOW, true, true), CloseAction::Allow);
        assert_eq!(
            close_action("private-pdf-7", false, true),
            CloseAction::Allow
        );
    }

    #[test]
    fn tray_accepts_only_the_wrappers_namespaced_actions() {
        assert_eq!(
            TrayAction::from_menu_id(TRAY_OPEN),
            Some(TrayAction::ShowWindow)
        );
        assert_eq!(
            TrayAction::from_menu_id(TRAY_RETRY),
            Some(TrayAction::RestartCompanion)
        );
        assert_eq!(TrayAction::from_menu_id(TRAY_QUIT), Some(TrayAction::Quit));
        for unknown in ["", "quit", "open", "retry", "smrt-desktop:status"] {
            assert_eq!(TrayAction::from_menu_id(unknown), None);
        }
    }

    #[test]
    fn duplicate_quit_requests_admit_one_shutdown() {
        let wrapper = Wrapper::default();
        assert!(!wrapper.is_quitting());
        let admitted = thread::scope(|scope| {
            let first = scope.spawn(|| wrapper.start_quit());
            let second = scope.spawn(|| wrapper.start_quit());
            usize::from(first.join().unwrap()) + usize::from(second.join().unwrap())
        });
        assert_eq!(admitted, 1);
        assert!(wrapper.is_quitting());
        assert!(!wrapper.start_quit());
    }

    #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
    #[test]
    fn tray_update_is_a_distinct_native_action() {
        assert_eq!(
            TrayAction::from_menu_id(TRAY_UPDATE),
            Some(TrayAction::CheckForUpdates)
        );
        assert_eq!(TrayAction::from_menu_id("plugin:updater|check"), None);
    }

    #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
    #[test]
    fn cancel_or_check_failure_allows_another_check_and_quit_cancels_install() {
        use Lifecycle::*;
        let wrapper = Wrapper::default();
        assert!(wrapper.transition(Running, CheckingForUpdate));
        assert!(!wrapper.transition(Running, CheckingForUpdate));
        assert!(wrapper.transition(CheckingForUpdate, Running));
        assert!(wrapper.transition(Running, CheckingForUpdate));
        assert!(wrapper.start_quit());
        assert!(!wrapper.transition(CheckingForUpdate, InstallingUpdate));
        assert!(!wrapper.transition(CheckingForUpdate, Running));
        assert_eq!(wrapper.lifecycle(), Quitting);
    }

    #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
    #[test]
    fn an_admitted_install_owns_shutdown_and_failure_reenables_quit() {
        use Lifecycle::*;
        let wrapper = Wrapper::default();
        assert!(wrapper.transition(Running, CheckingForUpdate));
        assert!(wrapper.transition(CheckingForUpdate, InstallingUpdate));
        assert!(!wrapper.transition(Running, CheckingForUpdate));
        assert!(!wrapper.start_quit());
        let error = tauri_plugin_updater::Error::Io(io::Error::other("replace failed"));
        assert!(!wrapper.record_restore_failure(&error));
        assert!(wrapper.transition(InstallingUpdate, CheckingForUpdate));
        assert!(wrapper.start_quit());
    }

    #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
    #[test]
    fn failed_bundle_restore_blocks_further_updates_and_allows_quit_without_a_companion() {
        use Lifecycle::*;
        let wrapper = Wrapper::default();
        assert!(wrapper.transition(Running, CheckingForUpdate));
        assert!(wrapper.transition(CheckingForUpdate, InstallingUpdate));
        let error = tauri_plugin_updater::Error::PreviousAppNotRestored("previous.app".into());
        assert!(wrapper.record_restore_failure(&error));
        assert_eq!(wrapper.lifecycle(), RepairRequired);
        // Neither an already-dispatched check nor finishing and dismissing the
        // native error dialog may return to the runnable state.
        assert!(!wrapper.transition(Running, CheckingForUpdate));
        assert!(!wrapper.transition(InstallingUpdate, CheckingForUpdate));
        assert!(!wrapper.transition(CheckingForUpdate, Running));
        assert!(!wrapper.transition(Running, CheckingForUpdate));
        assert!(locked(&wrapper.supervisor).is_none());
        assert!(wrapper.start_quit());
        assert_eq!(wrapper.lifecycle(), Quitting);
    }

    #[test]
    fn valid_pairs_are_kept_in_order() {
        let kept = utf8_env([
            (OsString::from("A"), OsString::from("1")),
            (OsString::from("B"), OsString::from("")),
        ]);
        assert_eq!(
            kept,
            vec![
                ("A".to_owned(), "1".to_owned()),
                ("B".to_owned(), String::new())
            ]
        );
    }

    #[cfg(unix)]
    #[test]
    fn non_utf8_names_and_values_are_skipped_instead_of_panicking() {
        use std::os::unix::ffi::OsStringExt;
        let bad = || OsString::from_vec(vec![b'x', 0xff, 0xfe]);
        let kept = utf8_env([
            (OsString::from("GOOD"), OsString::from("yes")),
            (bad(), OsString::from("value")),
            (OsString::from("BAD_VALUE"), bad()),
            (OsString::from("ALSO_GOOD"), OsString::from("ok")),
        ]);
        assert_eq!(
            kept,
            vec![
                ("GOOD".to_owned(), "yes".to_owned()),
                ("ALSO_GOOD".to_owned(), "ok".to_owned())
            ]
        );
    }
}
