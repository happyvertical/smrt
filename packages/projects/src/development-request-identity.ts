import { createHash } from 'node:crypto';

interface ParticipantRequestKey {
  tenantId: string;
  projectId: string;
  requesterId: string;
  origin: string;
  requestKey: string;
}

type ParticipantSplitScope = Pick<
  ParticipantRequestKey,
  'tenantId' | 'projectId' | 'requesterId'
>;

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
  parent: ParticipantSplitScope,
  candidate: { id: string | null | undefined; origin: string },
  type: string,
  description: string,
  occurrence: number,
): boolean {
  return (
    candidate.id ===
    participantSplitOccurrenceId(
      parent,
      candidate.origin,
      type,
      description,
      occurrence,
    )
  );
}

/** Detect existing matching children whose occurrence key cannot be verified. */
export function hasUnverifiedParticipantSplitOccurrences(
  parent: ParticipantSplitScope,
  candidates: Array<{ id: string; origin: string }>,
  split: { type: string; description: string; occurrence: number },
): boolean {
  // Bulk triage numbers identical parts from zero. Also recognize direct calls
  // that use adjacent sparse ordinals without scanning up to a caller's value.
  const occurrences = new Set(candidates.map((_, index) => index));
  if (split.occurrence > 0) occurrences.add(split.occurrence - 1);
  if (split.occurrence < Number.MAX_SAFE_INTEGER)
    occurrences.add(split.occurrence + 1);
  const verifiedByOrigin = new Map<string, Set<string>>();
  return candidates.some(({ id, origin }) => {
    let verifiedIds = verifiedByOrigin.get(origin);
    if (!verifiedIds) {
      verifiedIds = new Set(
        [...occurrences].map((occurrence) =>
          participantSplitOccurrenceId(
            parent,
            origin,
            split.type,
            split.description,
            occurrence,
          ),
        ),
      );
      verifiedByOrigin.set(origin, verifiedIds);
    }
    return !verifiedIds.has(id);
  });
}

function participantSplitOccurrenceId(
  parent: ParticipantSplitScope,
  origin: string,
  type: string,
  description: string,
  occurrence: number,
): string {
  // Old splits incorporated the persisted origin's exact UUID spelling.
  const parentId = origin.slice('split:'.length);
  return participantRequestIds({
    ...parent,
    origin,
    requestKey: participantSplitRequestKey(
      parentId,
      type,
      description,
      occurrence,
    ),
  }).id;
}

function stableId(value: string): string {
  const hash = createHash('sha256').update(value).digest('hex');
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-5${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}
