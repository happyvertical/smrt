use std::collections::HashSet;
use std::ffi::OsStr;
use std::fs::{self, Metadata, OpenOptions};
use std::io::{self, Read};
use std::os::unix::fs::{symlink, MetadataExt};
use std::path::{Component, Path, PathBuf};

use flate2::read::GzDecoder;
use object::macho;
use object::read::macho::{FatArch, MachOFatFile32, MachOFatFile64, MachOFile64};
use object::{FileKind, LittleEndian};
use serde::Deserialize;
use tar::Archive;
use tempfile::TempDir;

const ARCHIVE_LIMIT: u64 = 1024 * 1024 * 1024;
const ENTRY_LIMIT: usize = 50_000;
const PATH_DEPTH_LIMIT: usize = 128;
const EXTENSION_LIMIT: u64 = 64 * 1024;
const PLIST_LIMIT: u64 = 1024 * 1024;
const EXECUTABLE_LIMIT: u64 = 64 * 1024 * 1024;

#[derive(Deserialize)]
struct BundleInfo {
    #[serde(rename = "CFBundleIdentifier")]
    id: String,
    #[serde(rename = "CFBundleShortVersionString")]
    version: String,
    #[serde(rename = "CFBundleExecutable")]
    executable: String,
}

fn invalid() -> io::Error {
    io::Error::new(
        io::ErrorKind::InvalidData,
        "incompatible application bundle",
    )
}

pub(super) fn verify(bytes: &[u8], id: &str, version: &str, executable: &Path) -> io::Result<()> {
    let executable_name = executable.file_name().ok_or_else(invalid)?;
    let bin = executable.parent().ok_or_else(invalid)?;
    let contents = bin.parent().ok_or_else(invalid)?;
    let app = contents.parent().ok_or_else(invalid)?;
    if bin.file_name() != Some(OsStr::new("MacOS"))
        || contents.file_name() != Some(OsStr::new("Contents"))
        || app.extension() != Some(OsStr::new("app"))
    {
        return Err(invalid());
    }

    // Use the same candidate volumes as Tauri. The common case needs no
    // write access to the application parent, including /Applications.
    let device = fs::symlink_metadata(app)?.dev();
    let staging = [
        Some(std::env::temp_dir()),
        app.parent().map(Path::to_path_buf),
    ]
    .into_iter()
    .flatten()
    .filter(|dir| dir.metadata().is_ok_and(|meta| meta.dev() == device))
    .find_map(|dir| TempDir::new_in(dir).ok())
    .ok_or_else(invalid)?;

    verify_in(
        bytes,
        id,
        version,
        executable_name,
        staging.path(),
        native_cpu(),
    )
}

fn check_archive_envelope(bytes: &[u8], limit: u64) -> io::Result<()> {
    let mut archive = Archive::new(GzDecoder::new(bytes).take(limit + 1));
    for (index, entry) in archive.entries()?.raw(true).enumerate() {
        let mut entry = entry?;
        let kind = entry.header().entry_type();
        if index >= ENTRY_LIMIT {
            return Err(invalid());
        }
        if kind.is_file() || kind.is_dir() || kind.is_symlink() {
            continue;
        }
        if !(kind.is_gnu_longname() || kind.is_gnu_longlink() || kind.is_pax_local_extensions())
            || entry.size() > EXTENSION_LIMIT
        {
            return Err(invalid());
        }
        // The raw and effective tar walks must agree on byte boundaries.
        if kind.is_pax_local_extensions() {
            for extension in entry.pax_extensions()?.ok_or_else(invalid)? {
                let extension = extension?;
                let key = extension.key_bytes();
                if key == b"size" || key.starts_with(b"GNU.sparse.") {
                    return Err(invalid());
                }
            }
        }
    }
    // Advance the same single-member decoder to EOF to check the gzip CRC
    // and count tar padding as well as file contents toward the decoded cap.
    let mut decoded = archive.into_inner();
    io::copy(&mut decoded, &mut io::sink())?;
    if decoded.limit() == 0 {
        return Err(invalid());
    }
    Ok(())
}

