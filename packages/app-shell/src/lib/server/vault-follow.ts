// Which writes the vault allows on this computer (#4810). The person's own app
// runs in a worker thread with its own registry, so the engine asks
// `admitAppWrite` before each write to it.
export {
  admitAppWrite,
  vaultWriterAtStart,
} from '@happyvertical/smrt-cli/local-services';
