import { createHash } from 'node:crypto';

interface ParticipantRequestKey {
  tenantId: string;
  projectId: string;
  requesterId: string;
  origin: string;
  requestKey: string;
}

export function participantRequestIds(input: ParticipantRequestKey) {
  const identity = JSON.stringify([
    input.tenantId,
    input.projectId,
    input.requesterId,
    input.origin,
    input.requestKey,
  ]);
  return {
    id: stableId(`participant-request:${identity}`),
    historyId: stableId(`participant-request-history:${identity}`),
  };
}

export function participantSplitRequestKey(
  parentId: string,
  type: string,
  description: string,
  occurrence: number,
): string {
  return stableId(
    JSON.stringify(['split', parentId, type, description, occurrence]),
  );
}

export function isParticipantSplitOccurrence(
  parent: Pick<ParticipantRequestKey, 'tenantId' | 'projectId' | 'requesterId'>,
  candidate: { id: string | null | undefined; origin: string },
  type: string,
  description: string,
  occurrence: number,
): boolean {
  // Old splits incorporated the persisted origin's exact UUID spelling.
  const parentId = candidate.origin.slice('split:'.length);
  const { id } = participantRequestIds({
    ...parent,
    origin: candidate.origin,
    requestKey: participantSplitRequestKey(
      parentId,
      type,
      description,
      occurrence,
    ),
  });
  return candidate.id === id;
}

function stableId(value: string): string {
  const hash = createHash('sha256').update(value).digest('hex');
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-5${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}
