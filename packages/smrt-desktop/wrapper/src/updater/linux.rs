//! Opt-in Debian updater. The privileged installer receives only immutable,
//! verified package bytes after explicit consent and Polkit authorization.
use base64::{engine::general_purpose::STANDARD, Engine};
use heck::ToKebabCase;

struct DebIdentity {
    package: String,
    architecture: &'static str,
    filename: String,
}

impl DebIdentity {
    fn new(product: &str, version: &str, arch: &str) -> Option<Self> {
        let architecture = match arch {
            "x86_64" => "amd64",
            "aarch64" => "arm64",
            _ => return None,
        };
        if product.contains(['/', '\\', '\r', '\n', '\t', '\0'])
            || !version.as_bytes().first().is_some_and(u8::is_ascii_digit)
            || !version
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || b".+-".contains(&byte))
        {
            return None;
        }
        let package = product.to_kebab_case();
        if package.len() < 2
            || !package.as_bytes()[0].is_ascii_alphanumeric()
            || !package.bytes().all(|byte| {
                byte.is_ascii_lowercase() || byte.is_ascii_digit() || b"+.-".contains(&byte)
            })
        {
            return None;
        }
        Some(Self {
            package,
            architecture,
            filename: format!("{product}_{version}_{architecture}.deb"),
        })
    }

    fn matches_metadata(&self, metadata: &str, version: &str) -> bool {
        metadata == format!("{}\t{version}\t{}\n", self.package, self.architecture)
    }

    fn matches_signature(&self, signature: &str) -> bool {
        let Ok(bytes) = STANDARD.decode(signature) else {
            return false;
        };
        let Ok(text) = std::str::from_utf8(&bytes) else {
            return false;
        };
        let Some(comment) = text
            .lines()
            .nth(2)
            .and_then(|line| line.strip_prefix("trusted comment: "))
        else {
            return false;
        };
        let mut files = comment
            .split('\t')
            .filter_map(|field| field.strip_prefix("file:"));
        files.next() == Some(self.filename.as_str()) && files.next().is_none()
    }
}

#[cfg(target_os = "linux")]
mod platform {
    use super::DebIdentity;
    use std::fs::{self, File};
    use std::io::{self, Write};
    use std::os::fd::{AsRawFd, FromRawFd};
    use std::os::unix::fs::PermissionsExt;
    use std::path::{Path, PathBuf};
    use std::process::Command;

    const DPKG_QUERY: &str = "/usr/bin/dpkg-query";
    const DPKG_DEB: &str = "/usr/bin/dpkg-deb";
    const DPKG: &str = "/usr/bin/dpkg";
    const PKEXEC: &str = "/usr/bin/pkexec";
    const METADATA: &str = "${Package}\t${Version}\t${Architecture}\n";
    const INSTALLED_METADATA: &str =
        "${Package}\t${Version}\t${Architecture}\t${db:Status-Status}\n";

    pub(crate) fn tools_available() -> bool {
        [DPKG_QUERY, DPKG_DEB, DPKG, PKEXEC].iter().all(|path| {
            fs::metadata(path)
                .is_ok_and(|meta| meta.is_file() && meta.permissions().mode() & 0o111 != 0)
        })
    }

    fn output(program: &str, args: &[&str]) -> Option<String> {
        let result = Command::new(program)
            .args(args)
            .env_clear()
            .env("LC_ALL", "C")
            .output()
            .ok()?;
        if !result.status.success() {
            return None;
        }
        String::from_utf8(result.stdout).ok()
    }

    fn sealed_package(bytes: &[u8]) -> io::Result<File> {
        // A normal temp file can be replaced while Polkit asks for consent.
        // Keep a sealed memfd alive through the privileged dpkg invocation.
        let fd = unsafe {
            libc::memfd_create(
                c"smrt-update".as_ptr(),
                libc::MFD_CLOEXEC | libc::MFD_ALLOW_SEALING,
            )
        };
        if fd < 0 {
            return Err(io::Error::last_os_error());
        }
        let mut file = unsafe { File::from_raw_fd(fd) };
        file.write_all(bytes)?;
        let seals =
            libc::F_SEAL_WRITE | libc::F_SEAL_GROW | libc::F_SEAL_SHRINK | libc::F_SEAL_SEAL;
        if unsafe { libc::fcntl(file.as_raw_fd(), libc::F_ADD_SEALS, seals) } < 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(file)
    }

