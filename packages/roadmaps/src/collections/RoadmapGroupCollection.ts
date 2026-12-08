/**
 * Collection for {@link RoadmapGroup}. Reads only: every write goes through
 * `RoadmapService`.
 *
 * @packageDocumentation
 */

import { SmrtCollection, smrt } from '@happyvertical/smrt-core';
import { RoadmapGroup } from '../models/RoadmapGroup.js';

/** Tenant-scoped reads of {@link RoadmapGroup} rows. */
// Core applies a collection's `@smrt()` config to its item class as well,
// so this repeats the model's read-only surface exactly.
@smrt({
  api: { include: ['list', 'get'] },
  mcp: { include: ['list', 'get'] },
  cli: { include: ['list', 'get'], skipApiCheck: true },
})
export class RoadmapGroupCollection extends SmrtCollection<RoadmapGroup> {
  static readonly _itemClass = RoadmapGroup;
}
