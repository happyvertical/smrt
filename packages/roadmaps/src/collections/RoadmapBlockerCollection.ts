/**
 * Collection for {@link RoadmapBlocker}. Reads only: every write goes through
 * `RoadmapService`.
 *
 * @packageDocumentation
 */

import { SmrtCollection, smrt } from '@happyvertical/smrt-core';
import { RoadmapBlocker } from '../models/RoadmapBlocker.js';

/** Tenant-scoped reads of {@link RoadmapBlocker} rows. */
// Core applies a collection's `@smrt()` config to its item class as well,
// so this repeats the model's read-only surface exactly.
@smrt({
  api: { include: ['list', 'get'] },
  mcp: { include: ['list', 'get'] },
  cli: { include: ['list', 'get'], skipApiCheck: true },
})
export class RoadmapBlockerCollection extends SmrtCollection<RoadmapBlocker> {
  static readonly _itemClass = RoadmapBlocker;
}
