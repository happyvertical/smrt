// Which writes the vault allows on this computer (#4810). app-runtime owns the
// rule and gates every object save of this process (`installVaultWriteGate`).
// Two things it cannot see are handled here:
//
// - the person's own app runs in a worker thread with its own registry, so the
//   engine asks `admitAppWrite` before each write to it;
// - a vault chosen while the app runs is followed at once, not from the next
//   start on (`followChosenVault`).
import {
  createVaultWriter,
  installVaultWriteGate,
  markVaultWritesPending,
  VaultWriteRefusedError,
  type VaultWriter,
  type VaultWriterStatus,
} from '@happyvertical/smrt-app-runtime';
import type { VaultWriterConnection } from '@happyvertical/smrt-app-runtime/sveltekit';
import type { BackupPlace } from './backup-store.ts';
import { vaultWriterConnection } from './backup-vault.ts';

/** True once the runtime itself follows an account; it then keeps doing so. */
let followedByRuntime = false;
/** The writer started here, for a vault chosen while the app runs. */
let chosen: { writer: VaultWriter; gated: boolean } | undefined;
let following: Promise<void> | undefined;

/** The runtime's `vaultWriter`: asked once, when the app starts. */
export async function vaultWriterAtStart(
  place: BackupPlace,
): Promise<VaultWriterConnection | undefined> {
  const connection = await vaultWriterConnection(place);
  followedByRuntime = connection !== undefined;
  return connection;
}

/**
 * Follow the vault the owner just chose and confirmed. Resolves when the relay
 * answered or after 3 seconds, and never rejects. Does nothing when the vault
 * is not chosen, or when an account is followed already: another account is
 * followed from the next start on.
 */
export function followChosenVault(
  place: BackupPlace,
  connect: () => Promise<VaultWriterConnection | undefined> = () =>
    vaultWriterConnection(place),
): Promise<void> {
  following ??= (async () => {
    if (followedByRuntime || chosen) return;
    const connection = await connect();
    if (!connection) return;
    const { stateRoot } = place;
    // Not before the relay's first answer: until then this computer has no
    // place in the account, which the gate refuses, and the app was writable.
    const gate = ({ state, writable }: VaultWriterStatus) => {
      if (!own || own.gated || (state === 'unavailable' && !writable)) return;
      own.gated = true;
      installVaultWriteGate({ stateRoot, writer: own.writer });
    };
    const writer = createVaultWriter({
      ...connection,
      stateRoot,
      onChange: gate,
    });
    const own = { writer, gated: false };
    chosen = own;
    void writer.start();
    await writer.ready();
  })()
    // Nobody is signed in, or the account cannot be read: the next start.
    .catch(() => undefined)
    .finally(() => {
      following = undefined;
    });
  return following;
}

/** Shutdown: give the lease back so another device need not wait for it. */
export async function stopFollowing(): Promise<void> {
  await following;
  const last = chosen;
  chosen = undefined;
  await last?.writer.stop();
}

export interface WriterSource {
  applicationStateRoot(): string;
  vaultWriterStatus(): Promise<VaultWriterStatus>;
}

/**
 * What the vault allows here now, for the write rule and for the screen alike.
 * A vault chosen a moment ago whose relay has not answered yet takes nothing
 * away; a refusal of the relay on record does stand.
 */
export async function vaultStatusNow(
  runtime: WriterSource,
): Promise<VaultWriterStatus> {
  if (chosen?.gated) return chosen.writer.status();
  const status = await runtime.vaultWriterStatus();
  return chosen && ['idle', 'unavailable'].includes(status.state)
    ? { ...status, writable: true, vaultIssue: 'relay-unavailable' }
    : status;
}

/**
 * Admit one write to the person's app, or refuse it with the error the
 * runtime's gate throws for every other write. An admitted write is noted, so
 * a later restore knows that this computer has unpublished changes.
 */
export async function admitAppWrite(runtime: WriterSource): Promise<void> {
  if (chosen?.gated) await chosen.writer.ready();
  const status = await vaultStatusNow(runtime);
  if (!status.configured) return;
  if (!status.writable) throw new VaultWriteRefusedError(status.state);
  markVaultWritesPending(runtime.applicationStateRoot());
}
