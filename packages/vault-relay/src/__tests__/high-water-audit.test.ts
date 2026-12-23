/** The audit order of a high-water reset (#4833). */
import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { VaultRelayStore } from '../metadata-store.js';
import {
  createHarness,
  newDevice,
  registerDevice,
  uploadSnapshot,
} from './helpers.js';

describe('high-water reset audit order (#4833)', () => {
  it('records what will be removed before removing it, even if the reset fails', async () => {
    class FailingStore extends VaultRelayStore {
      override async resetHighWater(): Promise<boolean> {
        throw new Error('database went away');
      }
    }
    const g = await createHarness({
      createStore: (db) => new FailingStore(db),
    });
    try {
      const device = newDevice('acct-a', 'device-a');
      await registerDevice(g, device);
      await uploadSnapshot(g, device, 1, randomBytes(10));
      await expect(
        g.relay.resetHighWater('acct-a', 0, { removeSnapshotsAbove: true }),
      ).rejects.toThrow('database went away');
      const records = await new VaultRelayStore(g.db).listAudit(10);
      expect(records).toMatchObject([
        { action: 'high_water_reset_started', snapshots: 1, bytes: 10 },
      ]);
      expect(JSON.parse(records[0]?.detail as string)).toMatchObject({
        previous: 1,
        to: 0,
        sequences: [1],
      });
    } finally {
      await g.close();
    }
  });
});
