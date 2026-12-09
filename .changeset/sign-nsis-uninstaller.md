---
'@happyvertical/smrt-desktop': patch
---

Sign the NSIS uninstaller in the Windows release (smrt#5954). NSIS hands the generated uninstaller to the sign command as a `*.tmp` PE; the sign relay refused it, so `uninstall.exe` shipped unsigned and the strict Authenticode check failed. The relay now records that file as a signable `.exe` (kind `uninstaller`), the existing Azure signing step signs it with the other binaries, and the repack applies it back over the temporary file. Verification is unchanged: every executable, uninstaller included, must be Valid and share one signer.
