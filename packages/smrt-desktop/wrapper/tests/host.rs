//! The host channel end to end: the real supervisor and channel against a
//! Node sidecar that runs the published client. Needs Node 24 or later on
//! PATH (it runs the client's TypeScript source) and skips without `node`.

#![cfg(unix)]

use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use smrt_desktop_wrapper::health::HealthConfig;
use smrt_desktop_wrapper::host::Host;
use smrt_desktop_wrapper::idle_sleep::InhibitError;
use smrt_desktop_wrapper::log::Logger;
use smrt_desktop_wrapper::manifest::SidecarManifest;
use smrt_desktop_wrapper::process::StdLauncher;
use smrt_desktop_wrapper::shutdown::ShutdownConfig;
use smrt_desktop_wrapper::supervisor::{Phase, Supervisor, SupervisorConfig, SupervisorParams};

fn find_node() -> Option<PathBuf> {
    std::env::split_paths(&std::env::var_os("PATH")?)
        .map(|dir| dir.join("node"))
        .find(|candidate| candidate.is_file())
}

fn scratch(label: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("smrt-host-it-{label}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    fs::canonicalize(dir).unwrap()
}

struct Held(Arc<AtomicU32>);
impl Drop for Held {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::SeqCst);
    }
}

fn counting(held: &Arc<AtomicU32>, logger: Arc<Logger>) -> Arc<Host> {
    let held = held.clone();
    Host::new(
        Arc::new(move || {
            held.fetch_add(1, Ordering::SeqCst);
            Ok(Box::new(Held(held.clone())))
        }),
        true,
        logger,
    )
}

fn supervise(node: &Path, dir: &Path, mode: &str, host: Arc<Host>, log: Arc<Logger>) -> Supervisor {
    let fixture = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/host-sidecar.mjs");
    let manifest = SidecarManifest::parse(
        &serde_json::json!({
            "version": 1,
            "executable": "node",
            "args": [fixture.to_str().unwrap()],
            "healthRoute": "/health",
            "dataDirectory": "runtime",
            "env": { "FAKE_STATE_DIR": dir.to_str().unwrap(), "FAKE_MODE": mode },
        })
        .to_string(),
    )
    .unwrap();
    Supervisor::start(SupervisorParams {
        manifest,
        resource_dir: dir.to_owned(),
        data_dir: dir.join("runtime"),
        inherited_env: std::env::vars().collect(),
        launcher: Arc::new(StdLauncher::with_program(node).with_host(host)),
        logger: log,
        config: SupervisorConfig {
            health: HealthConfig {
                total_timeout: Duration::from_secs(20),
                poll_interval: Duration::from_millis(25),
                request_timeout: Duration::from_millis(500),
            },
            shutdown: ShutdownConfig {
                graceful_timeout: Duration::from_secs(3),
                kill_timeout: Duration::from_secs(3),
            },
            monitor_interval: Duration::from_millis(25),
            confirm_window: Duration::from_millis(50),
            ..SupervisorConfig::default()
        },
        listener: Arc::new(|_| {}),
    })
    .unwrap()
}

fn ready(supervisor: &Supervisor) -> String {
    match supervisor.wait_for(Duration::from_secs(30), |phase| {
        matches!(phase, Phase::Ready { .. } | Phase::Failed(_))
    }) {
        Some(Phase::Ready { origin, .. }) => origin,
        other => panic!("expected Ready, got {other:?}"),
    }
}

fn get(origin: &str, path: &str) -> String {
    ureq::get(format!("{origin}{path}"))
        .call()
        .unwrap()
        .body_mut()
        .read_to_string()
        .unwrap()
}

fn alive(pid: i32) -> bool {
    // An orphan that has exited stays a zombie where PID 1 does not reap, as
    // in some containers.
    #[cfg(target_os = "linux")]
    if fs::read_to_string(format!("/proc/{pid}/stat")).is_ok_and(|stat| {
        stat.rsplit(") ")
            .next()
            .is_some_and(|rest| rest.starts_with('Z'))
    }) {
        return false;
    }
    // SAFETY: signal 0 only checks for existence.
    unsafe { libc::kill(pid, 0) == 0 }
}

fn until(what: &str, seconds: u64, check: impl Fn() -> bool) {
    let deadline = Instant::now() + Duration::from_secs(seconds);
    while !check() {
        assert!(Instant::now() < deadline, "timed out: {what}");
        std::thread::sleep(Duration::from_millis(20));
    }
}

fn pids(dir: &Path) -> Vec<i32> {
    fs::read_to_string(dir.join("pids"))
        .unwrap()
        .split(' ')
        .map(|pid| pid.parse().unwrap())
        .collect()
}