    fn fd_path(file: &File) -> String {
        format!("/proc/{}/fd/{}", std::process::id(), file.as_raw_fd())
    }

    pub(crate) struct DebPackage {
        archive: File,
        executable: PathBuf,
    }

    impl DebPackage {
        pub(crate) fn prepare(
            bytes: &[u8],
            signature: &str,
            current: &str,
            version: &str,
            product: &str,
            executable: &Path,
        ) -> Result<Self, ()> {
            let identity = DebIdentity::new(product, version, std::env::consts::ARCH).ok_or(())?;
            if !tools_available() || !identity.matches_signature(signature) {
                return Err(());
            }
            // Check the installed Debian package owns this executable, with
            // the expected current version and native architecture.
            let installed = output(
                DPKG_QUERY,
                &[
                    "--show",
                    &format!("--showformat={INSTALLED_METADATA}"),
                    "--",
                    &identity.package,
                ],
            )
            .ok_or(())?;
            let installed = installed.strip_suffix("\tinstalled\n").ok_or(())?;
            if !identity.matches_metadata(&format!("{installed}\n"), current) {
                return Err(());
            }
            let files = output(DPKG_QUERY, &["--listfiles", "--", &identity.package]).ok_or(())?;
            let executable = executable.to_str().ok_or(())?;
            if !files.lines().any(|file| file == executable) {
                return Err(());
            }
            // Debian and SemVer order some prereleases differently. The
            // package manager must agree that the candidate is an upgrade.
            if output(DPKG, &["--compare-versions", current, "lt", version]).is_none() {
                return Err(());
            }
            let archive = sealed_package(bytes).map_err(|_| ())?;
            let path = fd_path(&archive);
            let metadata = output(
                DPKG_DEB,
                &["--show", &format!("--showformat={METADATA}"), &path],
            )
            .ok_or(())?;
            if !identity.matches_metadata(&metadata, version) {
                return Err(());
            }
            Ok(Self {
                archive,
                executable: PathBuf::from(executable),
            })
        }

