/** Shared test setup: an in-memory SQLite database and actor builders. */

import { getTestDatabase } from '@happyvertical/smrt-core';
import type { DatabaseInterface } from '@happyvertical/smrt-core/migrations';
import { RoadmapService } from '../../service.js';
import type {
  RoadmapActor,
  RoadmapActorKind,
  RoadmapSubject,
} from '../../types.js';

/** The package's persisted classes, for test schema setup. */
export const ROADMAP_CLASSES = [
  '@happyvertical/smrt-roadmaps:RoadmapItem',
  '@happyvertical/smrt-roadmaps:RoadmapGroup',
  '@happyvertical/smrt-roadmaps:RoadmapBlocker',
  '@happyvertical/smrt-roadmaps:RoadmapWorkLink',
  '@happyvertical/smrt-roadmaps:RoadmapChange',
];

/** Open a fresh in-memory database with every roadmap table. */
export async function openDb(): Promise<DatabaseInterface> {
  return getTestDatabase({
    type: 'sqlite',
    url: ':memory:',
    classes: ROADMAP_CLASSES,
  });
}

/** Build an actor in a tenant. */
export function actorOf(
  tenantId: string,
  kind: RoadmapActorKind,
  id = kind === 'person' ? 'person-1' : 'agent-1',
): RoadmapActor {
  return { tenantId, kind, id };
}

/** A fresh subject. */
export function subjectOf(id = crypto.randomUUID()): RoadmapSubject {
  return { metaType: '@test/app:Product', metaId: id };
}

/** A service, a tenant, one agent, one person and one subject. */
export function setup(db: DatabaseInterface) {
  const tenantId = crypto.randomUUID();
  return {
    service: new RoadmapService({ db }),
    tenantId,
    agent: actorOf(tenantId, 'agent'),
    person: actorOf(tenantId, 'person'),
    subject: subjectOf(),
  };
}
