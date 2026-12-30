import type {
  SmrtClassOptions,
  SmrtSaveOptions,
} from '@happyvertical/smrt-core';
import {
  assertProtectedNotificationDelete,
  assertProtectedNotificationRetry,
  assertProtectedNotificationSave,
  assertProtectedSenderHandoff,
  beginProtectedNotificationSend,
  ProtectedNotificationHandoffError,
  rememberNotificationOrigin,
} from '../protected-notification-handoff.js';
/**
 * Message model - Base class for all message types (STI)
 *
 * Common fields shared across email, tweets, slack messages, etc.
 */

// Register the package manifest before this module's @smrt() decorator
// runs, whichever chunk the library build places it in (#3098).
import '../__smrt-register__.js';
import {
  crossPackageRef,
  field,
  foreignKey,
  ObjectRegistry,
  SmrtObject,
  smrt,
  toSnakeCase,
  usesEmbeddedRevisionFallback,
  withEmbeddedWriteQueue,
} from '@happyvertical/smrt-core';
import { TenantScoped, tenantId } from '@happyvertical/smrt-tenancy/decorators';
import type { DatabaseInterface } from '@happyvertical/sql';
import {
  assertHydratedMailAccess,
  assertMailScopeOn,
  decideMailAccess,
  inMailSystemAccess,
  isMailWriteGated,
  isReceivedMail,
  learnMailAccessOptions,
  MailAccessError,
  type MailPrincipal,
  type MailScope,
  mailFlag,
  resolveMailPrincipal,
} from '../access.js';
import { ensureMailChangeFeedCheckRegistered } from '../change-feed-visibility.js';
import { recordMailDeletion } from '../mail-deletions.js';
import {
  approvedDraftChanged,
  auditMailAction,
  holdAgentSend,
  stampHandledBy,
} from '../send-approval.js';
import type {
  MessageOptions,
  MessageSendResult,
  SendMessageOptions,
  SendStatus,
} from '../types';

/** `metadata` key recording that the last failed send may have been accepted. */
export const SEND_OUTCOME_UNKNOWN_METADATA_KEY = 'sendOutcomeUnknown';

/**
 * The stored metadata JSON with the outcome-unknown marker set or cleared, or
 * undefined when it needs no change (or is not a JSON object to edit).
 */
function withSendOutcomeMarker(
  stored: unknown,
  outcomeUnknown: boolean,
): string | undefined {
  let bag: Record<string, unknown> = {};
  if (typeof stored === 'string' && stored.trim()) {
    try {
      const parsed: unknown = JSON.parse(stored);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return undefined;
      }
      bag = parsed as Record<string, unknown>;
    } catch {
      return undefined;
    }
  }
  if (Boolean(bag[SEND_OUTCOME_UNKNOWN_METADATA_KEY]) === outcomeUnknown) {
    return undefined;
  }
  if (outcomeUnknown) bag[SEND_OUTCOME_UNKNOWN_METADATA_KEY] = true;
  else delete bag[SEND_OUTCOME_UNKNOWN_METADATA_KEY];
  return JSON.stringify(bag);
}

// Only the canonical send/retry implementation can authorize its exact local
// lifecycle save. An active provider scope never grants arbitrary public saves.
const lifecycleSaves = new WeakMap<Message, string>();
function lifecycleSignature(message: Message): string {
  return JSON.stringify([
    message.sendStatus,
    message.retryCount,
    message.maxRetries,
    message.sendError,
    message.sentAt,
    message.scheduledSendAt,
    message.metadata,
  ]);
}
async function saveSendLifecycle(message: Message): Promise<void> {
  lifecycleSaves.set(message, lifecycleSignature(message));
  try {
    await message.save();
  } finally {
    lifecycleSaves.delete(message);
  }
}

// Internal saves that already hold the `send` decision and may move a message
// back to draft (a held send); they skip the draft-scope check.
const heldSaves = new WeakSet<Message>();
async function saveHeld(message: Message): Promise<void> {
  heldSaves.add(message);
  try {
    await message.save();
  } finally {
    heldSaves.delete(message);
  }
}

// Rows a service creates in the outgoing queue (the persona route). Only the
// module-private helper below marks one, and only a fresh row is covered; it
// then needs the `send` scope instead of `draft`, as the send that follows does.
const queuedCreates = new WeakSet<Message>();
/** Internal: not exported from the package index. */
export async function saveQueuedForSend(message: Message): Promise<void> {
  queuedCreates.add(message);
  try {
    await message.save();
  } finally {
    queuedCreates.delete(message);
  }
}

/**
 * The only fields a send-path save of a draft may change: the send lifecycle,
 * the handled-by stamp and the revision. Everything else, including fields the
 * package does not know (tenant, slug, context, subclass fields), must equal
 * the stored row.
 */
const SEND_PATH_MAY_CHANGE = new Set([
  'sendStatus',
  'sentAt',
  'sendError',
  'retryCount',
  'handledById',
  'handledByKind',
  'handledAt',
  'updatedAt',
  // A row created in this process holds its in-memory timestamp, which the
  // stored one can differ from; the send path never reads it back.
  'createdAt',
  'created_at',
]);

/** Read and flagged state: not content a send transmits. */
const TRIAGE_MAY_CHANGE = new Set([
  'isRead',
  'isFlagged',
  'updatedAt',
  'createdAt',
  'created_at',
]);

interface DraftRequirements {
  /** `scope:accountId` pairs the write needs. */
  keys: Set<string>;
  /** A stored `sent` row moved out of `sent`: sent mail is a record. */
  refused: boolean;
  /** The send path's own save: a fresh row, or a stored row otherwise unchanged. */
  lifecycle: boolean;
}

const emptyRequirements = (): DraftRequirements => ({
  keys: new Set(),
  refused: false,
  lifecycle: false,
});

const DATE_LIKE =
  /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/;

/** One comparable form of a field value, whether instance or stored row. */
function canonValue(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? '' : value.toISOString();
  }
  if (typeof value === 'object') return JSON.stringify(value);
  if (typeof value === 'string') {
    if (DATE_LIKE.test(value)) {
      const time = Date.parse(value);
      if (!Number.isNaN(time)) return new Date(time).toISOString();
    }
    if (value.startsWith('[') || value.startsWith('{')) {
      try {
        return JSON.stringify(JSON.parse(value));
      } catch {
        return value;
      }
    }
  }
  return String(value);
}

