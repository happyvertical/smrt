import { randomUUID } from 'node:crypto';
import { withTenant } from '@happyvertical/smrt-tenancy';
import type { MinimalRowFixture } from '@happyvertical/smrt-vitest/minimal-row';
import { ProgressionEditorialService } from '../progression-editorial-service.js';

const withProgression: MinimalRowFixture = ({ db, probe }) => {
  const tenantId = randomUUID();
  const actorUserId = randomUUID();
  return withTenant({ tenantId, userId: actorUserId }, async () => {
    const editorial = new ProgressionEditorialService(db, () => true);
    const { progressionKey, revision } = await editorial.appendProgression(
      { tenantId, actorUserId },
      {
        progressionKey: 'minimal',
        expectedRevision: null,
        title: 'Minimal progression',
        stages: [],
        skills: [],
      },
    );
    const parent = await db.get('editorial_progression_revisions', {
      tenant_id: tenantId,
      progression_key: progressionKey,
      revision,
    });
    if (!parent?.id)
      throw new Error('Minimal progression fixture was not saved');
    await probe({ tenantId, inputs: { progressionRevisionId: parent.id } });
  });
};

export const minimalRowFixtures = {
  '@happyvertical/smrt-education:EditorialProgressionMapping': withProgression,
};
