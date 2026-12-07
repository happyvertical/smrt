/**
 * Collection for {@link RoadmapChange}. Reads only: every write goes through
 * `RoadmapService`.
 *
 * @packageDocumentation
 */

import { SmrtCollection, smrt } from '@happyvertical/smrt-core';
import { RoadmapChange } from '../models/RoadmapChange.js';

/** Tenant-scoped reads of {@link RoadmapChange} rows. */
// Core applies a collection's `@smrt()` config to its item class as well,
// so this repeats the model's read-only surface exactly.
@smrt({
  api: { include: ['list', 'get'] },
  mcp: { include: ['list', 'get'] },
  cli: { include: ['list', 'get'], skipApiCheck: true },
})
export class RoadmapChangeCollection extends SmrtCollection<RoadmapChange> {
  static readonly _itemClass = RoadmapChange;
}
