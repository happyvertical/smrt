import { isDurableAttentionSourceId } from './durable-wire-values.js';
import { isLocalHref } from './local-href.js';

export type { ExternalProjectRef } from '@happyvertical/smrt-types';

export {
  DEFAULT_DURABLE_ATTENTION_ACTION_PREFIX,
  DURABLE_ATTENTION_MAX_FEED_BYTES,
  DURABLE_ATTENTION_MAX_ITEMS,
  DURABLE_ATTENTION_RESOURCE_PATH,
  DURABLE_ATTENTION_SCOPE,
  type DurableAttentionActionConfig,
  type DurableAttentionActionCoordinates,
  type DurableAttentionAuthority,
  type DurableAttentionFeed,
  type DurableAttentionItem,
  type DurableAttentionUrgency,
  durableAttentionActionHref,
  parseDurableAttentionActionHref,
  parseDurableAttentionFeed,
} from './durable.js';
export {
  isDurableAttentionId,
  isDurableAttentionSourceId,
} from './durable-wire-values.js';
export {
  externalProjectRefSchema,
  parseExternalProjectRef,
} from './external-project-ref.js';

export interface AttentionRecipient {
  readonly type: 'human' | 'agent';
  readonly id: string;
}

/** Construct from the authenticated server context. */
export interface AttentionScope {
  readonly tenantId: string;
  readonly recipient: AttentionRecipient;
}

export type AttentionStatus = 'pending' | 'resolved';

export interface AttentionSourceItem<T = unknown> {
  id: string;
  tenantId: string;
  recipient: AttentionRecipient;
  title: string;
  status: AttentionStatus;
  href?: string;
  /** Kind of the thing this item is about, a lowercase token such as `work-item`. */
  kind?: string;
  /** Owning project, when the subject belongs to one. Any non-blank string. */
  projectId?: string;
  /** Id of the subject within its kind. Requires `kind`; may contain `:`. */
  subjectId?: string;
  data: T;
}

export interface AttentionSource<T = unknown> {
  id: string;
  /** Return only records the requesting actor is authorized to see. */
  list(scope: AttentionScope): Promise<readonly AttentionSourceItem<T>[]>;
}

/** Per-recipient state that overlays an item; sources never report it. */
export type AttentionRecipientState = 'skipped';

export interface AttentionItem<T = unknown> extends AttentionSourceItem<T> {
  sourceId: string;
  /** Opaque identity of the item within its tenant, recipient and source. */
  key: string;
  /** Set by `applyAttentionRecipientStates`. */
  recipientState?: AttentionRecipientState;
}

/** One stored state for the current recipient, as read from the host's store. */
export interface AttentionRecipientStateEntry {
  sourceId: string;
  /** The item's `id` within its source. */
  itemId: string;
  state: AttentionRecipientState;
}

/**
 * Annotate items with the recipient's stored states. Pure and DB-free: the
 * host loads `states` for the same tenant and recipient as `items`. Entries
 * match on source and item id; unmatched entries and unknown states are
 * ignored, and the input items are not mutated.
 */
export function applyAttentionRecipientStates<T>(
  items: readonly AttentionItem<T>[],
  states: readonly AttentionRecipientStateEntry[],
): AttentionItem<T>[] {
  const skipped = new Set<string>();
  for (const entry of states) {
    if (entry?.state === 'skipped') {
      skipped.add(JSON.stringify([entry.sourceId, entry.itemId]));
    }
  }
  return items.map((item) =>
    skipped.has(JSON.stringify([item.sourceId, item.id]))
      ? { ...item, recipientState: 'skipped' }
      : item,
  );
}

function isNonBlank(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isRecipient(value: unknown): value is AttentionRecipient {
  return (
    typeof value === 'object' &&
    value !== null &&
    'type' in value &&
    (value.type === 'human' || value.type === 'agent') &&
    'id' in value &&
    isNonBlank(value.id)
  );
}

function normalizeItem<T>(
  item: AttentionSourceItem<T>,
  scope: AttentionScope,
  sourceId: string,
): AttentionItem<T> {
  if (typeof item !== 'object' || item === null || Array.isArray(item)) {
    throw new Error('Invalid attention source item');
  }

  const {
    id,
    tenantId,
    recipient,
    title,
    status,
    href,
    kind,
    projectId,
    subjectId,
    data,
  } = item;
  if (
    !isNonBlank(id) ||
    !isRecipient(recipient) ||
    !isNonBlank(title) ||
    (status !== 'pending' && status !== 'resolved') ||
    (href !== undefined && !isLocalHref(href)) ||
    (kind !== undefined && !isDurableAttentionSourceId(kind)) ||
    (projectId !== undefined && !isNonBlank(projectId)) ||
    (subjectId !== undefined &&
      (kind === undefined || !isNonBlank(subjectId))) ||
    !Object.hasOwn(item, 'data')
  ) {
    throw new Error('Invalid attention source item');
  }

  if (
    tenantId !== scope.tenantId ||
    recipient.type !== scope.recipient.type ||
    recipient.id !== scope.recipient.id
  ) {
    throw new Error('Attention source item does not match the requested scope');
  }

  return {
    id,
    tenantId,
    recipient: scope.recipient,
    title,
    status,
    ...(href !== undefined && { href }),
    ...(kind !== undefined && { kind }),
    ...(projectId !== undefined && { projectId }),
    ...(subjectId !== undefined && { subjectId }),
    data,
    sourceId,
    key: JSON.stringify([
      tenantId,
      scope.recipient.type,
      scope.recipient.id,
      sourceId,
      id,
    ]),
  };
}

/**
 * Project authorized source items in source and record order. Any malformed
 * registration, response, duplicate identity or source failure rejects the
 * entire result. Run from the host's authenticated server boundary.
 */
export async function listAttentionItems<T>(
  scope: AttentionScope,
  sources: readonly AttentionSource<T>[],
): Promise<AttentionItem<T>[]> {
  if (!scope || !isNonBlank(scope.tenantId) || !isRecipient(scope.recipient)) {
    throw new Error('Invalid attention scope');
  }

  const trustedScope = Object.freeze({
    tenantId: scope.tenantId,
    recipient: Object.freeze({
      type: scope.recipient.type,
      id: scope.recipient.id,
    }),
  });
  const sourceIds = new Set<string>();
  const registrations = sources.map((source) => {
    const id = source?.id;
    if (!isNonBlank(id) || typeof source.list !== 'function') {
      throw new Error('Invalid attention source');
    }
    if (sourceIds.has(id)) {
      throw new Error('Duplicate attention source ID');
    }
    sourceIds.add(id);
    return { id, list: source.list.bind(source) };
  });

  const keys = new Set<string>();
  const items: AttentionItem<T>[] = [];
  for (const { id, list } of registrations) {
    let rows: readonly AttentionSourceItem<T>[];
    try {
      rows = await list(trustedScope);
    } catch (cause) {
      throw new Error('An attention source failed', { cause });
    }
    if (!Array.isArray(rows)) {
      throw new Error('Invalid attention source response');
    }

    for (const row of rows) {
      const item = normalizeItem<T>(row, trustedScope, id);
      if (keys.has(item.key)) {
        throw new Error('Duplicate attention source item ID');
      }
      keys.add(item.key);
      items.push(item);
    }
  }
  return items;
}
