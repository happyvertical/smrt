import { getTestDatabase, ObjectRegistry } from '@happyvertical/smrt-core';
import { disableTenancy, enableTenancy } from '@happyvertical/smrt-tenancy';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { snapshotObjectRegistryState } from '../../../core/src/test-utils.js';
import '../index.js';
import { HistoricalSalesLine } from '../models/HistoricalSalesLine.js';
import { proveHistoricalSourceChildren } from './helpers/historical-lines-suite.js';

/**
 * The 1110-row historical source-line scale (past the 1000-row page limit)
 * with an app replacing the line constructor (#4931). Kept apart from the
 * constructor sweep, which captures a stack per resolve and timed out at 60 s
 * on loaded CI runners when run at this scale (#5682, #6088); the sweep proves
 * every construction site at a small count and this file proves the scale.
 */
describe('#4931 app replacement at historical-lines scale', () => {
  let restoreRegistry: (() => void) | undefined;
  let app: Record<string, unknown>;
  beforeAll(async () => {
    restoreRegistry = snapshotObjectRegistryState();
    app = await import('./issue-4931-app.fixture.js');
  });
  afterAll(() => restoreRegistry?.());

  it('keeps 1110 historical lines on the effective constructor', async () => {
    expect(
      ObjectRegistry.resolveEffectiveConstructor(HistoricalSalesLine),
    ).toBe(app.HistoricalSalesLine);
    const db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
    enableTenancy();
    try {
      await proveHistoricalSourceChildren(db, 1110);
    } finally {
      disableTenancy();
      await db.close?.();
    }
  }, 60000);
});
