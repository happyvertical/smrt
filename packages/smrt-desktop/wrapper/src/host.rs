//! The private channel between the wrapper and the sidecar it started.
//!
//! It runs over the sidecar's own stdin and stdout pipes. There is no socket,
//! port, file or IPC command, so a web page, an agent with an MCP token or
//! another user of the computer has nothing to connect to.
//!
//! ```text
//! wrapper -> sidecar stdin   {"type":"hello","protocol":1,"token":"<per launch>"}
//! sidecar stdout -> wrapper  @smrt-desktop-host {"token":...,"id":"1","method":"idle-sleep.acquire","lease":...}
//! wrapper -> sidecar stdin   {"type":"reply","id":"1","ok":true}
//! wrapper -> sidecar stdin   {"type":"folder-pick","ticket":...,"status":"picked","path":...}
//! ```
//!
//! The token exists because stdout also carries logs: a request that gets a
//! crafted line logged must not become a command. It is sent only over stdin,
//! never in the environment, and frames never reach an output tail or the log.
//!
//! The pipe also tells the sidecar that this process is gone. The OS closes
//! the write end however the wrapper dies, and the client in
//! `@happyvertical/smrt-desktop/host` turns that into an orderly stop.

use std::collections::BTreeSet;
use std::io;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread;
use std::time::Duration;

use serde_json::{json, Value};

use crate::env::LaunchSecret;
use crate::idle_sleep::{InhibitError, InhibitionGuard};
use crate::log::Logger;

/// Tells the sidecar that its stdin and stdout carry this channel. Not a
/// secret. Set by the launchers only, over any inherited value.
pub const HOST_CHANNEL_ENV: &str = "SMRT_DESKTOP_HOST_CHANNEL";
/// The value of [`HOST_CHANNEL_ENV`] for this protocol.
pub const HOST_CHANNEL_VERSION: &str = "stdio-1";
/// Marks a stdout line, or the rest of one, as a frame.
pub const FRAME_PREFIX: &str = "@smrt-desktop-host ";

/// Unused folder offers kept; the oldest is dropped first.
const MAX_OFFERS: usize = 32;
/// How often a held lease checks that the sidecar still exists. The exit event
/// waits for every holder of the output pipes, so a crashed sidecar's
/// surviving child could otherwise keep the computer awake.
const LIVENESS_INTERVAL: Duration = Duration::from_secs(1);

/// Takes the OS idle-sleep inhibitor.
pub type Inhibit = Arc<dyn Fn() -> Result<InhibitionGuard, InhibitError> + Send + Sync>;

fn guard<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|p| p.into_inner())
}

/// What this wrapper offers every sidecar it launches.
pub struct Host {
    inhibit: Inhibit,
    /// False where no local window exists to start a pick (cloud mode).
    folder_picker: bool,
    logger: Arc<Logger>,
    current: Mutex<Option<HostChannel>>,
}

impl Host {
    /// Describe the host. Nothing runs until [`Host::open`].
    pub fn new(inhibit: Inhibit, folder_picker: bool, logger: Arc<Logger>) -> Arc<Self> {
        Arc::new(Self {
            inhibit,
            folder_picker,
            logger,
            current: Mutex::new(None),
        })
    }

    /// Open the channel to a sidecar that was just spawned. `write` puts bytes
    /// on its stdin and may block until the sidecar reads them.
    pub fn open(
        self: &Arc<Self>,
        pid: u32,
        write: impl FnMut(&[u8]) -> io::Result<()> + Send + 'static,
    ) -> io::Result<HostChannel> {
        let token = LaunchSecret::generate()
            .map_err(|_| io::Error::other("the OS random source failed"))?;
        let (tasks, queue) = channel();
        let channel = HostChannel(Arc::new(Shared {
            token,
            tasks,
            host: self.clone(),
            state: Mutex::default(),
            warned: AtomicBool::new(false),
        }));
        let worker = channel.clone();
        let sidecar = Process::watch(pid);
        thread::Builder::new()
            .name("smrt-sidecar-host".into())
            .spawn(move || worker.serve(&queue, sidecar, write))?;
        if let Some(previous) = guard(&self.current).replace(channel.clone()) {
            previous.close();
        }
        Ok(channel)
    }