fn verify_in(
    bytes: &[u8],
    id: &str,
    version: &str,
    executable: &OsStr,
    staging: &Path,
    cpu: macho::CpuType,
) -> io::Result<()> {
    check_archive_envelope(bytes, ARCHIVE_LIMIT)?;
    let staging = staging.canonicalize()?;
    let contents = staging.join("Contents");
    let macos = contents.join("MacOS");
    let plist_path = contents.join("Info.plist");
    let binary_path = macos.join(executable);
    let mut archive = Archive::new(GzDecoder::new(bytes).take(ARCHIVE_LIMIT + 1));
    let mut archived_root = None;
    let mut seen = HashSet::new();
    let mut path_slots = ENTRY_LIMIT;
    let mut links = Vec::new();
    for entry in archive.entries()? {
        let mut entry = entry?;
        let path = entry.path()?.into_owned();
        let kind = entry.header().entry_type();
        let mut parts = path.components();
        let Some(Component::Normal(root)) = parts.next() else {
            return Err(invalid());
        };
        if archived_root
            .get_or_insert_with(|| root.to_owned())
            .as_os_str()
            != root
            || Path::new(root).extension() != Some(OsStr::new("app"))
        {
            return Err(invalid());
        }
        let relative = parts.as_path();
        if relative.as_os_str().is_empty() && !kind.is_dir() {
            return Err(invalid());
        }

        // Physically stage the namespace to catch native case and Unicode
        // aliases. Keep only the two inspected files' data, not a second app.
        let destination = stage_path(&staging, relative, kind.is_dir(), &mut path_slots)?;
        let metadata = if kind.is_dir() {
            let metadata = fs::symlink_metadata(&destination)?;
            if (refers_to(&contents, &metadata) || refers_to(&macos, &metadata))
                && entry.header().mode()? & 0o100 == 0
            {
                return Err(invalid());
            }
            metadata
        } else if kind.is_symlink() {
            let target = entry.link_name()?.ok_or_else(invalid)?;
            if !target.is_relative() {
                return Err(invalid());
            }
            reserve_path(&mut path_slots)?;
            symlink(target.as_ref(), &destination)?;
            links.push(destination.clone());
            fs::symlink_metadata(&destination)?
        } else if kind.is_file() {
            reserve_path(&mut path_slots)?;
            let mut file = OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&destination)?;
            let metadata = file.metadata()?;
            if refers_to(&plist_path, &metadata) {
                if entry.header().mode()? & 0o400 == 0 {
                    return Err(invalid());
                }
                copy_checked(&mut entry, &mut file, PLIST_LIMIT)?;
            } else if refers_to(&binary_path, &metadata) {
                if entry.header().mode()? & 0o100 == 0 {
                    return Err(invalid());
                }
                copy_checked(&mut entry, &mut file, EXECUTABLE_LIMIT)?;
            }
            metadata
        } else {
            return Err(invalid());
        };
        if !seen.insert((metadata.dev(), metadata.ino())) {
            return Err(invalid());
        }
    }
    for path in links {
        if !path.canonicalize()?.starts_with(&staging) {
            return Err(invalid());
        }
    }

    if !fs::symlink_metadata(contents)?.is_dir()
        || !fs::symlink_metadata(macos)?.is_dir()
        || !fs::symlink_metadata(&plist_path)?.is_file()
        || !fs::symlink_metadata(&binary_path)?.is_file()
    {
        return Err(invalid());
    }
    let info: BundleInfo = plist::from_file(plist_path).map_err(|_| invalid())?;
    if info.id != id || info.version != version || OsStr::new(&info.executable) != executable {
        return Err(invalid());
    }
    if !compatible_executable(&fs::read(binary_path)?, cpu) {
        return Err(invalid());
    }
    Ok(())
}