#[test]
fn a_lease_follows_the_job_the_sidecar_and_the_app() {
    let Some(node) = find_node() else {
        eprintln!("skipping: `node` is not on PATH");
        return;
    };
    let dir = scratch("lease");
    let log = Arc::new(Logger::new(&dir, "supervisor.log"));
    let held = Arc::new(AtomicU32::new(0));
    let now = || held.load(Ordering::SeqCst);
    let supervisor = supervise(&node, &dir, "ok", counting(&held, log.clone()), log.clone());

    let origin = ready(&supervisor);
    assert_eq!(get(&origin, "/env"), "removed");
    assert_eq!((get(&origin, "/acquire").as_str(), now()), ("held", 1));
    assert_eq!((get(&origin, "/release").as_str(), now()), ("released", 0));

    // The sidecar crashes; a child that still holds its output survives.
    get(&origin, "/acquire");
    let before = pids(&dir);
    // SAFETY: plain signal to our own fixture.
    unsafe { libc::kill(before[0], libc::SIGKILL) };
    until("the crash releases the lease", 5, || now() == 0);
    // SAFETY: as above.
    unsafe { libc::kill(before[1], libc::SIGKILL) };

    supervisor
        .wait_for(Duration::from_secs(10), |phase| {
            matches!(phase, Phase::Restarting { .. })
        })
        .expect("restarting");
    let origin = ready(&supervisor);
    get(&origin, "/acquire");
    assert_eq!(now(), 1);
    supervisor.shutdown();
    assert_eq!(now(), 0);
    for pid in pids(&dir) {
        // SAFETY: as above; the reference launcher leaves the grandchild.
        unsafe { libc::kill(pid, libc::SIGKILL) };
    }
    let log = fs::read_to_string(log.path()).unwrap();
    assert!(
        !log.contains("@smrt-desktop-host") && !log.contains("token"),
        "{log}"
    );
}

#[test]
fn a_platform_without_an_inhibitor_fails_the_acquire() {
    let Some(node) = find_node() else {
        eprintln!("skipping: `node` is not on PATH");
        return;
    };
    let dir = scratch("unsupported");
    let log = Arc::new(Logger::new(&dir, "supervisor.log"));
    let host = Host::new(
        Arc::new(|| Err(InhibitError::Unsupported("nothing here".into()))),
        true,
        log.clone(),
    );
    let supervisor = supervise(&node, &dir, "ok", host, log);
    let origin = ready(&supervisor);
    assert_eq!(get(&origin, "/acquire"), "unsupported: nothing here");
    supervisor.shutdown();
    // SAFETY: plain signal to our own fixture.
    unsafe { libc::kill(pids(&dir)[1], libc::SIGKILL) };
}

const PARENT_DIR: &str = "SMRT_HOST_TEST_PARENT_DIR";

/// Not a test of its own: the process that the next tests kill.
#[test]
fn parent_process() {
    let Some(dir) = std::env::var_os(PARENT_DIR).map(PathBuf::from) else {
        return;
    };
    let mode = std::env::var("SMRT_HOST_TEST_MODE").unwrap();
    let log = Arc::new(Logger::new(&dir, "supervisor.log"));
    let host = counting(&Arc::default(), log.clone());
    let supervisor = supervise(&find_node().unwrap(), &dir, &mode, host, log);
    ready(&supervisor);
    fs::write(dir.join("ready"), "").unwrap();
    std::thread::sleep(Duration::from_secs(120));
}

/// SIGKILL the wrapper process; return how long its sidecar and the sidecar's
/// child took to go.
fn kill_parent(dir: &Path, mode: &str) -> Duration {
    let _ = fs::remove_file(dir.join("ready"));
    let mut parent = Command::new(std::env::current_exe().unwrap())
        .args(["--exact", "parent_process", "--nocapture"])
        .env(PARENT_DIR, dir)
        .env("SMRT_HOST_TEST_MODE", mode)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    until("the sidecar is ready", 40, || dir.join("ready").exists());
    let pids = pids(dir);
    assert!(pids.iter().all(|pid| alive(*pid)));
    parent.kill().unwrap();
    parent.wait().unwrap();
    let killed = Instant::now();
    until("the sidecar and its child are gone", 20, || {
        pids.iter().all(|pid| !alive(*pid))
    });
    killed.elapsed()
}

#[test]
fn a_killed_wrapper_stops_the_sidecar_through_its_own_stop_path() {
    if find_node().is_none() {
        eprintln!("skipping: `node` is not on PATH");
        return;
    }
    let dir = scratch("orphan");
    kill_parent(&dir, "ok");
    assert!(dir.join("stopping").exists(), "SIGTERM listeners ran");
    assert!(dir.join("stopped").exists(), "and were allowed to finish");
    // The next launch works on the same data folder.
    kill_parent(&dir, "ok");
}

#[test]
fn a_sidecar_that_hangs_while_stopping_is_killed_with_its_children() {
    if find_node().is_none() {
        eprintln!("skipping: `node` is not on PATH");
        return;
    }
    let dir = scratch("orphan-hang");
    let took = kill_parent(&dir, "hang");
    assert!(dir.join("stopping").exists());
    assert!(took >= Duration::from_secs(9), "{took:?}");
}