    /// Take the offer that a click in the window named. One use only.
    pub fn claim_folder_offer(&self, ticket: &str) -> Option<FolderOffer> {
        let channel = guard(&self.current).clone()?;
        let mut state = guard(&channel.0.state);
        let index = state
            .offers
            .iter()
            .position(|offer| offer.ticket == ticket)?;
        let offer = state.offers.remove(index);
        drop(state);
        Some(FolderOffer {
            channel,
            offer: Some(offer),
        })
    }
}

#[derive(Debug)]
struct Offer {
    ticket: String,
    title: Option<String>,
}

/// A claimed folder pick. Dropping it unfinished reports a cancel.
pub struct FolderOffer {
    channel: HostChannel,
    offer: Option<Offer>,
}

impl FolderOffer {
    /// The dialog title the sidecar asked for.
    pub fn title(&self) -> Option<&str> {
        self.offer.as_ref()?.title.as_deref()
    }

    /// Send the outcome to the sidecar, and to nothing else.
    pub fn finish(mut self, picked: Option<&std::path::Path>) {
        self.send(picked);
    }

    fn send(&mut self, picked: Option<&std::path::Path>) {
        let Some(offer) = self.offer.take() else {
            return;
        };
        let mut frame = json!({ "type": "folder-pick", "ticket": offer.ticket });
        match picked.map(|path| path.to_str()) {
            Some(Some(path)) => {
                frame["status"] = "picked".into();
                frame["path"] = path.into();
            }
            // A lossy conversion would name some other folder.
            Some(None) => frame["status"] = "failed".into(),
            None => frame["status"] = "cancelled".into(),
        }
        let _ = self.channel.0.tasks.send(Task::Send(frame));
    }
}

impl Drop for FolderOffer {
    fn drop(&mut self) {
        self.send(None);
    }
}

enum Task {
    Request(Value),
    Send(Value),
    Close,
}

#[derive(Default)]
struct State {
    closed: bool,
    leases: BTreeSet<String>,
    /// Present exactly while `leases` is not empty.
    inhibition: Option<InhibitionGuard>,
    offers: Vec<Offer>,
}

struct Shared {
    token: LaunchSecret,
    tasks: Sender<Task>,
    host: Arc<Host>,
    state: Mutex<State>,
    warned: AtomicBool,
}

/// The channel to one sidecar process. Clones share it.
#[derive(Clone)]
pub struct HostChannel(Arc<Shared>);

