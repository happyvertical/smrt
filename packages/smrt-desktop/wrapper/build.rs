fn main() {
    if !std::env::var("TARGET").is_ok_and(|target| target.ends_with("-windows-msvc")) {
        tauri_build::build();
        return;
    }

    // tauri-build 2.7 only links its resource into the app binary. The test
    // harness also needs Common Controls v6 to resolve TaskDialogIndirect.
    let windows = tauri_build::WindowsAttributes::new_without_app_manifest();
    tauri_build::try_build(tauri_build::Attributes::new().windows_attributes(windows))
        .expect("failed to build Tauri Windows resources");

    // Keep Tauri's icon and version resources, and embed its manifest in both
    // executables without adding a UAC entry.
    println!("cargo:rustc-link-arg=/MANIFEST:EMBED");
    println!("cargo:rustc-link-arg=/MANIFESTUAC:NO");
    println!(
        "cargo:rustc-link-arg=/MANIFESTDEPENDENCY:type='win32' \
         name='Microsoft.Windows.Common-Controls' version='6.0.0.0' \
         processorArchitecture='*' publicKeyToken='6595b64144ccf1df' language='*'"
    );
}