        pub(crate) fn install(self) -> tauri_plugin_updater::Result<()> {
            // No shell, sudo, password collection, supplied executable or
            // user-controlled path. Polkit is the only elevation boundary.
            let status = Command::new(PKEXEC)
                // Guard races with external package-manager operations too.
                .args([
                    "--disable-internal-agent",
                    DPKG,
                    "--refuse-downgrade",
                    "--skip-same-version",
                    "--install",
                    &fd_path(&self.archive),
                ])
                .status()?;
            if status.success() {
                return Ok(());
            }
            if matches!(status.code(), Some(126 | 127)) {
                return Err(io::Error::new(
                    io::ErrorKind::PermissionDenied,
                    "Update authorization was denied",
                )
                .into());
            }
            // dpkg may have changed files before returning failure. Leave
            // the companion stopped and require OS package-manager repair.
            Err(tauri_plugin_updater::Error::PreviousAppNotRestored(
                self.executable,
            ))
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        use std::io::Read;
        #[test]
        fn native_dpkg_reads_the_verified_sealed_archive_metadata() {
            let temp = tempfile::tempdir().unwrap();
            let root = temp.path().join("package");
            fs::create_dir_all(root.join("DEBIAN")).unwrap();
            let native = if std::env::consts::ARCH == "aarch64" {
                "arm64"
            } else {
                "amd64"
            };
            fs::write(root.join("DEBIAN/control"), format!(
                "Package: acme-notes\nVersion: 2.0.0\nArchitecture: {native}\nMaintainer: Fixture <fixture@example.org>\nDescription: updater fixture\n"
            )).unwrap();
            let deb = temp.path().join("fixture.deb");
            assert!(Command::new(DPKG_DEB)
                .arg("--build")
                .arg(root)
                .arg(&deb)
                .status()
                .unwrap()
                .success());
            let sealed = sealed_package(&fs::read(deb).unwrap()).unwrap();
            let identity = DebIdentity::new("Acme Notes", "2.0.0", std::env::consts::ARCH).unwrap();
            let metadata = output(
                DPKG_DEB,
                &[
                    "--show",
                    &format!("--showformat={METADATA}"),
                    &fd_path(&sealed),
                ],
            )
            .unwrap();
            assert!(identity.matches_metadata(&metadata, "2.0.0"));
            assert!(!identity.matches_metadata(&metadata, "3.0.0"));
            assert!(output(DPKG, &["--compare-versions", "1.0.0", "lt", "2.0.0"]).is_some());
            assert!(output(DPKG, &["--compare-versions", "2.0.0", "lt", "1.0.0"]).is_none());
            assert!(output(DPKG, &["--compare-versions", "2.0.0", "lt", "2.0.0"]).is_none());
            assert!(output(
                DPKG_DEB,
                &[
                    "--show",
                    &format!("--showformat={METADATA}"),
                    &fd_path(&sealed_package(b"not a deb").unwrap())
                ]
            )
            .is_none());
        }

        #[test]
        fn staged_package_is_readable_but_cannot_be_written_or_truncated() {
            let package = sealed_package(b"verified package bytes").unwrap();
            let path = fd_path(&package);
            let mut bytes = Vec::new();
            File::open(&path).unwrap().read_to_end(&mut bytes).unwrap();
            assert_eq!(bytes, b"verified package bytes");
            assert!(fs::OpenOptions::new()
                .write(true)
                .truncate(true)
                .open(&path)
                .is_err());
            let mut reopened = fs::OpenOptions::new().write(true).open(&path).unwrap();
            assert!(reopened.write_all(b"tampered").is_err());
        }
    }
}

#[cfg(target_os = "linux")]
pub(super) use platform::{tools_available, DebPackage};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn signed_deb_requires_exact_product_version_and_native_architecture() {
        for (arch, native, wrong) in [("x86_64", "amd64", "arm64"), ("aarch64", "arm64", "amd64")] {
            let identity = DebIdentity::new("Acme Notes", "2.0.0", arch).unwrap();
            let signature = |name: &str| {
                STANDARD.encode(format!("ignored\nbody\ntrusted comment: timestamp:1\tfile:{name}\tversion:2.0.0\nglobal\n"))
            };
            assert!(
                identity.matches_signature(&signature(&format!("Acme Notes_2.0.0_{native}.deb")))
            );
            assert!(
                !identity.matches_signature(&signature(&format!("Acme Notes_2.0.0_{wrong}.deb")))
            );
            assert!(!identity.matches_signature(&signature(&format!("Other_2.0.0_{native}.deb"))));
            assert!(
                !identity.matches_signature(&signature(&format!("Acme Notes_1.0.0_{native}.deb")))
            );
            assert!(identity.matches_metadata(&format!("acme-notes\t2.0.0\t{native}\n"), "2.0.0"));
            assert!(!identity.matches_metadata(&format!("foreign-app\t2.0.0\t{native}\n"), "2.0.0"));
            assert!(!identity.matches_metadata(&format!("acme-notes\t2.0.0\t{wrong}\n"), "2.0.0"));
            assert!(!identity.matches_metadata(&format!("acme-notes\t1.0.0\t{native}\n"), "2.0.0"));
            assert!(!identity.matches_metadata("malformed", "2.0.0"));
        }
        for name in ["../Other", "x/y", "x\ny", "x\ty", "x\\y", "--"] {
            assert!(DebIdentity::new(name, "2.0.0", "x86_64").is_none());
        }
        for version in [
            "--install",
            "1.0.0/../file",
            "1.0.0\n",
            "1.0.0\t",
            "1.0.0;command",
        ] {
            assert!(DebIdentity::new("Acme Notes", version, "x86_64").is_none());
        }
    }
}
