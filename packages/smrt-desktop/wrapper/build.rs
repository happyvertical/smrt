use std::path::PathBuf;

/// The application manifest: Common Controls v6, for `TaskDialogIndirect`.
/// No UAC entry. It is the one tauri-build embeds by default.
const MANIFEST: &str = r#"<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">
  <dependency>
    <dependentAssembly>
      <assemblyIdentity
        type="win32"
        name="Microsoft.Windows.Common-Controls"
        version="6.0.0.0"
        processorArchitecture="*"
        publicKeyToken="6595b64144ccf1df"
        language="*"
      />
    </dependentAssembly>
  </dependency>
</assembly>
"#;

/// The Windows targets, both MinGW: GCC on x64, LLVM on ARM64, for which Rust
/// has no GCC-based target. With each, the directory webview2-com-sys keeps
/// the target's loader DLL in.
const WINDOWS_TARGETS: [(&str, &str); 2] = [
    ("x86_64-pc-windows-gnu", "x64"),
    ("aarch64-pc-windows-gnullvm", "arm64"),
];

/// `WebView2Loader.dll` for the target, from the locked webview2-com-sys
/// sources. Its build script copies the same file to a place only cargo knows,
/// and cargo does not order that script before this one.
fn webview2_loader(target: &str, arch: &str) -> PathBuf {
    let cargo = std::env::var_os("CARGO").expect("cargo sets CARGO");
    let output = std::process::Command::new(cargo)
        .args(["metadata", "--format-version=1", "--locked", "--offline"])
        .args(["--filter-platform", target])
        .output()
        .expect("run cargo metadata");
    assert!(
        output.status.success(),
        "cargo metadata failed: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    let metadata: serde_json::Value =
        serde_json::from_slice(&output.stdout).expect("cargo metadata prints JSON");
    let manifests: Vec<&str> = metadata["packages"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|package| package["name"] == "webview2-com-sys")
        .filter_map(|package| package["manifest_path"].as_str())
        .collect();
    assert!(
        manifests.len() == 1,
        "expected one locked webview2-com-sys, found {}",
        manifests.len()
    );
    PathBuf::from(manifests[0]).with_file_name(format!("{arch}/WebView2Loader.dll"))
}

fn main() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("windows") {
        tauri_build::build();
        return;
    }
    let target = std::env::var("TARGET").expect("cargo sets TARGET");
    let Some((_, loader_arch)) = WINDOWS_TARGETS.iter().find(|(name, _)| *name == target) else {
        panic!(
            "Windows builds use MinGW: x86_64-pc-windows-gnu or aarch64-pc-windows-gnullvm. \
             {target} is not supported."
        );
    };
    // Without it LLVM's libunwind is a DLL that no Windows machine has.
    let features = std::env::var("CARGO_CFG_TARGET_FEATURE").unwrap_or_default();
    assert!(
        !target.ends_with("-gnullvm") || features.split(',').any(|name| name == "crt-static"),
        "{target} needs -C target-feature=+crt-static from .cargo/config.toml; \
         RUSTFLAGS replaces that setting, so add it there too"
    );

    // Build scripts pick rc.exe or windres by their own host, and only windres
    // makes a resource that the MinGW linker reads.
    let host = std::env::var("HOST").expect("cargo sets HOST");
    assert!(
        !host.ends_with("-windows-msvc"),
        "Use the MinGW Rust toolchain: rustup default <version>-x86_64-pc-windows-gnu"
    );

    // MinGW links the WebView2 loader as a DLL that the installer must ship.
    // Tauri does that only for targets named `*-gnu`, from next to the
    // executable, so for ARM64 the builder lists the copy in the target
    // directory as a resource. tauri-build reads the resources: copy it first.
    let out = PathBuf::from(std::env::var_os("OUT_DIR").expect("cargo sets OUT_DIR"));
    let profile = out.ancestors().nth(3).expect("OUT_DIR is in the target");
    let loader = webview2_loader(&target, loader_arch);
    for dir in [profile, profile.parent().expect("a profile has a parent")] {
        std::fs::copy(&loader, dir.join("WebView2Loader.dll"))
            .expect("copy WebView2Loader.dll into the target directory");
    }

    // tauri-build 2.7 links its resource into the app binary only, but the
    // test harness imports TaskDialogIndirect too and does not start without
    // the manifest. Keep Tauri's icon and version resource, and link the
    // manifest into every executable as a resource of its own.
    let windows = tauri_build::WindowsAttributes::new_without_app_manifest();
    tauri_build::try_build(tauri_build::Attributes::new().windows_attributes(windows))
        .expect("failed to build Tauri Windows resources");

    std::fs::write(out.join("app.manifest"), MANIFEST).expect("write the manifest");
    // 1 is CREATEPROCESS_MANIFEST_RESOURCE_ID and 24 is RT_MANIFEST.
    let resource = out.join("app-manifest.rc");
    std::fs::write(&resource, "1 24 \"app.manifest\"\n").expect("write the manifest resource");
    embed_resource::compile_for_everything(&resource, embed_resource::NONE)
        .manifest_required()
        .expect("windres (MinGW) must be on PATH to embed the manifest");
}