fn reserve_path(slots: &mut usize) -> io::Result<()> {
    *slots = slots.checked_sub(1).ok_or_else(invalid)?;
    Ok(())
}

fn stage_path(
    root: &Path,
    relative: &Path,
    directory: bool,
    slots: &mut usize,
) -> io::Result<PathBuf> {
    if relative.components().count() > PATH_DEPTH_LIMIT {
        return Err(invalid());
    }
    let mut dest = root.to_path_buf();
    let mut parts = relative.components().peekable();
    while let Some(part) = parts.next() {
        let Component::Normal(part) = part else {
            return Err(invalid());
        };
        dest.push(part);
        if directory || parts.peek().is_some() {
            match fs::create_dir(&dest) {
                Ok(()) => reserve_path(slots)?,
                Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {
                    if !fs::symlink_metadata(&dest)?.is_dir() {
                        return Err(invalid());
                    }
                }
                Err(error) => return Err(error),
            }
        }
    }
    Ok(dest)
}

fn refers_to(path: &Path, file: &Metadata) -> bool {
    fs::symlink_metadata(path)
        .is_ok_and(|meta| meta.dev() == file.dev() && meta.ino() == file.ino())
}

fn copy_checked<R: Read>(
    entry: &mut tar::Entry<'_, R>,
    file: &mut fs::File,
    limit: u64,
) -> io::Result<()> {
    if entry.size() > limit || io::copy(entry, file)? != entry.size() {
        return Err(invalid());
    }
    Ok(())
}

fn native_cpu() -> macho::CpuType {
    if cfg!(target_arch = "aarch64") {
        macho::CPU_TYPE_ARM64
    } else {
        macho::CPU_TYPE_X86_64
    }
}

fn compatible_executable(bytes: &[u8], cpu: macho::CpuType) -> bool {
    match FileKind::parse(bytes) {
        Ok(FileKind::MachO64) => thin_executable(bytes, cpu).is_some(),
        Ok(FileKind::MachOFat32) => {
            MachOFatFile32::parse(bytes).is_ok_and(|fat| compatible_slice(bytes, fat.arches(), cpu))
        }
        Ok(FileKind::MachOFat64) => {
            MachOFatFile64::parse(bytes).is_ok_and(|fat| compatible_slice(bytes, fat.arches(), cpu))
        }
        _ => false,
    }
}

fn compatible_slice<A: FatArch>(bytes: &[u8], arches: &[A], cpu: macho::CpuType) -> bool {
    let mut selected = arches.iter().filter(|arch| arch.cputype() == cpu);
    let Some(arch) = selected.next() else {
        return false;
    };
    selected.next().is_none()
        && arch
            .data(bytes)
            .ok()
            .and_then(|slice| thin_executable(slice, cpu))
            == Some(arch.cpusubtype())
}

