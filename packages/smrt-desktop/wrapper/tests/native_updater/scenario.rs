//! Disposable installed-bundle proof, compiled only as test code.

use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Arc;
use std::time::Duration;

use flate2::{write::GzEncoder, Compression};
use serde_json::json;
use tauri::Manager;
use tauri_plugin_updater::UpdaterExt;

use crate::app::{desktop_context, install_update, Lifecycle, Wrapper};
use crate::health::{loopback_addr, probe_once};
use crate::log::Logger;
use crate::manifest::SidecarManifest;
use crate::process::StdLauncher;
use crate::supervisor::{Phase, Supervisor, SupervisorConfig, SupervisorParams};
use crate::updater::{begin_verified_update, native_plugin, verify_package};

const ID: &str = "com.example.smrt-native-updater-proof";
const OLD: &str = "1.0.0";
const NEW: &str = "2.0.0";
const APP: &str = "Fixture.app";
const EXECUTABLE: &str = "Contents/MacOS/updater-fixture";
const VERSION_MARKER: &str = "Contents/Resources/version.txt";
const SCENARIOS: [&str; 4] = ["wrong-id", "wrong-arch", "newer-macos", "compatible"];

pub(crate) fn run() {
    let mut args = std::env::args_os().skip(1);
    match args.next().as_deref().and_then(|arg| arg.to_str()) {
        Some("--install-fixture") => verify_and_install(&PathBuf::from(args.next().unwrap())),
        Some("--relaunch-fixture") => verify_relaunch(&PathBuf::from(args.next().unwrap())),
        None => orchestrate(),
        Some(_) => panic!("invalid installed updater fixture invocation"),
    }
}

fn orchestrate() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    let installed = root.join(APP);
    let own_executable = std::env::current_exe().unwrap();
    let key = root.join("fixture.key");
    checked(
        Command::new("tauri")
            .args([
                "signer",
                "generate",
                "--ci",
                "--password",
                "",
                "--write-keys",
            ])
            .arg(&key)
            .stdout(Stdio::null()),
        "generate fixture updater key",
    );

    make_app(&installed, ID, OLD, &own_executable, None);
    let host = crate::env::macos_product_version().expect("the actual host macOS version");
    let other_cpu = opposite_architecture_binary(&root);
    for (case, id, executable, minimum) in [
        (
            "wrong-id",
            "com.example.other-product",
            own_executable.as_path(),
            None,
        ),
        ("wrong-arch", ID, other_cpu.as_path(), None),
        (
            "newer-macos",
            ID,
            own_executable.as_path(),
            Some("9999.0.0"),
        ),
        (
            "compatible",
            ID,
            own_executable.as_path(),
            Some(host.as_str()),
        ),
    ] {
        let candidate = root.join(case).join(APP);
        make_app(&candidate, id, NEW, executable, minimum);
        let archive = root.join(format!("{case}.app.tar.gz"));
        let gzip = GzEncoder::new(fs::File::create(&archive).unwrap(), Compression::fast());
        let mut tar = tar::Builder::new(gzip);
        tar.follow_symlinks(false);
        tar.append_dir_all(APP, &candidate).unwrap();
        tar.into_inner().unwrap().finish().unwrap();

        checked(
            Command::new("tauri")
                .args(["signer", "sign", "--app-version", NEW])
                .arg(&archive)
                .env_remove("TAURI_SIGNING_PRIVATE_KEY")
                .env("TAURI_SIGNING_PRIVATE_KEY_PATH", &key)
                .env("TAURI_SIGNING_PRIVATE_KEY_PASSWORD", "")
                .stdout(Stdio::null()),
            "sign fixture package",
        );
        fs::remove_dir_all(candidate).unwrap();
    }
    fs::remove_file(key).unwrap();

    let state = root.join("state");
    fs::create_dir(&state).unwrap();
    fs::write(state.join("retained"), "fixture data").unwrap();
    for phase in ["--install-fixture", "--relaunch-fixture"] {
        checked(
            Command::new(installed.join(EXECUTABLE))
                .arg(phase)
                .arg(&root)
                .env("SYSTEM_VERSION_COMPAT", "1"),
            "launch disposable app",
        );
    }
}

