// Which writes the vault allows on this computer (#4810). app-runtime owns the
// rule and gates every object save of this process (`installVaultWriteGate`).
// Two things it cannot see are handled here:
//
// - the person's own app runs in a worker thread with its own registry, so the
//   engine asks `admitAppWrite` before each write to it;
// - a vault chosen while the app runs is followed at once, not from the next
//   start on (`followChosenVault`), and one the owner stops using is left at
//   once (`leaveVault`).
import {
  admitVaultWrite,
  createVaultWriter,
  installVaultWriteGate,
  type VaultWriter,
  type VaultWriterStatus,
} from '@happyvertical/smrt-app-runtime';
import type { VaultWriterConnection } from '@happyvertical/smrt-app-runtime/sveltekit';
import type { BackupPlace } from './backup-store.ts';
import { vaultWriterConnection } from './backup-vault.ts';

/** True while the runtime itself follows an account, from the start on. */
let followedByRuntime = false;
/** The writer started here, for a vault chosen while the app runs. */
let chosen: VaultWriter | undefined;
let following: Promise<void> | undefined;
/** The lease of a vault that was left, on its way back to the relay. */
let returning: Promise<void> | undefined;

/** The runtime's `vaultWriter`: asked once, when the app starts. */
export async function vaultWriterAtStart(
  place: BackupPlace,
): Promise<VaultWriterConnection | null | undefined> {
  const connection = await vaultWriterConnection(place);
  followedByRuntime = Boolean(connection);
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
  connect: () => Promise<VaultWriterConnection | null | undefined> = () =>
    vaultWriterConnection(place),
): Promise<void> {
  following ??= (async () => {
    if (followedByRuntime || chosen) return;
    const connection = await connect();
    if (!connection) return;
    const { stateRoot } = place;
    const writer = createVaultWriter({ ...connection, stateRoot });
    chosen = writer;
    installVaultWriteGate({ stateRoot, writer });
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

/**
 * The owner stopped using the vault: this computer is written again, whatever
 * the relay said last, and its changes count as not in the vault. Choosing the
 * vault again is like joining it: the relay's answer decides. Does not wait
 * for the relay.
 */
export async function leaveVault(runtime: {
  leaveVaultAccount(): Promise<void>;
}): Promise<void> {
  await following;
  const last = chosen;
  chosen = undefined;
  followedByRuntime = false;
  // Stopped before the record goes, so that it cannot write another one.
  if (last) returning = last.stop();
  await runtime.leaveVaultAccount();
}

/** Shutdown: give the lease back so another device need not wait for it. */
export async function stopFollowing(): Promise<void> {
  await following;
  const last = chosen;
  chosen = undefined;
  await Promise.all([returning, last?.stop()]);
}

export interface WriterSource {
  applicationStateRoot(): string;
  vaultWriterStatus(): Promise<VaultWriterStatus>;
  admitVaultWrite(): Promise<void>;
}

/** What the vault allows here now, for the screen. */
export async function vaultStatusNow(
  runtime: WriterSource,
): Promise<VaultWriterStatus> {
  return chosen ? chosen.status() : runtime.vaultWriterStatus();
}

/**
 * Admit one write to the person's app, or refuse it, by the step the runtime's
 * gate takes for every other write: the same wait for the relay's first
 * answer, the same error, the same note of an unpublished change.
 */
export async function admitAppWrite(runtime: WriterSource): Promise<void> {
  await (chosen
    ? admitVaultWrite({
        stateRoot: runtime.applicationStateRoot(),
        writer: chosen,
      })
    : runtime.admitVaultWrite());
}