fn thin_executable(bytes: &[u8], cpu: macho::CpuType) -> Option<macho::CpuSubtype> {
    let file = MachOFile64::<LittleEndian>::parse(bytes).ok()?;
    let header = file.macho_header();
    let endian = file.endian();
    let subtype = header.cpusubtype.get(endian);
    let compatible_subtype = match cpu {
        macho::CPU_TYPE_ARM64 => {
            subtype == macho::CPU_SUBTYPE_ARM64_ALL.into()
                || subtype == macho::CPU_SUBTYPE_ARM64_V8.into()
        }
        macho::CPU_TYPE_X86_64 => subtype == macho::CPU_SUBTYPE_X86_64_ALL.into(),
        _ => false,
    };
    if header.filetype.get(endian) != macho::MH_EXECUTE
        || header.cputype.get(endian) != cpu
        || !compatible_subtype
    {
        return None;
    }
    let mut commands = file.macho_load_commands().ok()?;
    let mut macos = false;
    let mut entry_point = false;
    while let Some(command) = commands.next().ok()? {
        if command.cmd() == macho::LC_VERSION_MIN_MACOSX {
            macos = true;
        }
        if let Some((build, _)) = command.build_version(endian).ok()? {
            if build.platform.get(endian) != macho::PLATFORM_MACOS {
                return None;
            }
            macos = true;
        }
        if let Some(entry) = command.entry_point().ok()? {
            if entry_point || entry.entryoff.get(endian) >= bytes.len() as u64 {
                return None;
            }
            entry_point = true;
        }
    }
    (macos && entry_point).then_some(subtype)
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::write::GzEncoder;
    use flate2::Compression;
    use tar::{Builder, EntryType, Header};

    const ID: &str = "com.example.product";
    const VERSION: &str = "2.1.0";
    const BINARY: &str = "product";

    fn thin(
        cpu: macho::CpuType,
        subtype: macho::CpuSubtypeId,
        platform: macho::Platform,
    ) -> Vec<u8> {
        [
            macho::MH_MAGIC_64,
            cpu.0,
            subtype.0,
            macho::MH_EXECUTE.0,
            2,
            48,
            0,
            0,
            macho::LC_BUILD_VERSION.0,
            24,
            platform.0,
            0,
            0,
            0,
            macho::LC_MAIN.0,
            24,
            80,
            0,
            0,
            0,
            1,
        ]
        .into_iter()
        .flat_map(u32::to_le_bytes)
        .collect()
    }

    fn arm64() -> Vec<u8> {
        thin(
            macho::CPU_TYPE_ARM64,
            macho::CPU_SUBTYPE_ARM64_ALL,
            macho::PLATFORM_MACOS,
        )
    }

    fn intel() -> Vec<u8> {
        thin(
            macho::CPU_TYPE_X86_64,
            macho::CPU_SUBTYPE_X86_64_ALL,
            macho::PLATFORM_MACOS,
        )
    }

    fn append(tar: &mut Builder<GzEncoder<Vec<u8>>>, path: &str, bytes: &[u8], mode: u32) {
        let mut header = Header::new_gnu();
        header.set_size(bytes.len() as u64);
        header.set_mode(mode);
        tar.append_data(&mut header, path, bytes).unwrap();
    }

    fn make_archive(
        id: &str,
        version: &str,
        binary: &[u8],
        extra: impl FnOnce(&mut Builder<GzEncoder<Vec<u8>>>),
    ) -> Vec<u8> {
        let mut tar = Builder::new(GzEncoder::new(Vec::new(), Compression::fast()));
        let mut metadata = plist::Dictionary::new();
        metadata.insert("CFBundleIdentifier".into(), id.into());
        metadata.insert("CFBundleShortVersionString".into(), version.into());
        metadata.insert("CFBundleExecutable".into(), BINARY.into());
        let mut info = Vec::new();
        plist::to_writer_binary(&mut info, &metadata).unwrap();
        append(&mut tar, "Product.app/Contents/Info.plist", &info, 0o644);
        append(
            &mut tar,
            "Product.app/Contents/MacOS/product",
            binary,
            0o755,
        );
        extra(&mut tar);
        tar.into_inner().unwrap().finish().unwrap()
    }

    fn accepts(bytes: &[u8], cpu: macho::CpuType) -> bool {
        let stage = TempDir::new().unwrap();
        verify_in(bytes, ID, VERSION, OsStr::new(BINARY), stage.path(), cpu).is_ok()
    }

    #[test]
    fn checks_bundle_id_version_and_native_executable() {
        let native = make_archive(ID, VERSION, &arm64(), |_| {});
        assert!(accepts(&native, macho::CPU_TYPE_ARM64));
        assert!(!accepts(&native, macho::CPU_TYPE_X86_64));
        assert!(accepts(
            &make_archive(ID, VERSION, &intel(), |_| {}),
            macho::CPU_TYPE_X86_64
        ));
        for bytes in [
            make_archive("com.example.different", VERSION, &arm64(), |_| {}),
            make_archive(ID, "2.0.0", &arm64(), |_| {}),
            make_archive(ID, VERSION, b"not a binary", |_| {}),
            make_archive(
                ID,
                VERSION,
                &thin(
                    macho::CPU_TYPE_ARM64,
                    macho::CPU_SUBTYPE_ARM64_ALL,
                    macho::PLATFORM_IOS,
                ),
                |_| {},
            ),
        ] {
            assert!(!accepts(&bytes, macho::CPU_TYPE_ARM64));
        }
    }

    #[test]
    fn accepts_real_native_image_and_universal_binary_slices() {
        let exe = fs::read(std::env::current_exe().unwrap()).unwrap();
        assert!(compatible_executable(&exe, native_cpu()));
        let mut fat: Vec<u8> = [
            macho::FAT_MAGIC,
            2,
            macho::CPU_TYPE_ARM64.0,
            macho::CPU_SUBTYPE_ARM64_ALL.0,
            64,
            84,
            2,
            macho::CPU_TYPE_X86_64.0,
            macho::CPU_SUBTYPE_X86_64_ALL.0,
            148,
            84,
            2,
        ]
        .into_iter()
        .flat_map(u32::to_be_bytes)
        .collect();
        fat.resize(64, 0);
        fat.extend(arm64());
        fat.extend(intel());
        let bytes = make_archive(ID, VERSION, &fat, |_| {});
        assert!(accepts(&bytes, macho::CPU_TYPE_ARM64));
        assert!(accepts(&bytes, macho::CPU_TYPE_X86_64));
        // A fat table cannot relabel an otherwise incompatible image.
        fat[64 + 4..64 + 8].copy_from_slice(&macho::CPU_TYPE_X86_64.0.to_le_bytes());
        assert!(!compatible_executable(&fat, macho::CPU_TYPE_ARM64));
    }

    #[test]
    fn rejects_a_conflicting_root_and_duplicate_destinations() {
        for path in [
            "Other.app/Contents/Resources/data",
            "Product.app/Contents/Info.plist",
            "Product.app/Contents/MacOS/./product",
        ] {
            let bytes = make_archive(ID, VERSION, &arm64(), |tar| append(tar, path, b"x", 0o644));
            assert!(!accepts(&bytes, macho::CPU_TYPE_ARM64), "{path}");
        }
        let stage = TempDir::new().unwrap();
        fs::write(stage.path().join("Probe"), b"").unwrap();
        if stage.path().join("probe").exists() {
            let bytes = make_archive(ID, VERSION, &arm64(), |tar| {
                append(tar, "Product.app/contents/info.plist", b"x", 0o644);
            });
            assert!(!accepts(&bytes, macho::CPU_TYPE_ARM64));
        }
    }

    #[test]
    fn supports_internal_symlinks_without_following_them_during_extraction() {
        for (target, child, accepted) in [
            ("target", false, true),
            ("../MacOS/product", false, true),
            ("../../../outside", false, false),
            ("target", true, false),
        ] {
            let bytes = make_archive(ID, VERSION, &arm64(), |tar| {
                append(
                    tar,
                    "Product.app/Contents/Resources/target/file",
                    b"x",
                    0o644,
                );
                let mut header = Header::new_gnu();
                header.set_entry_type(EntryType::Symlink);
                header.set_size(0);
                header.set_mode(0o777);
                tar.append_link(&mut header, "Product.app/Contents/Resources/link", target)
                    .unwrap();
                if child {
                    append(
                        tar,
                        "Product.app/Contents/Resources/link/other",
                        b"x",
                        0o644,
                    );
                }
            });
            let stage = TempDir::new().unwrap();
            let result = verify_in(
                &bytes,
                ID,
                VERSION,
                OsStr::new(BINARY),
                stage.path(),
                macho::CPU_TYPE_ARM64,
            );
            assert_eq!(result.is_ok(), accepted, "{target}: {result:?}");
        }
    }

    #[test]
    fn accepts_the_standard_tauri_tar_builder_layout() {
        use std::os::unix::fs::PermissionsExt;
        let fixture = TempDir::new().unwrap();
        let app = fixture.path().join("Custom Product.app");
        let contents = app.join("Contents");
        let executable = contents.join("MacOS").join(BINARY);
        fs::create_dir_all(executable.parent().unwrap()).unwrap();
        fs::write(&executable, arm64()).unwrap();
        fs::set_permissions(&executable, fs::Permissions::from_mode(0o755)).unwrap();
        let mut metadata = plist::Dictionary::new();
        metadata.insert("CFBundleIdentifier".into(), ID.into());
        metadata.insert("CFBundleShortVersionString".into(), VERSION.into());
        metadata.insert("CFBundleExecutable".into(), BINARY.into());
        plist::to_file_xml(contents.join("Info.plist"), &metadata).unwrap();

        let resources = contents.join("Resources");
        fs::create_dir(&resources).unwrap();
        let name = "x".repeat(110);
        fs::write(resources.join(&name), b"resource").unwrap();
        symlink(&name, resources.join("alias")).unwrap();
        let archive = || {
            let mut tar = Builder::new(GzEncoder::new(Vec::new(), Compression::fast()));
            tar.follow_symlinks(false);
            tar.append_dir_all(app.file_name().unwrap(), &app).unwrap();
            tar.into_inner().unwrap().finish().unwrap()
        };
        assert!(accepts(&archive(), macho::CPU_TYPE_ARM64));
        fs::set_permissions(&executable, fs::Permissions::from_mode(0o644)).unwrap();
        assert!(!accepts(&archive(), macho::CPU_TYPE_ARM64));
    }

    #[test]
    fn uses_same_volume_temp_for_an_app_in_an_unwritable_parent() {
        use std::os::unix::fs::PermissionsExt;
        let temp = TempDir::new().unwrap();
        let parent = temp.path().join("Applications");
        let executable = parent.join("Product.app/Contents/MacOS/product");
        fs::create_dir_all(executable.parent().unwrap()).unwrap();
        fs::set_permissions(&parent, fs::Permissions::from_mode(0o555)).unwrap();
        let binary = if native_cpu() == macho::CPU_TYPE_ARM64 {
            arm64()
        } else {
            intel()
        };
        let bytes = make_archive(ID, VERSION, &binary, |_| {});
        let result = verify(&bytes, ID, VERSION, &executable);
        fs::set_permissions(&parent, fs::Permissions::from_mode(0o755)).unwrap();
        assert!(result.is_ok());
    }

    #[test]
    fn counts_implicit_directories_against_the_namespace_limit() {
        let temp = TempDir::new().unwrap();
        let mut slots = 1;
        assert!(stage_path(temp.path(), Path::new("a/b"), false, &mut slots).is_ok());
        assert!(stage_path(temp.path(), Path::new("a/b/c"), false, &mut slots).is_err());
    }

    #[test]
    fn bounds_expansion_and_detects_bad_gzip_trailers() {
        let bytes = make_archive(ID, VERSION, &arm64(), |_| {});
        assert!(check_archive_envelope(&bytes, ARCHIVE_LIMIT).is_ok());
        assert!(check_archive_envelope(&bytes, 512).is_err());
        let mut corrupted = bytes;
        let crc = corrupted.len() - 8;
        corrupted[crc] ^= 1;
        assert!(check_archive_envelope(&corrupted, ARCHIVE_LIMIT).is_err());
    }

    #[test]
    fn rejects_duplicate_plist_authority_keys() {
        let duplicate = br#"<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>com.example.different</string>
<key>CFBundleIdentifier</key><string>com.example.product</string>
<key>CFBundleExecutable</key><string>product</string>
<key>CFBundleShortVersionString</key><string>2.1.0</string>
</dict></plist>"#;
        assert!(plist::from_bytes::<BundleInfo>(duplicate).is_err());
    }
}