fn checked(command: &mut Command, action: &str) {
    let status = command
        .status()
        .unwrap_or_else(|error| panic!("{action}: {error}"));
    assert!(status.success(), "{action}: {status}");
}

fn opposite_architecture_binary(root: &Path) -> PathBuf {
    let arch = if cfg!(target_arch = "aarch64") {
        "x86_64"
    } else {
        "arm64"
    };
    let source = root.join("other.c");
    let executable = root.join("other-arch");
    fs::write(&source, "int main(void) { return 0; }\n").unwrap();
    checked(
        Command::new("/usr/bin/clang")
            .args(["-arch", arch, "-mmacosx-version-min=14.0"])
            .arg(source)
            .arg("-o")
            .arg(&executable),
        "compile real opposite-architecture Mach-O",
    );
    executable
}

fn make_app(app: &Path, id: &str, version: &str, executable: &Path, minimum: Option<&str>) {
    let binary = app.join(EXECUTABLE);
    let marker = app.join(VERSION_MARKER);
    fs::create_dir_all(binary.parent().unwrap()).unwrap();
    fs::create_dir_all(marker.parent().unwrap()).unwrap();
    fs::copy(executable, &binary).unwrap();
    fs::set_permissions(&binary, fs::Permissions::from_mode(0o755)).unwrap();
    let mut plist = plist::Dictionary::new();
    for (key, value) in [
        ("CFBundleIdentifier", id),
        ("CFBundleExecutable", "updater-fixture"),
        ("CFBundleName", "SMRT updater fixture"),
        ("CFBundlePackageType", "APPL"),
        ("CFBundleShortVersionString", version),
        ("CFBundleVersion", version),
    ] {
        plist.insert(key.into(), value.into());
    }
    if let Some(minimum) = minimum {
        plist.insert("LSMinimumSystemVersion".into(), minimum.into());
    }
    plist::to_file_xml(app.join("Contents/Info.plist"), &plist).unwrap();
    fs::write(marker, version).unwrap();
    checked(
        Command::new("/usr/bin/codesign")
            .args(["--force", "--sign", "-", "--timestamp=none"])
            .arg(app),
        "ad-hoc sign disposable app",
    );
}