impl HostChannel {
    /// Take a frame out of one stdout line. Returns what is left to treat as
    /// ordinary output, or `None` when nothing is.
    pub fn accept<'a>(&self, line: &'a str) -> Option<&'a str> {
        let Some(at) = line.find(FRAME_PREFIX) else {
            return Some(line);
        };
        let frame = serde_json::from_str::<Value>(line[at + FRAME_PREFIX.len()..].trim())
            .ok()
            .filter(|frame| frame["token"] == self.0.token.expose());
        match frame {
            Some(frame) => {
                let _ = self.0.tasks.send(Task::Request(frame));
            }
            None if !self.0.warned.swap(true, Ordering::Relaxed) => self
                .0
                .host
                .logger
                .warn("ignored a host request without this launch's token"),
            None => {}
        }
        (at > 0).then(|| &line[..at])
    }

    /// End every lease and offer. Called when the sidecar exits or is dropped;
    /// idempotent, and never waits for the sidecar.
    pub fn close(&self) {
        let inhibition = {
            let mut state = guard(&self.0.state);
            state.closed = true;
            state.leases.clear();
            state.offers.clear();
            state.inhibition.take()
        };
        self.end(inhibition);
        let _ = self.0.tasks.send(Task::Close);
    }

    fn end(&self, inhibition: Option<InhibitionGuard>) {
        if inhibition.is_some() {
            drop(inhibition);
            self.0.host.logger.info("idle sleep allowed again");
        }
    }

    fn serve(
        &self,
        queue: &Receiver<Task>,
        sidecar: Process,
        mut write: impl FnMut(&[u8]) -> io::Result<()>,
    ) {
        let mut send = |frame: Value| {
            // The sidecar may be gone already; its exit is handled elsewhere.
            let _ = write(format!("{frame}\n").as_bytes());
        };
        send(json!({ "type": "hello", "protocol": 1, "token": self.0.token.expose() }));
        loop {
            let task = if guard(&self.0.state).inhibition.is_some() {
                match queue.recv_timeout(LIVENESS_INTERVAL) {
                    Ok(task) => task,
                    Err(RecvTimeoutError::Timeout) if sidecar.is_gone() => {
                        self.close();
                        continue;
                    }
                    Err(RecvTimeoutError::Timeout) => continue,
                    Err(RecvTimeoutError::Disconnected) => return,
                }
            } else {
                match queue.recv() {
                    Ok(task) => task,
                    Err(_) => return,
                }
            };
            match task {
                Task::Close => return,
                Task::Send(frame) => send(frame),
                Task::Request(request) => {
                    let mut reply = match self.handle(&request) {
                        Ok(()) => json!({ "ok": true }),
                        Err((code, message)) => {
                            json!({ "ok": false, "code": code, "message": message })
                        }
                    };
                    reply["type"] = "reply".into();
                    reply["id"] = request["id"].clone();
                    send(reply);
                }
            }
        }
    }

    fn handle(&self, request: &Value) -> Result<(), (&'static str, String)> {
        let invalid = || {
            (
                "invalid-request",
                "the host request is not valid".to_owned(),
            )
        };
        // Lease and ticket names come from the client's random source.
        let name = |field: &str| {
            request[field]
                .as_str()
                .filter(|name| (1..=128).contains(&name.len()))
                .map(str::to_owned)
                .ok_or_else(invalid)
        };
        match request["method"].as_str() {
            Some("idle-sleep.acquire") => self.acquire(name("lease")?),
            Some("idle-sleep.release") => {
                let lease = name("lease")?;
                let inhibition = {
                    let mut state = guard(&self.0.state);
                    state.leases.remove(&lease);
                    state
                        .leases
                        .is_empty()
                        .then(|| state.inhibition.take())
                        .flatten()
                };
                self.end(inhibition);
                Ok(())
            }
            Some("folder.offer") => {
                if !self.0.host.folder_picker {
                    return Err((
                        "unsupported",
                        "this app has no local window to pick a folder in".into(),
                    ));
                }
                let offer = Offer {
                    ticket: name("ticket")?,
                    title: request["title"].as_str().map(|title| {
                        title
                            .chars()
                            .filter(|c| !c.is_control())
                            .take(120)
                            .collect()
                    }),
                };
                let mut state = guard(&self.0.state);
                if state.closed {
                    return Err(invalid());
                }
                let dropped =
                    (state.offers.len() == MAX_OFFERS).then(|| state.offers.remove(0).ticket);
                state.offers.push(offer);
                drop(state);
                if let Some(ticket) = dropped {
                    let _ = self.0.tasks.send(Task::Send(
                        json!({ "type": "folder-pick", "ticket": ticket, "status": "expired" }),
                    ));
                }
                Ok(())
            }
            Some("folder.withdraw") => {
                let ticket = name("ticket")?;
                guard(&self.0.state)
                    .offers
                    .retain(|offer| offer.ticket != ticket);
                Ok(())
            }
            _ => Err(invalid()),
        }
    }

    fn acquire(&self, lease: String) -> Result<(), (&'static str, String)> {
        // Only this thread adds an inhibition; `close` can only take it.
        let held = guard(&self.0.state).inhibition.is_some();
        let taken = if held {
            None
        } else {
            match (self.0.host.inhibit)() {
                Ok(inhibition) => Some(inhibition),
                Err(error) => {
                    self.0
                        .host
                        .logger
                        .error(&format!("idle sleep could not be blocked: {error}"));
                    return Err((error.code(), error.to_string()));
                }
            }
        };
        let mut state = guard(&self.0.state);
        if state.closed {
            return Err(("failed", "the sidecar is stopping".into()));
        }
        if let Some(inhibition) = taken {
            state.inhibition = Some(inhibition);
            self.0
                .host
                .logger
                .info("idle sleep blocked while jobs run; the display may still turn off");
        }
        state.leases.insert(lease);
        Ok(())
    }
}

