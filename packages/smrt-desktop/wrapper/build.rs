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

/// The x64 loader DLL from a finished webview2-com-sys build script. This
/// program runs from `<build dir>/smrt-desktop-wrapper-<hash>/`, and cargo
/// writes `output` into a package's directory when its script has ended. A
/// reused target directory can hold copies from an older Tauri; nothing here
/// tells which one is current, so stop rather than ship the wrong one.
fn built_webview2_loader() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let build_dir = exe.ancestors().nth(2)?;
    let mut loaders = std::fs::read_dir(build_dir)
        .ok()?
        .flatten()
        .filter(|entry| {
            let name = entry.file_name();
            name.to_string_lossy().starts_with("webview2-com-sys-")
        })
        .map(|entry| entry.path())
        .filter(|path| path.join("output").is_file())
        .map(|path| path.join("out/x64/WebView2Loader.dll"))
        .filter(|loader| loader.is_file());
    let loader = loaders.next()?;
    let bytes = std::fs::read(&loader).expect("read WebView2Loader.dll");
    assert!(
        loaders.all(|other| std::fs::read(other).is_ok_and(|b| b == bytes)),
        "the target directory holds different WebView2Loader.dll versions; run cargo clean"
    );
    Some(loader)
}

fn main() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("windows") {
        tauri_build::build();
        return;
    }
    let target = std::env::var("TARGET").expect("cargo sets TARGET");
    assert!(
        target == "x86_64-pc-windows-gnu",
        "Windows builds use MinGW: x86_64-pc-windows-gnu. {target} is not supported."
    );

    // Build scripts pick rc.exe or windres by their own host, and only windres
    // makes a resource that the MinGW linker reads.
    let host = std::env::var("HOST").expect("cargo sets HOST");
    assert!(
        !host.ends_with("-windows-msvc"),
        "Use the MinGW Rust toolchain: rustup default <version>-x86_64-pc-windows-gnu"
    );

    // tauri-build 2.7 links its resource into the app binary only, but the
    // test harness imports TaskDialogIndirect too and does not start without
    // the manifest. Keep Tauri's icon and version resource, and link the
    // manifest into every executable as a resource of its own.
    let windows = tauri_build::WindowsAttributes::new_without_app_manifest();
    tauri_build::try_build(tauri_build::Attributes::new().windows_attributes(windows))
        .expect("failed to build Tauri Windows resources");

    let out = PathBuf::from(std::env::var_os("OUT_DIR").expect("cargo sets OUT_DIR"));
    std::fs::write(out.join("app.manifest"), MANIFEST).expect("write the manifest");
    // 1 is CREATEPROCESS_MANIFEST_RESOURCE_ID and 24 is RT_MANIFEST.
    let resource = out.join("app-manifest.rc");
    std::fs::write(&resource, "1 24 \"app.manifest\"\n").expect("write the manifest resource");
    embed_resource::compile_for_everything(&resource, embed_resource::NONE)
        .manifest_required()
        .expect("windres (MinGW) must be on PATH to embed the manifest");

    // MinGW links the WebView2 loader as a DLL, and Tauri's installer ships it
    // from next to the executable. tauri-build copies it there only if the
    // target's webview2-com-sys build script happened to run first, and both
    // say nothing when it is missing. On a Windows host webview2-com-sys is a
    // build dependency too, so copy the DLL from that finished build.
    let profile = out.ancestors().nth(3).expect("OUT_DIR is in the target");
    if let Some(loader) = built_webview2_loader() {
        std::fs::copy(loader, profile.join("WebView2Loader.dll"))
            .expect("copy WebView2Loader.dll next to the executable");
    }
    assert!(
        profile.join("WebView2Loader.dll").is_file(),
        "WebView2Loader.dll was not copied next to the executable; run the build again"
    );
}
