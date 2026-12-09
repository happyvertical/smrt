---
'@happyvertical/smrt-desktop': minor
'@happyvertical/smrt-cli': minor
---

Consumer desktop releases can sign Windows x64 installers and executables with Authenticode through Azure Artifact Signing (GitHub OIDC, no client secret). `smrt desktop build` gains `--sign-relay record|apply` and `--sign-relay-dir`, which route every binary Tauri would sign through a relay so the reusable workflow can sign them in a separate job and package the NSIS installer again; the package ships `sign-relay.mjs` and `release-windows.mjs`. Callers of `desktop-consumer-build.yml` must grant `id-token: write`.