/// Watches the sidecar process itself, not its output pipes.
struct Process {
    #[cfg(unix)]
    pid: u32,
    #[cfg(windows)]
    handle: Option<std::os::windows::io::OwnedHandle>,
}

impl Process {
    #[cfg(unix)]
    fn watch(pid: u32) -> Self {
        Self { pid }
    }

    #[cfg(unix)]
    fn is_gone(&self) -> bool {
        let Ok(pid) = libc::pid_t::try_from(self.pid) else {
            return false;
        };
        // SAFETY: signal 0 only checks for existence.
        let missing = unsafe { libc::kill(pid, 0) } != 0;
        missing && io::Error::last_os_error().raw_os_error() == Some(libc::ESRCH)
    }

    #[cfg(windows)]
    fn watch(pid: u32) -> Self {
        use std::os::windows::io::{FromRawHandle, OwnedHandle};
        use windows::Win32::System::Threading::{OpenProcess, PROCESS_SYNCHRONIZE};
        // SAFETY: a returned handle is owned by nothing else.
        let handle = unsafe { OpenProcess(PROCESS_SYNCHRONIZE, false, pid) }
            .ok()
            .map(|handle| unsafe { OwnedHandle::from_raw_handle(handle.0) });
        Self { handle }
    }

    #[cfg(windows)]
    fn is_gone(&self) -> bool {
        use std::os::windows::io::AsRawHandle;
        use windows::Win32::Foundation::{HANDLE, WAIT_OBJECT_0};
        use windows::Win32::System::Threading::WaitForSingleObject;
        self.handle.as_ref().is_some_and(|handle| {
            // SAFETY: the handle is open and has SYNCHRONIZE access.
            unsafe { WaitForSingleObject(HANDLE(handle.as_raw_handle()), 0) == WAIT_OBJECT_0 }
        })
    }

    #[cfg(not(any(unix, windows)))]
    fn watch(_pid: u32) -> Self {
        Self {}
    }