const DRAFT_CARRIED_FIELDS = new Set(['tenantId', 'metadata', 'correlationId']);

/**
 * Stored fields declared by Message and Email. A derived reply/forward draft
 * starts without any of them; the registry adds subclass fields at runtime.
 */
const DRAFT_RESET_FIELDS = [
  'accountId',
  'personaId',
  'endpointId',
  'correlationId',
  'threadId',
  'subject',
  'body',
  'fromAddress',
  'fromName',
  'toAddresses',
  'date',
  'isRead',
  'isFlagged',
  'hasAttachments',
  'size',
  'metadata',
  'sendStatus',
  'sentAt',
  'sendError',
  'retryCount',
  'maxRetries',
  'scheduledSendAt',
  'inReplyToMessageId',
  'handledById',
  'handledByKind',
  'handledAt',
  'createdAt',
  'updatedAt',
  'messageId',
  'inReplyTo',
  'providerMessageId',
  'ccAddresses',
  'bccAddresses',
  'replyToAddress',
  'replyToName',
  'textBody',
  'htmlBody',
  'folderId',
  'folderPath',
  'labels',
  'flags',
  'isAnswered',
  'isDraft',
  'rawMessage',
  'headers',
];

ensureMailChangeFeedCheckRegistered();

@TenantScoped({ mode: 'optional' })
@smrt({
  tableStrategy: 'sti',
  changeFeedCheck: 'smrt-messages:account-access',
  api: { include: ['list', 'get'] },
  mcp: { include: ['list', 'get'] },
  cli: { skipApiCheck: true },
})
export class Message extends SmrtObject {
  @tenantId({ nullable: true })
  tenantId: string | null = null;

  @foreignKey('Account')
  @field({
    description: 'The connected account used to receive or send this message.',
    descriptionKey: 'messages.fields.Message.accountId.description',
  })
  accountId = '';
  @crossPackageRef('@happyvertical/smrt-personas:AgentPersona', {
    nullable: true,
  })
  @field({
    description:
      'The assistant identity associated with this message, when one was used.',
    descriptionKey: 'messages.fields.Message.personaId.description',
  })
  personaId: string | null = null;
  @foreignKey('MessagingEndpoint')
  @field({
    description: 'The saved destination used to deliver this message.',
    descriptionKey: 'messages.fields.Message.endpointId.description',
  })
  endpointId: string | null = null;
  @field({
    description:
      'A tracking reference that connects this message to related activity.',
    descriptionKey: 'messages.fields.Message.correlationId.description',
  })
  correlationId = '';
  @field({
    description: 'The conversation this message belongs to.',
    descriptionKey: 'messages.fields.Message.threadId.description',
  })
  threadId = '';
  @field({
    description: 'The subject shown in the message list.',
    descriptionKey: 'messages.fields.Message.subject.description',
  })
  subject = '';
  @field({
    description: 'The message content in plain text.',
    descriptionKey: 'messages.fields.Message.body.description',
  })
  body = ''; // Normalized plain text
  @field({
    description: 'The address the message was sent from.',
    descriptionKey: 'messages.fields.Message.fromAddress.description',
  })
  fromAddress = '';
  @field({
    description: 'The sender name shown beside their address.',
    descriptionKey: 'messages.fields.Message.fromName.description',
  })
  fromName = '';
  @field({
    description: 'The people or addresses receiving this message.',
    descriptionKey: 'messages.fields.Message.toAddresses.description',
  })
  toAddresses = ''; // JSON array of {address, name}
  @field({
    description: 'When the message was sent or received.',
    descriptionKey: 'messages.fields.Message.date.description',
  })
  date: Date | null = null;
  @field({
    description: 'Whether this message has been marked as read.',
    descriptionKey: 'messages.fields.Message.isRead.description',
  })
  isRead = false;
  @field({
    description: 'Whether this message is flagged for follow-up.',
    descriptionKey: 'messages.fields.Message.isFlagged.description',
  })
  isFlagged = false;
  @field({
    description: 'Whether files are attached to this message.',
    descriptionKey: 'messages.fields.Message.hasAttachments.description',
  })
  hasAttachments = false;
  @field({
    description: 'The size of the message in bytes.',
    descriptionKey: 'messages.fields.Message.size.description',
  })
  size = 0;
  @field({
    description: 'Additional details supplied by the messaging connection.',
    descriptionKey: 'messages.fields.Message.metadata.description',
  })
  metadata = ''; // JSON extension bag

  // Send lifecycle fields
  @field({
    description:
      'The latest sending state: draft, sending, sent, or failed. Received mail may also show draft here.',
    descriptionKey: 'messages.fields.Message.sendStatus.description',
  })
  sendStatus: SendStatus = 'draft';
  @field({
    description: 'When the message was successfully sent.',
    descriptionKey: 'messages.fields.Message.sentAt.description',
  })
  sentAt: Date | null = null;
  @field({
    description: 'The reason the latest send attempt failed.',
    descriptionKey: 'messages.fields.Message.sendError.description',
  })
  sendError = '';
  @field({
    description: 'How many times delivery has been retried.',
    descriptionKey: 'messages.fields.Message.retryCount.description',
  })
  retryCount = 0;
  @field({
    description: 'The maximum number of delivery retries allowed.',
    descriptionKey: 'messages.fields.Message.maxRetries.description',
  })
  maxRetries = 3;
  @field({
    description: 'When this message is scheduled to be sent.',
    descriptionKey: 'messages.fields.Message.scheduledSendAt.description',
  })
  scheduledSendAt: Date | null = null;
  @foreignKey('Message')
  @field({
    description: 'The earlier message this one replies to.',
    descriptionKey: 'messages.fields.Message.inReplyToMessageId.description',
  })
  inReplyToMessageId = '';

