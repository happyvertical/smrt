/**
 * Collection for {@link RoadmapWorkLink}. Reads only: every write goes
 * through `RoadmapService`.
 *
 * @packageDocumentation
 */

import { SmrtCollection, smrt } from '@happyvertical/smrt-core';
import { RoadmapWorkLink } from '../models/RoadmapWorkLink.js';

/** Tenant-scoped reads of {@link RoadmapWorkLink} rows. */
// Core applies a collection's `@smrt()` config to its item class as well,
// so this repeats the model's read-only surface exactly.
@smrt({
  api: { include: ['list', 'get'] },
  mcp: { include: ['list', 'get'] },
  cli: { include: ['list', 'get'], skipApiCheck: true },
})
export class RoadmapWorkLinkCollection extends SmrtCollection<RoadmapWorkLink> {
  static readonly _itemClass = RoadmapWorkLink;
}
