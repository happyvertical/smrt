/**
 * @happyvertical/smrt-roadmaps
 *
 * Flat per-subject roadmaps: items in exactly one group, "blocked by" links
 * (no cycles), derived done/ready/blocked/waiting state, owner sign-off that
 * only a person can confirm, attribution of every change, work links the
 * Work side can complete, and idempotent templates.
 *
 * @example
 * ```typescript
 * import { RoadmapService } from '@happyvertical/smrt-roadmaps';
 *
 * const roadmaps = new RoadmapService({ db });
 * const agent = { tenantId, kind: 'agent', id: 'agent-1' } as const;
 * const subject = { metaType: '@acme/app:Product', metaId: product.id };
 * await roadmaps.applyTemplate(agent, subject, 'launch-readiness');
 * const ready = await roadmaps.readyToStart(agent, subject);
 * ```
 *
 * @packageDocumentation
 */

// Self-register this package's manifest before any @smrt() decorator fires
// downstream. Must come first. See __smrt-register__.ts (#1132).
import './__smrt-register__.js';

export { resolveAmbientActor } from './actor.js';
export { RoadmapBlockerCollection } from './collections/RoadmapBlockerCollection.js';
export { RoadmapChangeCollection } from './collections/RoadmapChangeCollection.js';
export { RoadmapGroupCollection } from './collections/RoadmapGroupCollection.js';
export { RoadmapItemCollection } from './collections/RoadmapItemCollection.js';
export { RoadmapWorkLinkCollection } from './collections/RoadmapWorkLinkCollection.js';
export {
  deriveStates,
  isSatisfied,
  requirementsMap,
  transitiveRequirements,
  wouldCreateCycle,
} from './graph.js';
export { RoadmapBlocker } from './models/RoadmapBlocker.js';
export { RoadmapChange } from './models/RoadmapChange.js';
export { RoadmapGroup } from './models/RoadmapGroup.js';
export { RoadmapItem } from './models/RoadmapItem.js';
export { RoadmapWorkLink } from './models/RoadmapWorkLink.js';
export {
  type AddRoadmapItemInput,
  type ApplyTemplateResult,
  type ReportLinkCompletedResult,
  RoadmapService,
  type RoadmapServiceOptions,
  type RoadmapWorkReference,
  type UpdateRoadmapItemInput,
} from './service.js';
export {
  defineRoadmapTemplate,
  getRoadmapTemplate,
  LAUNCH_READINESS_TEMPLATE,
  listRoadmapTemplates,
  type RoadmapTemplate,
  type RoadmapTemplateItem,
  unregisterRoadmapTemplate,
} from './templates.js';
export {
  DEFAULT_ROADMAP_GROUPS,
  ROADMAP_ACTOR_KINDS,
  ROADMAP_CHANGE_ACTIONS,
  ROADMAP_ITEM_STATUSES,
  ROADMAP_SIGN_OFF_STATES,
  type RoadmapActor,
  type RoadmapActorKind,
  type RoadmapChangeAction,
  RoadmapError,
  type RoadmapErrorCode,
  type RoadmapGroupSummary,
  type RoadmapItemState,
  type RoadmapItemStatus,
  type RoadmapItemView,
  type RoadmapNeededFor,
  type RoadmapSignOffState,
  type RoadmapSubject,
  WORK_SCORECARD_AREA_GROUPS,
} from './types.js';