  // Who handled this message last (a person or an agent), recorded from the
  // host-supplied acting principal by triage, drafting and sending.
  @field({
    readonly: true,
    description: 'The person or assistant who last acted on this message.',
    descriptionKey: 'messages.fields.Message.handledById.description',
  })
  handledById: string | null = null;
  @field({
    readonly: true,
    description: 'Whether a person or an assistant last acted on this message.',
    descriptionKey: 'messages.fields.Message.handledByKind.description',
  })
  handledByKind: string | null = null;
  @field({
    readonly: true,
    description: 'When someone last acted on this message.',
    descriptionKey: 'messages.fields.Message.handledAt.description',
  })
  handledAt: Date | null = null;

  // Timestamps
  @field({ description: 'When this message was recorded.' })
  createdAt = new Date();
  @field({ description: 'When this message was last changed.' })
  updatedAt = new Date();

  constructor(options: MessageOptions = {}) {
    super(options);

    if (options.tenantId !== undefined) this.tenantId = options.tenantId;
    if (options.accountId !== undefined) this.accountId = options.accountId;
    if (options.personaId !== undefined) this.personaId = options.personaId;
    if (options.endpointId !== undefined) this.endpointId = options.endpointId;
    if (options.correlationId !== undefined)
      this.correlationId = options.correlationId;
    if (options.threadId !== undefined) this.threadId = options.threadId;
    if (options.subject !== undefined) this.subject = options.subject;
    if (options.body !== undefined) this.body = options.body;
    if (options.fromAddress !== undefined)
      this.fromAddress = options.fromAddress;
    if (options.fromName !== undefined) this.fromName = options.fromName;
    if (options.toAddresses !== undefined)
      this.toAddresses = options.toAddresses;
    if (options.date !== undefined) this.date = options.date || null;
    if (options.isRead !== undefined) this.isRead = options.isRead;
    if (options.isFlagged !== undefined) this.isFlagged = options.isFlagged;
    if (options.hasAttachments !== undefined)
      this.hasAttachments = options.hasAttachments;
    if (options.size !== undefined) this.size = options.size;
    if (options.metadata !== undefined) this.metadata = options.metadata;
    if (options.sendStatus !== undefined) this.sendStatus = options.sendStatus;
    if (options.sentAt !== undefined) this.sentAt = options.sentAt || null;
    if (options.sendError !== undefined) this.sendError = options.sendError;
    if (options.retryCount !== undefined) this.retryCount = options.retryCount;
    if (options.maxRetries !== undefined) this.maxRetries = options.maxRetries;
    if (options.scheduledSendAt !== undefined)
      this.scheduledSendAt = options.scheduledSendAt || null;
    if (options.inReplyToMessageId !== undefined)
      this.inReplyToMessageId = options.inReplyToMessageId;
    if (options.handledById !== undefined)
      this.handledById = options.handledById;
    if (options.handledByKind !== undefined)
      this.handledByKind = options.handledByKind;
    if (options.handledAt !== undefined)
      this.handledAt = options.handledAt || null;
    if (options.createdAt) this.createdAt = options.createdAt;
    if (options.updatedAt) this.updatedAt = options.updatedAt;
    rememberNotificationOrigin(this);
  }

  /** Ordinary saves preserve protected outbox provenance and approved content. */
  override async save(options?: SmrtSaveOptions): Promise<this> {
    const signature = lifecycleSaves.get(this);
    lifecycleSaves.delete(this);
    const authorized =
      signature !== undefined && signature === lifecycleSignature(this);
    const lifecycle = authorized || heldSaves.has(this);
    const required = await this.enforceDraftScope(lifecycle, true);
    return this.withTransaction(async () => {
      // The decision above used the stored row as it was then; inside the
      // write, the row this save replaces must still need nothing more.
      await this.assertDraftScopeStillHolds(lifecycle, true, required);
      await assertProtectedNotificationSave(this, options, authorized);
      if (signature !== undefined && signature !== lifecycleSignature(this))
        throw new Error('Message lifecycle changed during its guarded save.');
      const result = await super.save(options);
      // Core may adopt a natural-key row that appeared during save. Verify
      // its resulting durable identity before this transaction can commit.
      await assertProtectedNotificationSave(this, options, authorized);
      if (signature !== undefined && signature !== lifecycleSignature(this))
        throw new Error('Message lifecycle changed during its guarded save.');
      rememberNotificationOrigin(this);
      return result;
    });
  }

  /** Protected outbound evidence is retained; ordinary message deletion remains unchanged. */
  override async delete(
    options: { expectedUpdatedAt?: Date | string } = {},
  ): Promise<void> {
    const required = await this.enforceDraftScope(false, false);
    return this.withTransaction(async () => {
      await this.assertDraftScopeStillHolds(false, false, required);
      await assertProtectedNotificationDelete(this);
      return super.delete(options);
    });
  }

  /** @internal */
  protected override async beforeRowDelete(
    db: DatabaseInterface,
  ): Promise<void> {
    await super.beforeRowDelete(db);
    await recordMailDeletion(this, 'message', db);
  }

  /**
   * Creating, changing or deleting mail that a later send would transmit
   * needs the `draft` scope on an owned account, whichever route the write
   * takes ({@link isMailWriteGated}): every row that is not `sent`, received
   * mail included when it is saved, so content cannot be written without the
   * scope and then flipped into a draft. A row counts by its stored state and
   * by the state it is moved into, so it cannot be edited by first relabelling
   * it, and both accounts count when it moves. A fresh row needs the scope
   * too. Received mail (provider-tagged, unflagged, plain `draft`) is never
   * sent ({@link Message.send} refuses it), may be deleted, and a stored
   * `sent` row cannot leave `sent`. The stored row decides, whatever class
   * this instance is. Trusted system work, unowned accounts and sent mail are
   * unaffected.
   *
   * A save that changes only the triage fields (read and flagged state) of a
   * stored row needs nothing here: they are not content a send transmits.
   *
   * `lifecycle` is the send path's own save (status changes, a held send moved
   * back to draft): it needs the `send` scope instead, and passes only while
   * every field outside {@link SEND_PATH_MAY_CHANGE} still equals the stored
   * row, so it cannot carry an edit. A row the send path itself creates (an
   * unsaved message being sent), or a service-queued row saved through
   * {@link saveQueuedForSend}, needs `send` too.
   *
   * Returns the requirements it enforced (empty for system work).
   */
  private async enforceDraftScope(
    lifecycle: boolean,
    save: boolean,
  ): Promise<DraftRequirements> {
    if (inMailSystemAccess()) return emptyRequirements();
    const rootOptions = { ...this.options } as SmrtClassOptions;
    learnMailAccessOptions(rootOptions);
    const required = await this.draftScopeRequirements(lifecycle, save);
    if (required.refused) throw new MailAccessError('draft', 'denied');
    for (const key of required.keys) {
      const at = key.indexOf(':');
      await assertMailScopeOn(
        [key.slice(at + 1)],
        key.slice(0, at) as MailScope,
        rootOptions,
        // A queued row whose account was deleted is marked failed by the send
        // path; there is no owner left to protect and nothing it can send.
        {
          allowMissing:
            required.lifecycle &&
            this.sendStatus === 'failed' &&
            key.startsWith('send:'),
        },
      );
    }
    return required;
  }