    #[cfg(not(any(unix, windows)))]
    fn is_gone(&self) -> bool {
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicU32;
    use std::time::Instant;

    struct Fixture {
        host: Arc<Host>,
        channel: HostChannel,
        sent: Arc<Mutex<Vec<Value>>>,
        /// Inhibitors held now.
        held: Arc<AtomicU32>,
        acquired: Arc<AtomicU32>,
        logger: Arc<Logger>,
    }

    struct Held(Arc<AtomicU32>);
    impl Drop for Held {
        fn drop(&mut self) {
            self.0.fetch_sub(1, Ordering::SeqCst);
        }
    }

    fn fixture(pid: u32, folder_picker: bool, error: Option<InhibitError>) -> Fixture {
        static N: AtomicU32 = AtomicU32::new(0);
        let dir = std::env::temp_dir().join(format!(
            "smrt-host-{}-{}",
            std::process::id(),
            N.fetch_add(1, Ordering::SeqCst)
        ));
        let logger = Arc::new(Logger::new(dir, "supervisor.log"));
        let held = Arc::new(AtomicU32::new(0));
        let acquired = Arc::new(AtomicU32::new(0));
        let (count, total) = (held.clone(), acquired.clone());
        let host = Host::new(
            Arc::new(move || {
                if let Some(error) = &error {
                    return Err(error.clone());
                }
                count.fetch_add(1, Ordering::SeqCst);
                total.fetch_add(1, Ordering::SeqCst);
                Ok(Box::new(Held(count.clone())))
            }),
            folder_picker,
            logger.clone(),
        );
        let sent = Arc::new(Mutex::new(Vec::new()));
        let sink = sent.clone();
        let channel = host
            .open(pid, move |bytes| {
                guard(&sink).push(serde_json::from_slice(bytes).unwrap());
                Ok(())
            })
            .unwrap();
        Fixture {
            host,
            channel,
            sent,
            held,
            acquired,
            logger,
        }
    }

    fn until(what: &str, check: impl Fn() -> bool) {
        let deadline = Instant::now() + Duration::from_secs(5);
        while !check() {
            assert!(Instant::now() < deadline, "timed out: {what}");
            thread::sleep(Duration::from_millis(5));
        }
    }

    impl Fixture {
        fn call(&self, id: &str, mut frame: Value) -> Value {
            frame["id"] = id.into();
            frame["token"] = self.channel.0.token.expose().into();
            assert_eq!(self.channel.accept(&format!("{FRAME_PREFIX}{frame}")), None);
            let reply = || guard(&self.sent).iter().find(|f| f["id"] == id).cloned();
            until("reply", || reply().is_some());
            reply().unwrap()
        }

        fn held(&self) -> u32 {
            self.held.load(Ordering::SeqCst)
        }
    }

    fn me() -> u32 {
        std::process::id()
    }

    #[test]
    fn leases_share_one_inhibitor_until_the_last_release() {
        let f = fixture(me(), true, None);
        for lease in ["a", "b"] {
            let reply = f.call(lease, json!({"method":"idle-sleep.acquire","lease":lease}));
            assert_eq!(reply["ok"], true);
        }
        assert_eq!((f.held(), f.acquired.load(Ordering::SeqCst)), (1, 1));
        f.call("3", json!({"method":"idle-sleep.release","lease":"a"}));
        assert_eq!(f.held(), 1);
        f.call(
            "4",
            json!({"method":"idle-sleep.release","lease":"unknown"}),
        );
        assert_eq!(f.held(), 1);
        f.call("5", json!({"method":"idle-sleep.release","lease":"b"}));
        assert_eq!(f.held(), 0);
        f.call("6", json!({"method":"idle-sleep.acquire","lease":"c"}));
        assert_eq!(f.held(), 1);
        f.channel.close();
        assert_eq!(f.held(), 0);
    }

    #[test]
    fn a_line_without_the_token_is_no_request_and_is_not_logged() {
        let f = fixture(me(), true, None);
        for line in [
            r#"@smrt-desktop-host {"id":"x","method":"idle-sleep.acquire","lease":"x"}"#,
            r#"@smrt-desktop-host {"token":"guess","id":"x","method":"idle-sleep.acquire","lease":"x"}"#,
            r#"@smrt-desktop-host {"token":null}"#,
            "@smrt-desktop-host not json",
        ] {
            assert_eq!(f.channel.accept(line), None);
        }
        assert_eq!(f.channel.accept("GET /health"), Some("GET /health"));
        assert_eq!(
            f.channel.accept("partial @smrt-desktop-host {}"),
            Some("partial ")
        );
        f.call("1", json!({"method":"idle-sleep.release","lease":"x"}));
        assert_eq!(f.acquired.load(Ordering::SeqCst), 0);
        let log = std::fs::read_to_string(f.logger.path()).unwrap();
        assert_eq!(log.matches("without this launch's token").count(), 1);
        assert!(!log.contains("guess") && !log.contains(f.channel.0.token.expose()));
    }

    #[test]
    fn a_missing_inhibitor_is_an_error_reply_and_a_log_line() {
        let f = fixture(
            me(),
            true,
            Some(InhibitError::Unsupported("no inhibitor here".into())),
        );
        let reply = f.call("1", json!({"method":"idle-sleep.acquire","lease":"a"}));
        assert_eq!(
            (&reply["ok"], &reply["code"], &reply["message"]),
            (
                &json!(false),
                &json!("unsupported"),
                &json!("no inhibitor here")
            )
        );
        assert!(std::fs::read_to_string(f.logger.path())
            .unwrap()
            .contains("idle sleep could not be blocked: no inhibitor here"));
    }

    #[cfg(unix)]
    #[test]
    fn a_dead_sidecar_loses_its_lease_without_an_exit_event() {
        let mut child = std::process::Command::new("sleep")
            .arg("60")
            .spawn()
            .unwrap();
        let f = fixture(child.id(), true, None);
        f.call("1", json!({"method":"idle-sleep.acquire","lease":"a"}));
        thread::sleep(LIVENESS_INTERVAL + Duration::from_millis(200));
        assert_eq!(f.held(), 1);
        child.kill().unwrap();
        child.wait().unwrap();
        until("the lease ends", || f.held() == 0);
    }

    #[test]
    fn a_relaunch_closes_the_previous_channel() {
        let f = fixture(me(), true, None);
        f.call("1", json!({"method":"idle-sleep.acquire","lease":"a"}));
        let next = f.host.open(me(), |_| Ok(())).unwrap();
        assert_eq!(f.held(), 0);
        assert_ne!(next.0.token, f.channel.0.token);
    }

    #[test]
    fn a_folder_offer_works_once_and_reports_only_to_the_sidecar() {
        let f = fixture(me(), true, None);
        let picks = |f: &Fixture| {
            guard(&f.sent)
                .iter()
                .filter(|frame| frame["type"] == "folder-pick")
                .cloned()
                .collect::<Vec<_>>()
        };
        assert!(f.host.claim_folder_offer("t1").is_none());
        for ticket in ["t1", "t2", "t3"] {
            f.call(
                ticket,
                json!({"method":"folder.offer","ticket":ticket,"title":"Watch\na folder"}),
            );
        }
        let offer = f.host.claim_folder_offer("t1").unwrap();
        assert_eq!(offer.title(), Some("Watcha folder"));
        assert!(f.host.claim_folder_offer("t1").is_none());
        offer.finish(Some(std::path::Path::new("/tmp/Fotos ü")));
        drop(f.host.claim_folder_offer("t2").unwrap());
        until("both outcomes", || picks(&f).len() == 2);
        assert_eq!(
            picks(&f),
            [
                json!({"type":"folder-pick","ticket":"t1","status":"picked","path":"/tmp/Fotos ü"}),
                json!({"type":"folder-pick","ticket":"t2","status":"cancelled"}),
            ]
        );
        f.call("w", json!({"method":"folder.withdraw","ticket":"t3"}));
        assert!(f.host.claim_folder_offer("t3").is_none());
        f.call("4", json!({"method":"folder.offer","ticket":"t4"}));
        f.channel.close();
        assert!(f.host.claim_folder_offer("t4").is_none());
    }

    #[test]
    fn old_offers_expire_and_a_host_without_a_window_refuses() {
        let f = fixture(me(), true, None);
        for n in 0..=MAX_OFFERS {
            let ticket = format!("t{n}");
            f.call(&ticket, json!({"method":"folder.offer","ticket":ticket}));
        }
        assert!(f.host.claim_folder_offer("t0").is_none());
        assert!(f.host.claim_folder_offer("t1").is_some());
        until("expiry", || {
            guard(&f.sent)
                .iter()
                .any(|frame| frame["ticket"] == "t0" && frame["status"] == "expired")
        });
        let cloud = fixture(me(), false, None);
        let reply = cloud.call("1", json!({"method":"folder.offer","ticket":"t"}));
        assert_eq!(reply["code"], "unsupported");
    }
}