fn companion(root: &Path) -> (Supervisor, u16) {
    let state = root.join("state");
    let node = std::env::split_paths(&std::env::var_os("PATH").expect("fixture PATH"))
        .map(|directory| directory.join("node"))
        .find(|candidate| candidate.is_file())
        .expect("node is required for the installed updater fixture");
    let manifest = SidecarManifest::parse(
        &json!({
            "version": 1,
            "executable": "node",
            "args": [concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/fake-sidecar.mjs")],
            "healthRoute": "/health",
            "dataDirectory": "runtime",
            "env": {"FAKE_STATE_DIR": state}
        })
        .to_string(),
    )
    .unwrap();
    let data = root.join("sidecar-data");
    fs::create_dir_all(&data).unwrap();
    let supervisor = Supervisor::start(SupervisorParams {
        manifest,
        resource_dir: root.to_owned(),
        data_dir: data,
        inherited_env: std::env::vars().collect(),
        launcher: Arc::new(StdLauncher::with_program(node)),
        logger: Arc::new(Logger::new(root.to_owned(), "supervisor.log")),
        config: SupervisorConfig::default(),
        listener: Arc::new(|_| {}),
    })
    .unwrap();
    let Some(Phase::Ready { port, .. }) = supervisor.wait_for(Duration::from_secs(30), |phase| {
        matches!(phase, Phase::Ready { .. })
    }) else {
        panic!("the disposable Node companion did not become healthy");
    };
    (supervisor, port)
}

fn sidecar_pid(root: &Path) -> u32 {
    fs::read_to_string(root.join("state/pid"))
        .unwrap()
        .parse()
        .unwrap()
}

fn alive(pid: u32) -> bool {
    Command::new("/bin/kill")
        .args(["-0", &pid.to_string()])
        .stderr(Stdio::null())
        .status()
        .unwrap()
        .success()
}

fn verify_and_install(root: &Path) {
    let mut context = desktop_context();
    context.package_info_mut().version = OLD.parse().unwrap();
    context.config_mut().identifier = ID.into();
    context.config_mut().plugins.0.insert(
        "updater".into(),
        json!({
            "pubkey": fs::read_to_string(root.join("fixture.key.pub")).unwrap().trim(),
            "endpoints": ["https://fixture.invalid/feed.json"]
        }),
    );
    let plugin = native_plugin(context.config()).unwrap();
    let (supervisor, port) = companion(root);
    let wrapper = Wrapper::with_fixture_supervisor(supervisor);
    let app = tauri::Builder::default()
        .plugin(plugin)
        .manage(wrapper)
        .build(context)
        .unwrap();
    let handle = app.handle();
    let wrapper = handle.state::<Wrapper>();
    assert!(wrapper.transition(Lifecycle::Running, Lifecycle::CheckingForUpdate));

    let executable = tauri::utils::platform::current_exe().unwrap();
    assert_eq!(executable, root.join(APP).join(EXECUTABLE));
    let updater = handle.updater_builder().build().unwrap();
    let old_pid = sidecar_pid(root);
    fs::write(root.join("old-pid"), old_pid.to_string()).unwrap();

    for case in SCENARIOS {
        let bytes = fs::read(root.join(format!("{case}.app.tar.gz"))).unwrap();
        let signature = fs::read_to_string(root.join(format!("{case}.app.tar.gz.sig"))).unwrap();
        let update = updater
            .restore_update(json!({
                "version": NEW,
                "url": "https://fixture.invalid/package.app.tar.gz",
                "signature": signature.trim()
            }))
            .unwrap()
            .unwrap();
        // Establish that rejection is compatibility validation, not a bad signature.
        update.verify(&bytes).unwrap();
        let verified = verify_package(update, bytes, &handle.config().identifier, &executable);
        if case == "compatible" {
            let verified =
                begin_verified_update(handle, verified.expect("the compatible signed package"))
                    .expect("the installation transition");
            install_update(handle, verified).expect("native app bundle replacement");
            assert!(!alive(old_pid), "replacement left the old companion alive");
        } else {
            assert!(verified.is_err(), "{case} package passed verification");
            assert_eq!(wrapper.lifecycle(), Lifecycle::CheckingForUpdate);
            assert_eq!(sidecar_pid(root), old_pid);
            assert!(alive(old_pid));
            assert!(
                probe_once(loopback_addr(port), "/health", Duration::from_secs(1)).is_healthy()
            );
            assert_eq!(
                fs::read_to_string(root.join(APP).join(VERSION_MARKER)).unwrap(),
                OLD
            );
            println!("{case}: signed package rejected before companion drain");
        }
    }
}

fn verify_relaunch(root: &Path) {
    assert_eq!(
        fs::read_to_string(root.join(APP).join(VERSION_MARKER)).unwrap(),
        NEW
    );
    assert_eq!(
        fs::read_to_string(root.join("state/retained")).unwrap(),
        "fixture data"
    );
    let (supervisor, _) = companion(root);
    assert_eq!(fs::read_to_string(root.join("state/runs")).unwrap(), "2");
    assert!(!root.join("state/VIOLATION").exists());
    let old_pid = fs::read_to_string(root.join("old-pid"))
        .unwrap()
        .parse()
        .unwrap();
    let new_pid = sidecar_pid(root);
    assert_ne!(new_pid, old_pid);
    assert!(!alive(old_pid));
    assert!(alive(new_pid));
    supervisor.shutdown();
    assert!(!alive(new_pid));
    println!("compatible signed package replaced the app, retired the old companion, and relaunched with retained data");
}