  /**
   * The same decision re-read inside the write transaction. The policy lookups
   * (grants, account owner) use the configured database handle, which a
   * single-connection engine cannot serve while a transaction is open, so they
   * stay outside; what the write re-checks is the stored row. A row that now
   * needs more than was enforced is refused, and the caller retries.
   */
  private async assertDraftScopeStillHolds(
    lifecycle: boolean,
    save: boolean,
    enforced: DraftRequirements,
  ): Promise<void> {
    if (inMailSystemAccess()) return;
    const now = await this.draftScopeRequirements(lifecycle, save);
    if (now.refused) throw new MailAccessError('draft', 'denied');
    for (const key of now.keys) {
      if (!enforced.keys.has(key)) {
        throw new MailAccessError(
          key.slice(0, key.indexOf(':')) as MailScope,
          'denied',
        );
      }
    }
  }

  /** The `scope:accountId` pairs this write needs, read through `this.db`. */
  private async draftScopeRequirements(
    lifecycle: boolean,
    save: boolean,
  ): Promise<DraftRequirements> {
    const result = emptyRequirements();
    const row = this as unknown as Record<string, unknown>;
    const write = save ? 'save' : 'delete';
    const priorAccountIds: string[] = [];
    // Accounts of stored `sent` rows this write changes, moves or deletes.
    const sentAccountIds: string[] = [];
    let storedSent = false;
    let stored: Record<string, unknown> | null = null;
    let unchanged = false;
    let triageOnly = false;
    if (this.id) {
      stored = await this.getCanonicalPersistedRow({ id: this.id });
      if (stored) {
        if (isMailWriteGated(stored, write)) {
          priorAccountIds.push(String(stored.account_id ?? ''));
        }
        storedSent = stored.send_status === 'sent';
        if (storedSent) sentAccountIds.push(String(stored.account_id ?? ''));
        if (
          save &&
          stored.send_status === 'sent' &&
          row.sendStatus !== 'sent'
        ) {
          result.refused = true;
        }
        unchanged = this.matchesStoredBeyond(
          stored,
          SEND_PATH_MAY_CHANGE,
          true,
        );
        triageOnly =
          save && this.matchesStoredBeyond(stored, TRIAGE_MAY_CHANGE, false);
      }
    }
    // A new object is written over the stored row that carries its natural
    // key (the slug it has, or the one the save derives from its id), whatever
    // its own id: that row, not the id, is what the save changes.
    let takesOver = false;
    if (!this.isPersisted) {
      const columns = ObjectRegistry.getConflictColumns(
        this.getResolvedQualifiedName(),
      );
      if (columns.includes('slug')) {
        const slug =
          typeof row.slug === 'string' && row.slug
            ? row.slug
            : await this.getSlug();
        if (typeof slug === 'string' && slug) {
          // Match on the slug alone: the tenant is filled in during the save,
          // after this check, so any narrower filter could miss the row the
          // save takes over. It can only over-match, which means an extra
          // check.
          for (const keyed of await this.getCanonicalPersistedRows({ slug })) {
            if (keyed.id === this.id) continue;
            takesOver = true;
            unchanged = false;
            triageOnly = false;
            if (keyed.send_status === 'sent' && row.sendStatus !== 'sent') {
              result.refused = true;
            }
            if (isMailWriteGated(keyed, write)) {
              priorAccountIds.push(String(keyed.account_id ?? ''));
            }
            if (keyed.send_status === 'sent') {
              sentAccountIds.push(String(keyed.account_id ?? ''));
            }
          }
        }
      }
    }
    if (result.refused) return result;
    if (triageOnly) {
      // Read and flag marks are not content, but they are triage: the stored
      // row's account decides, under the triage scope instead of draft.
      for (const id of priorAccountIds) if (id) result.keys.add(`triage:${id}`);
      if (storedSent) {
        for (const id of sentAccountIds)
          if (id) result.keys.add(`triage:${id}`);
      }
      return result;
    }
    // Sent mail is a record that replies and forwards quote. Outside the
    // triage fields, changing, moving or deleting a stored `sent` row needs
    // `send` on the account it is on and on the one it moves to.
    for (const id of sentAccountIds) if (id) result.keys.add(`send:${id}`);
    if (storedSent && save && this.accountId) {
      result.keys.add(`send:${this.accountId}`);
    }
    const fresh = !stored && !takesOver;
    const outgoingNow = isMailWriteGated(row, write);
    // A sent record comes into being through the send path or trusted sync.
    // Replies and forwards quote it, so writing a row into `sent` needs the
    // `send` scope on its account, whatever it was before.
    if (
      save &&
      row.sendStatus === 'sent' &&
      (fresh ||
        takesOver ||
        stored?.send_status !== 'sent' ||
        String(stored.account_id ?? '') !== this.accountId) &&
      this.accountId
    ) {
      result.keys.add(`send:${this.accountId}`);
    }
    if (!outgoingNow && !priorAccountIds.length) return result;
    const sanctioned =
      (lifecycle && ((stored && unchanged) || fresh)) ||
      (fresh && queuedCreates.has(this));
    const scope: MailScope = sanctioned ? 'send' : 'draft';
    result.lifecycle = Boolean(lifecycle && ((stored && unchanged) || fresh));
    for (const id of [outgoingNow ? this.accountId : '', ...priorAccountIds]) {
      if (id) result.keys.add(`${scope}:${id}`);
    }
    return result;
  }

