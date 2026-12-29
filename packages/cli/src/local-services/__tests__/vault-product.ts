// The product's side of a vault backup: the real relay on its own test harness
// and an account service that hands out devices.
import type { VaultService } from '../backup-vault.js';
import { BACKUP_VAULT_FEATURE } from '../feature-grants.js';
import type {
  VaultAccountRecords,
  VaultBackupHost,
} from '../vault-backup-host.js';

export const RELAY = 'http://127.0.0.1:9';

export interface Harness {
  relay: {
    handle(request: Request): Promise<Response>;
    resetHighWater(
      accountId: string,
      sequence: number,
      options: { removeSnapshotsAbove: boolean },
    ): Promise<unknown>;
  };
  clock: { now: number };
  close(): Promise<void>;
}
interface Device {
  accountId: string;
  privateKey: import('node:crypto').KeyObject;
}
// The relay's own test harness. Not a typed import: its sources are not checked
// under this package's settings.
const HARNESS = new URL(
  '../../../../vault-relay/src/__tests__/helpers.ts',
  import.meta.url,
).href;
export const { createHarness, newDevice, registerDevice } = (await import(
  /* @vite-ignore */ HARNESS
)) as {
  createHarness(options: unknown): Promise<Harness>;
  newDevice(accountId: string, deviceId: string): Device;
  registerDevice(relay: Harness, device: Device): Promise<unknown>;
};

/** The product's side: an account service with the relay behind it. */
export async function vaultProduct() {
  /** Off: the plan ended, for the relay and for the app. */
  const plan = { active: true };
  const relay: Harness = await createHarness({
    entitlements: {
      resolver: {
        explain: async () =>
          plan.active
            ? { enabled: true, decidedBy: 'plan_grant' }
            : { enabled: false, decidedBy: 'default' },
        findGrantingPlan: async () => ({
          planKey: 'vault',
          planId: 'plan-vault',
          name: 'Vault',
        }),
      },
    },
    policy: {
      quota: { maxBytes: 50_000_000, maxSnapshots: 20 },
      retention: { keepLast: 10, keepWithinMs: 0 },
      limits: {
        maxChunkBytes: 8 * 1024 * 1024,
        uploadTtlMs: 60_000,
        maxClockSkewMs: 30_000,
        leaseTtlMs: 30_000,
      },
    },
  });
  relay.clock.now = Date.now();
  const published: { records?: VaultAccountRecords } = {};
  const net = { down: false };
  const device = async (deviceId: string): Promise<VaultService> => {
    const { sign } = await import('node:crypto');
    const made = newDevice('acct-a', deviceId);
    await registerDevice(relay, made);
    const host: VaultBackupHost = {
      signer: async () => ({
        accountId: made.accountId,
        deviceId,
        sign: async (message) =>
          new Uint8Array(sign(null, message, made.privateKey)),
      }),
      readRecords: async () => published.records,
      publishRecords: async (_account, records) => {
        published.records = records;
      },
      entitlements: {
        status: async () => ({
          featureKeys: plan.active ? [BACKUP_VAULT_FEATURE] : [],
        }),
      },
      fetch: (async (input, init) => {
        if (net.down) throw new TypeError('fetch failed');
        relay.clock.now = Date.now();
        return relay.relay.handle(
          new Request(String(input), init as RequestInit),
        );
      }) as typeof fetch,
    };
    return { url: RELAY, host };
  };
  return { relay, published, net, plan, device };
}
