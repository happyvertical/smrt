//! NSIS uses an x86 installer stub even for arm64 products. Its signed
//! original filename is the publisher's architecture assertion.
use base64::{engine::general_purpose::STANDARD, Engine};

pub(super) fn verify(
    bytes: &[u8],
    signature: &str,
    version: &str,
    product_name: &str,
    arch: &str,
) -> Result<(), ()> {
    // The caller has already verified the payload and trusted comment with
    // Tauri against the product key and announced version.
    let signature = STANDARD.decode(signature).map_err(|_| ())?;
    let signature = std::str::from_utf8(&signature).map_err(|_| ())?;
    let comment = signature
        .lines()
        .nth(2)
        .and_then(|line| line.strip_prefix("trusted comment: "))
        .ok_or(())?;
    let mut files = comment
        .split('\t')
        .filter_map(|field| field.strip_prefix("file:"));
    let file = files.next().ok_or(())?;
    let suffix = match arch {
        "x86_64" => "x64",
        "aarch64" => "arm64",
        _ => return Err(()),
    };
    if files.next().is_some() || file != format!("{product_name}_{version}_{suffix}-setup.exe") {
        return Err(());
    }
    // Refuse a macOS archive, MSI, or truncated executable before stopping the companion.
    let offset = u32::from_le_bytes(
        bytes
            .get(0x3c..0x40)
            .ok_or(())?
            .try_into()
            .map_err(|_| ())?,
    ) as usize;
    if !bytes.starts_with(b"MZ")
        || offset < 0x40
        || !bytes
            .get(offset..)
            .is_some_and(|header| header.starts_with(b"PE\0\0") && header.len() >= 24)
    {
        return Err(());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn signature(file: &str) -> String {
        STANDARD.encode(format!("untrusted comment: fixture\nbody\ntrusted comment: timestamp:1\tfile:{file}\tversion:2.0.0\nglobal\n"))
    }

    #[test]
    fn binds_signed_installer_name_to_native_architecture_and_rejects_other_payloads() {
        let mut pe = vec![0_u8; 128];
        pe[..2].copy_from_slice(b"MZ");
        pe[0x3c] = 0x40;
        pe[0x40..0x44].copy_from_slice(b"PE\0\0");
        for (arch, native, foreign) in [("x86_64", "x64", "arm64"), ("aarch64", "arm64", "x64")] {
            let valid = signature(&format!("Product_2.0.0_{native}-setup.exe"));
            assert_eq!(verify(&pe, &valid, "2.0.0", "Product", arch), Ok(()));
            assert!(verify(
                &pe,
                &signature(&format!("Product_2.0.0_{foreign}-setup.exe")),
                "2.0.0",
                "Product",
                arch
            )
            .is_err());
            assert!(verify(&pe, &valid, "3.0.0", "Product", arch).is_err());
            assert!(verify(&pe, &valid, "2.0.0", "Another product", arch).is_err());
            assert!(verify(b"MZ", &valid, "2.0.0", "Product", arch).is_err());
            assert!(verify(
                &pe,
                &signature("Product.app.tar.gz"),
                "2.0.0",
                "Product",
                arch
            )
            .is_err());
            assert!(verify(&pe, "garbage", "2.0.0", "Product", arch).is_err());
        }
    }
}