  /**
   * Whether every field outside `allowed` equals `stored`. `held` lets a held
   * send raise the draft flag.
   */
  private matchesStoredBeyond(
    stored: Record<string, unknown>,
    allowed: ReadonlySet<string>,
    held: boolean,
  ): boolean {
    const row = this as unknown as Record<string, unknown>;
    const qualified = this.getResolvedQualifiedName();
    const names = new Set([
      ...this.draftFieldNames(),
      'tenantId',
      'slug',
      'context',
    ]);
    let registered: ReadonlyMap<
      string,
      {
        type?: string;
        transient?: boolean;
        _meta?: { transient?: boolean };
      }
    >;
    try {
      registered = ObjectRegistry.getFields(qualified);
    } catch {
      registered = new Map();
    }
    // Fields kept in the `_meta_data` bag of an STI row.
    let storedMeta: Record<string, unknown> | null | undefined;
    const metaOf = (): Record<string, unknown> | null => {
      if (storedMeta !== undefined) return storedMeta;
      const raw = stored._meta_data;
      storedMeta = null;
      if (raw === undefined || raw === null || raw === '') {
        storedMeta = {};
      } else if (typeof raw === 'object') {
        storedMeta = raw as Record<string, unknown>;
      } else if (typeof raw === 'string') {
        try {
          const parsed: unknown = JSON.parse(raw);
          if (parsed && typeof parsed === 'object') {
            storedMeta = parsed as Record<string, unknown>;
          }
        } catch {
          // Unreadable: nothing can be compared, so the row counts as changed.
        }
      }
      return storedMeta;
    };
    // Write-through fields live on a linked record: any pending edit is a
    // change, and so is a draft the instance does not expose.
    const writeThrough: string[] = [];
    try {
      // Names come from the declaration itself, as core persists them; the
      // linked target is not resolved, so a lookup failure cannot refuse a
      // save that carries no pending edit.
      for (const link of Object.values(
        ObjectRegistry.getConfig(qualified).writeThrough ?? {},
      )) {
        writeThrough.push(
          ...link.fields,
          ...Object.keys(link.virtualFields ?? {}),
        );
      }
    } catch {
      return false;
    }
    if (writeThrough.length) {
      const pending = new Set(this.getPendingWriteThroughFields());
      for (const name of writeThrough) {
        if (allowed.has(name)) continue;
        if (pending.has(name)) return false;
      }
    }
    for (const name of names) {
      if (allowed.has(name)) continue;
      // A held send flags the message as a draft; it may raise the flag only.
      if (
        held &&
        name === 'isDraft' &&
        heldSaves.has(this) &&
        mailFlag(row[name])
      ) {
        continue;
      }
      // A class without the property cannot carry a value for it.
      if (!(name in this)) continue;
      if (writeThrough.includes(name)) continue;
      const definition = registered.get(name);
      const column = toSnakeCase(name);
      let storedValue: unknown;
      if (definition?.type === 'meta') {
        const bag = metaOf();
        if (!bag) return false;
        storedValue = bag[name];
      } else if (column in stored) {
        storedValue = stored[column];
      } else if (
        definition &&
        !definition.transient &&
        !definition._meta?.transient &&
        definition.type !== 'oneToMany' &&
        definition.type !== 'manyToMany'
      ) {
        // A registered field this comparison cannot read back counts as
        // changed: it cannot be shown to equal the stored row.
        return false;
      } else {
        continue;
      }
      const mine = row[name];
      const same =
        typeof mine === 'boolean'
          ? mine === mailFlag(storedValue)
          : canonValue(mine) === canonValue(storedValue);
      if (!same) return false;
    }
    return true;
  }

  private async finalizeSendLifecycle(
    result: MessageSendResult,
    actor: MailPrincipal | null = null,
  ): Promise<void> {
    if (!this.id) throw new Error('Cannot finalize an unsaved message send');

    const sendStatus: SendStatus = result.success ? 'sent' : 'failed';
    const sendError = result.success ? '' : (result.error ?? 'Send failed');
    const useEmbeddedFallback = usesEmbeddedRevisionFallback(this.db);
    for (let attempt = 0; attempt < 8; attempt += 1) {
      let nextRevision: Date | undefined;
      await withEmbeddedWriteQueue(this.db, useEmbeddedFallback, async () => {
        const current = await this.getCanonicalPersistedRow({ id: this.id });
        if (current?.send_status !== 'sending') return;
        const currentRevision = current.updated_at;
        const currentRevisionMs = new Date(String(currentRevision)).getTime();
        if (!Number.isFinite(currentRevisionMs)) return;
        nextRevision = new Date(Math.max(Date.now(), currentRevisionMs + 1));
        // Record durably whether a failure may still have been accepted, so a
        // later reconciliation can tell it from a definite rejection.
        const metadata = withSendOutcomeMarker(
          current.metadata,
          !result.success && result.outcomeUnknown === true,
        );
        if (actor) stampHandledBy(this, actor, nextRevision);
        const values = {
          send_status: sendStatus,
          sent_at: result.success ? result.sentAt : null,
          send_error: sendError,
          updated_at: nextRevision,
          ...(metadata === undefined ? {} : { metadata }),
          ...(actor
            ? {
                handled_by_id: this.handledById,
                handled_by_kind: this.handledByKind,
                handled_at: this.handledAt,
              }
            : {}),
        };
        if (useEmbeddedFallback) {
          await this.db.upsert(this.tableName, ['id'], {
            ...current,
            ...values,
          });
          return;
        }
        await this.db.update(
          this.tableName,
          {
            id: this.id,
            send_status: 'sending',
            updated_at:
              currentRevision instanceof Date
                ? currentRevision.toISOString()
                : currentRevision,
          },
          values,
        );
      });
      // DuckDB's generic update result reports one affected row even when the
      // predicate matched none. Verify the durable lifecycle value instead of
      // trusting adapter row-count metadata before declaring finalization.
      const verified = await this.getCanonicalPersistedRow({ id: this.id });
      if (verified?.send_status === sendStatus) {
        await this.completePersistedUpdate(verified);
        return;
      }
    }
    throw new Error('Cannot finalize: message revision kept changing');
  }

