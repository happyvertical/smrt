import { createRequire } from 'node:module';

// Load only the matching native addon. The all-platform JS loader also
// references an absent WASI file, which cannot pass desktop bundle validation.
// Resolve from the runtime package, including when the CLI imports a subpath.
export function macOsKeyring(): Pick<
  typeof import('@napi-rs/keyring'),
  'AsyncEntry'
> {
  const load = createRequire(import.meta.url);
  if (process.platform === 'darwin') {
    if (process.arch === 'arm64') return load('@napi-rs/keyring-darwin-arm64');
    if (process.arch === 'x64') return load('@napi-rs/keyring-darwin-x64');
  }
  throw new Error('Unsupported macOS Keychain architecture');
}
