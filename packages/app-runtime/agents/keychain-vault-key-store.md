# Keychain vault key store

`src/keychain-vault-key-store.ts` seals vault items under a key held in the OS
keychain. The desktop wrapper opts in with `SMRT_DESKTOP_KEYCHAIN=1`;
otherwise `secretMasterKey()` uses the file store.

- Fails closed: when sealed items exist without a readable keychain key it
  throws. It never falls back to the file store and never generates a new key
  over existing sealed items.
- On macOS the sidecar uses the native `@napi-rs/keyring` binding. Keep the
  item service, account and hex representation stable. A missing binding or
  denied read is an operation failure. An explicitly injected command runner
  retains its command contract. Pin both Darwin bindings and their shared
  development types to the same version. The all-platform loader references
  a missing relative WASI file and cannot be shipped by the desktop bundler.
- Tests use fakes only (`keychain-vault-key-store.test.ts` and
  `__tests__/macos-keychain.test.ts`). Never touch the real keychain.