  /**
   * Get to addresses as parsed array
   */
  getToAddresses(): Array<{ address: string; name?: string }> {
    if (!this.toAddresses) return [];
    try {
      return JSON.parse(this.toAddresses);
    } catch {
      return [];
    }
  }

  /**
   * Set to addresses from array
   */
  setToAddresses(addresses: Array<{ address: string; name?: string }>): void {
    this.toAddresses = JSON.stringify(addresses);
  }

  /**
   * Get metadata as parsed object
   */
  getMetadata(): Record<string, unknown> {
    if (!this.metadata) return {};
    try {
      return JSON.parse(this.metadata);
    } catch {
      return {};
    }
  }

  /**
   * Set metadata from object
   */
  setMetadata(data: Record<string, unknown>): void {
    this.metadata = JSON.stringify(data);
  }

  /**
   * Mark message as read
   */
  async markRead(): Promise<void> {
    this.isRead = true;
    this.updatedAt = new Date();
    await this.save();
  }

  /**
   * Mark message as unread
   */
  async markUnread(): Promise<void> {
    this.isRead = false;
    this.updatedAt = new Date();
    await this.save();
  }

  /**
   * Toggle flagged status
   */
  async toggleFlagged(): Promise<void> {
    this.isFlagged = !this.isFlagged;
    this.updatedAt = new Date();
    await this.save();
  }

  /**
   * Check if message is unread
   */
  isUnread(): boolean {
    return !this.isRead;
  }

  /**
   * Get a short preview of the message body
   */
  getPreview(maxLength = 200): string {
    const text = this.body || '';
    if (text.length <= maxLength) return text;
    return `${text.slice(0, maxLength)}...`;
  }

  /**
   * Direct hydration (`new X({ id }).initialize()`, `loadRelated()`) bypasses
   * the collection read hooks, so the per-account mail policy is applied here
   * too: a row of an account closed to the principal never hydrates.
   */
  override async loadFromId() {
    await super.loadFromId();
    await assertHydratedMailAccess({
      accountId: this.accountId,
      options: this.options,
    });
  }

  override async loadFromSlug() {
    await super.loadFromSlug();
    await assertHydratedMailAccess({
      accountId: this.accountId,
      options: this.options,
    });
  }

  /**
   * Get the account for this message
   */
  async getAccount() {
    if (!this.accountId) return null;

    const { AccountCollection } = await import(
      '../collections/AccountCollection'
    );
    const collection = await AccountCollection.create(this.options);

    return await collection.get({ id: this.accountId });
  }

  async getEndpoint() {
    if (!this.endpointId) return null;
    const { MessagingEndpointCollection } = await import(
      '../collections/MessagingEndpointCollection.js'
    );
    const collection = await MessagingEndpointCollection.create(this.options);
    return collection.get({ id: this.endpointId });
  }

  /**
   * Get messages in the same thread
   */
  async getThreadMessages(): Promise<Message[]> {
    if (!this.threadId) return [this];

    const { MessageCollection } = await import(
      '../collections/MessageCollection'
    );
    const collection = await MessageCollection.create(this.options);

    return await collection.list({ where: { threadId: this.threadId } });
  }

  /**
   * Get attachments for this message
   */
  async getAttachments() {
    const { AttachmentCollection } = await import(
      '../collections/AttachmentCollection'
    );
    const collection = await AttachmentCollection.create(this.options);

    return await collection.list({ where: { messageId: this.id } });
  }

  // ─────────────────────────────────────────────────────────────────────────
  // Send Lifecycle
  // ─────────────────────────────────────────────────────────────────────────

  /**
   * Send this message via its account's sender
   */
  async send(options?: SendMessageOptions): Promise<MessageSendResult> {
    try {
      await beginProtectedNotificationSend(this, options);
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : String(error),
        sentAt: new Date(),
      };
    }
    // Received mail is a record of what arrived, never an outgoing message.
    // The stored row counts too: a base `Message` handle carries no
    // provider-id fields of its subclass.
    const storedRow = this.id
      ? await this.getCanonicalPersistedRow({ id: this.id })
      : null;
    if (
      isReceivedMail(this as unknown as Record<string, unknown>) ||
      (storedRow && isReceivedMail(storedRow))
    ) {
      return {
        success: false,
        error: 'Cannot send: this is received mail',
        sentAt: new Date(),
      };
    }
    // Entry guard: a message that is already in flight or delivered must not be
    // sent again. Catches same-instance double-clicks before any work happens.
    if (this.sendStatus === 'sending' || this.sendStatus === 'sent') {
      return {
        success: false,
        error: `Cannot send: message is already '${this.sendStatus}'`,
        sentAt: new Date(),
      };
    }

    // Resolve account
    const account = await this.getAccount();
    if (!account) {
      const result: MessageSendResult = {
        success: false,
        error: 'No account associated with this message',
        sentAt: new Date(),
      };
      this.sendStatus = 'failed';
      this.sendError = result.error ?? '';
      this.updatedAt = new Date();
      await saveSendLifecycle(this);
      return result;
    }

    if (!account.isActive) {
      const result: MessageSendResult = {
        success: false,
        error: 'Messaging account is inactive',
        sentAt: new Date(),
      };
      this.sendStatus = 'failed';
      this.sendError = result.error ?? '';
      this.updatedAt = new Date();
      await saveSendLifecycle(this);
      return result;
    }

    // Owned accounts need the `send` scope. A denial leaves the message as it
    // was: a refused principal must not mark someone else's draft failed.
    const access = await decideMailAccess(account, 'send');
    if (!access.allowed) {
      return {
        success: false,
        error: 'Mail access denied for scope send',
        sentAt: new Date(),
      };
    }

    // The acting principal (host-supplied). Trusted system work (sync, the
    // notification outbox) has none and is never held or stamped.
    const actor = inMailSystemAccess() ? null : await resolveMailPrincipal();

    // Send-as: from any mail account, everything but trusted system work
    // sends only from the account's own address. Sending as anyone else needs
    // a delegation grant, which does not exist yet, so it is refused.
    if (!inMailSystemAccess() && 'email' in account) {
      const from = (this.fromAddress || '').trim().toLowerCase();
      const own = String((account as { email?: unknown }).email ?? '')
        .trim()
        .toLowerCase();
      if (from && from !== own) {
        return {
          success: false,
          error: "Mail can only be sent from the account's own address.",
          sentAt: new Date(),
        };
      }
    }

    // Agents follow the account's send policy: by default the draft is held
    // for a person's approval and nothing leaves (smrt#5141).
    // Trusted system work is not held, except a persona (agent) message: a
    // system drain must never send an agent's message around its approval.
    const held =
      inMailSystemAccess() && !this.personaId
        ? null
        : await holdAgentSend(this, account, options, actor);
    if (held) {
      // A held message is a draft: out of any pending/scheduled outbox, and
      // decidable by a person. Content is untouched, so the binding holds.
      const toDraft =
        held.pendingApproval !== undefined && this.sendStatus !== 'draft';
      if (toDraft) this.sendStatus = 'draft';
      // A held message is a flagged draft, not a plain `draft` status (which
      // received mail carries), so it stays under the draft scope.
      const flagDraft =
        held.pendingApproval !== undefined &&
        'isDraft' in this &&
        !mailFlag((this as unknown as { isDraft?: unknown }).isDraft);
      if (flagDraft) (this as unknown as { isDraft: boolean }).isDraft = true;
      if (held.pendingApproval?.created) stampHandledBy(this, actor);
      if (toDraft || flagDraft || held.pendingApproval?.created) {
        await saveHeld(this);
      }
      // A refused send of a queued message fails definitely (nothing left),
      // so it does not linger as `pending` for a later drain.
      if (
        held.pendingApproval === undefined &&
        (this.sendStatus === 'pending' || this.sendStatus === 'scheduled') &&
        this.isPersisted
      ) {
        this.sendStatus = 'failed';
        this.sendError = held.error ?? 'Send refused';
        this.updatedAt = new Date();
        await saveSendLifecycle(this);
      }
      return held;
    }
    // Audited before anything is claimed: an audit failure sends nothing.
    if (actor) await auditMailAction('messages.send', this);

    // Get sender from account
    let sender: Awaited<ReturnType<typeof account.createSender>>;
    try {
      sender = await account.createSender();
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : String(error);
      this.sendStatus = 'failed';
      this.sendError = errorMessage;
      this.updatedAt = new Date();
      await saveSendLifecycle(this);
      return {
        success: false,
        error: errorMessage,
        sentAt: new Date(),
      };
    }

    // Claim the send. For a persisted row, do a compare-and-set so only one
    // concurrent sender wins: flip send_status to 'sending' atomically, gated on
    // the status we observed. If no row matched, another sender already claimed
    // it — abort without delivering (prevents duplicate sends). For an unsaved
    // draft there is no row yet, so the in-memory transition + save() (INSERT)
    // serves as the claim.
    const claimFromStatus = this.sendStatus;
    if (this.isPersisted && this.id) {
      const loadedRevision = this.updated_at;
      if (!loadedRevision) {
        return {
          success: false,
          error: 'Cannot send: persisted message has no loaded revision',
          sentAt: new Date(),
        };
      }
      const claimedRevision = new Date(
        Math.max(Date.now(), loadedRevision.getTime() + 1),
      );
      const useEmbeddedFallback = usesEmbeddedRevisionFallback(this.db);
      let claimed = false;
      await withEmbeddedWriteQueue(this.db, useEmbeddedFallback, async () => {
        if (useEmbeddedFallback) {
          const current = await this.getCanonicalPersistedRow({ id: this.id });
          const storedRevision = current?.updated_at;
          const currentRevision =
            storedRevision instanceof Date
              ? storedRevision.getTime()
              : typeof storedRevision === 'string'
                ? Date.parse(storedRevision)
                : Number.NaN;
          if (
            !current ||
            current.send_status !== claimFromStatus ||
            !Number.isFinite(currentRevision) ||
            currentRevision !== loadedRevision.getTime()
          )
            return;
          await this.db.upsert(this.tableName, ['id'], {
            ...current,
            send_status: 'sending',
            updated_at: claimedRevision,
          });
          claimed = true;
          return;
        }
        const claim = await this.db.update(
          this.tableName,
          {
            id: this.id,
            send_status: claimFromStatus,
            updated_at: loadedRevision.toISOString(),
          },
          { send_status: 'sending', updated_at: claimedRevision },
        );
        claimed = claim?.affected === 1;
      });
      if (!claimed) {
        return {
          success: false,
          error: 'Cannot send: message is already being sent',
          sentAt: new Date(),
        };
      }
      this.sendStatus = 'sending';
      this.updated_at = claimedRevision;
      this.updatedAt = new Date();
    } else {
      this.sendStatus = 'sending';
      this.updatedAt = new Date();
      await saveSendLifecycle(this);
    }

    // A send an approval released must still be the approved draft now that
    // the row is claimed (attachment rows are not covered by the claim).
    if (await approvedDraftChanged(this)) {
      const changed: MessageSendResult = {
        success: false,
        error: 'The draft changed after it was approved; nothing was sent.',
        sentAt: new Date(),
      };
      await this.finalizeSendLifecycle(changed, actor);
      return changed;
    }

    let result: MessageSendResult;
    try {
      await assertProtectedSenderHandoff(this, options);
      result = await sender.send(this, options);
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : String(error);
      // A sender that throws mid-send says nothing about provider acceptance.
      result = {
        success: false,
        error: errorMessage,
        ...(error instanceof ProtectedNotificationHandoffError
          ? {}
          : { outcomeUnknown: true }),
        sentAt: new Date(),
      };
    }
    await this.finalizeSendLifecycle(result, actor);
    return result;
  }

  /** Who last acted on this message, or null. */
  getHandledBy(): { id: string; kind: string; at: Date | null } | null {
    if (!this.handledById) return null;
    return {
      id: this.handledById,
      kind: this.handledByKind || 'agent',
      at: this.handledAt,
    };
  }

  /**
   * Whether the latest failed send may still have been accepted by the
   * provider (see `MessageSendResult.outcomeUnknown`).
   */
  isSendOutcomeUnknown(): boolean {
    return (
      this.sendStatus === 'failed' &&
      this.getMetadata()[SEND_OUTCOME_UNKNOWN_METADATA_KEY] === true
    );
  }

  /**
   * Release a send claim whose sender is gone (a crash or lost lease left the
   * row in `sending`): move it to `failed` with an unknown outcome so the
   * owner of the delivery decision can send it again. Returns false, changing
   * nothing, unless the stored row is still `sending`. Only for callers that
   * have established that no live sender holds the claim.
   */
  async abandonSendAttempt(reason: string): Promise<boolean> {
    if (!this.id) return false;
    const current = await this.getCanonicalPersistedRow({ id: this.id });
    if (current?.send_status !== 'sending') return false;
    try {
      await this.finalizeSendLifecycle({
        success: false,
        error: reason,
        outcomeUnknown: true,
        sentAt: new Date(),
      });
    } catch {
      return false;
    }
    return this.sendStatus === 'failed';
  }

  /**
   * Retry sending a failed message
   */
  async retrySend(options?: SendMessageOptions): Promise<MessageSendResult> {
    try {
      await assertProtectedNotificationRetry(this, options);
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : String(error),
        sentAt: new Date(),
      };
    }
    if (this.sendStatus !== 'failed') {
      return {
        success: false,
        error: `Cannot retry: message status is '${this.sendStatus}', expected 'failed'`,
        sentAt: new Date(),
      };
    }

    if (this.retryCount >= this.maxRetries) {
      return {
        success: false,
        error: `Retry budget exhausted (${this.retryCount}/${this.maxRetries})`,
        sentAt: new Date(),
      };
    }

    this.retryCount++;
    this.updatedAt = new Date();
    await saveSendLifecycle(this);

    return this.send(options);
  }

  /**
   * Options for a derived draft (reply/forward) built from this message. Carries
   * the DB connection + tenant context from `this.options`, but strips this
   * message's own identity fields. When this message was hydrated from the DB,
   * `this.options` holds the row's `id`/`slug`/`context`/`_skipLoad`; spreading
   * those into a new draft would make `draft.save()` upsert onto the natural-key
   * conflict columns (`slug`/`context`/`_meta_type`) and overwrite the ORIGINAL
   * message instead of inserting a new row. See EmailAccount.childOptions().
   */
  protected draftOptions(): Record<string, unknown> {
    const rest = { ...(this.options as Record<string, unknown>) };
    delete rest.id;
    delete rest.slug;
    delete rest.context;
    delete rest._skipLoad;
    // `this.options` of a hydrated row carries every stored column. A derived
    // draft must not inherit any of them (htmlBody, bcc, messageId, headers,
    // send state, handled-by, ...); createReply/createForward then set back
    // only what reply/forward semantics define. Only connection and tenant
    // context survive.
    // `personaId` is dropped on purpose: a reply is authored by the replying
    // principal, so it falls under that principal's hold rules, not the
    // persona the inbound message happened to be addressed through.
    // `metadata` and `correlationId` stay: the protected-notification
    // handoff keys its provenance on them, so a derived draft of a protected
    // notification must keep failing closed. Neither is sent as mail content.
    for (const name of this.draftFieldNames()) {
      if (!DRAFT_CARRIED_FIELDS.has(name)) delete rest[name];
    }
    return rest;
  }

  /** Every stored field name of this message's class, including subclasses. */
  private draftFieldNames(): string[] {
    const names = new Set<string>(DRAFT_RESET_FIELDS);
    try {
      for (const key of ObjectRegistry.getFields(
        this.getResolvedQualifiedName(),
      ).keys()) {
        names.add(key);
      }
    } catch {
      // The static list above still covers every field this package declares.
    }
    return [...names];
  }

  /**
   * Create a reply to this message (returns unsaved draft)
   */
  createReply(_options?: { replyAll?: boolean }): Message {
    const reply = new (this.constructor as typeof Message)({
      ...this.draftOptions(),
      id: undefined,
      accountId: this.accountId,
      threadId: this.threadId || this.id || '',
      subject: this.subject.startsWith('Re:')
        ? this.subject
        : `Re: ${this.subject}`,
      toAddresses: JSON.stringify([
        { address: this.fromAddress, name: this.fromName },
      ]),
      fromAddress: '',
      fromName: '',
      body: this.buildQuotedBody(),
      inReplyToMessageId: this.id || '',
      sendStatus: 'draft',
      isRead: true,
      date: null,
      createdAt: undefined,
      updatedAt: undefined,
    });

    return reply;
  }

  /**
   * Create a forward of this message (returns unsaved draft)
   */
  createForward(): Message {
    const forward = new (this.constructor as typeof Message)({
      ...this.draftOptions(),
      id: undefined,
      accountId: this.accountId,
      threadId: '',
      subject: this.subject.startsWith('Fwd:')
        ? this.subject
        : `Fwd: ${this.subject}`,
      toAddresses: '[]',
      fromAddress: '',
      fromName: '',
      body: this.buildQuotedBody(),
      // Attachment rows are not copied, so the draft has none.
      hasAttachments: false,
      inReplyToMessageId: '',
      sendStatus: 'draft',
      isRead: true,
      date: null,
      createdAt: undefined,
      updatedAt: undefined,
    });

    return forward;
  }

  /**
   * Build quoted body for reply/forward
   */
  protected buildQuotedBody(): string {
    const dateStr = this.date ? this.date.toLocaleString() : 'unknown date';
    const from = this.fromName
      ? `${this.fromName} <${this.fromAddress}>`
      : this.fromAddress;

    const quotedLines = (this.body || '')
      .split('\n')
      .map((line) => `> ${line}`)
      .join('\n');

    return `\n\nOn ${dateStr}, ${from} wrote:\n${quotedLines}`;
  }
}
