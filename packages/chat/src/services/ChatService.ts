import { createHash } from 'node:crypto';
import {
  isPostgresDatabase,
  ObjectRegistry,
  resolveListLimit,
  type SmrtObjectOptions,
} from '@happyvertical/smrt-core';
import {
  ProfileCollection,
  resolveAgentProfileId,
} from '@happyvertical/smrt-profiles';
import { AgentSessionCollection } from '../collections/AgentSessionCollection.js';
import { ChatMessageCollection } from '../collections/ChatMessageCollection.js';
import { ChatParticipantCollection } from '../collections/ChatParticipantCollection.js';
import { ChatReactionCollection } from '../collections/ChatReactionCollection.js';
import { ChatRoomCollection } from '../collections/ChatRoomCollection.js';
import { ChatThreadCollection } from '../collections/ChatThreadCollection.js';
import { VoiceSessionCollection } from '../collections/VoiceSessionCollection.js';
import { AgentSession } from '../models/AgentSession.js';
import type { ChatMessage } from '../models/ChatMessage.js';
import type { ChatThread } from '../models/ChatThread.js';
import type {
  ChatMessageRole,
  ChatMessageType,
  ChatParticipantRole,
  ChatRoomStatus,
  ChatRoomType,
} from '../types.js';

/**
 * Internal write descriptor for {@link ChatService.writeMessage}. This shape can
 * author a message as an arbitrary profile/role and may skip the membership
 * check, so it MUST NOT be reachable from any public/route-facing signature
 * (S5 #1392). Only the trusted in-class callers below construct it.
 */
interface InternalMessageWrite {
  tenantId: string;
  roomId: string;
  senderProfileId: string;
  content: string;
  role: ChatMessageRole;
  messageType?: ChatMessageType;
  threadId?: string | null;
  agentSessionId?: string | null;
  replyToMessageId?: string | null;
  toolCallData?: Record<string, unknown> | null;
  /** Explicit id: the row is INSERTED (never upserted), so a collision throws. */
  id?: string;
  metadata?: Record<string, unknown> | null;
  attachments?: ChatMessageAttachment[] | null;
  /** Internal-only escape hatch for system-authored writes. */
  skipMembershipCheck?: boolean;
}

/**
 * Parameters for emitting an agent-authored (assistant/tool) message. Used only
 * by the internal {@link sendAgentReply} bridge below — NOT a public surface.
 */
export interface AgentReplyParams {
  tenantId: string;
  agentSessionId: string;
  content: string;
  kind?: 'assistant' | 'tool';
  messageType?: ChatMessageType;
  toolCallData?: Record<string, unknown> | null;
  /**
   * Optional thread to attach the agent reply to. It MUST belong to the same
   * room/tenant as the session (validated in {@link ChatService.writeMessage}).
   */
  threadId?: string | null;
  /**
   * The message this reply answers (e.g. the user send that started the
   * turn). Validated to the same room/tenant like `threadId`.
   */
  replyToMessageId?: string | null;
  /**
   * Message metadata, set by the trusted runtime only: the #4383 tool
   * status on a failed call's row, and the #4379 `stoppedReason` /
   * `fallback` markers on a reply.
   */
  metadata?: Record<string, unknown> | null;
}

/**
 * A file reference stored on a user message (`ChatMessage.attachments`). The
 * caller must have verified the reference belongs to the actor (for example,
 * an upload it just stored) — the service stores it as given.
 */
export interface ChatMessageAttachment {
  id: string;
  filename: string;
  contentType: string;
  size: number;
  url?: string;
}

/** UUIDv5 namespace for {@link clientRequestMessageId}. */
const CLIENT_REQUEST_NAMESPACE = 'b7e2f1c4-5a3d-4e8f-9b6a-2c1d0e9f8a7b';

/**
 * The deterministic id of the user message a client request stores (#3368):
 * a UUIDv5 over tenant, room, thread, actor and `clientRequestId`. The same
 * request always maps to the same primary key, so the database's primary-key
 * uniqueness is the atomic, durable reservation: a second insert conflicts
 * and is answered as a duplicate, on any replica. A valid UUID, so it fits
 * native UUID id columns on PostgreSQL/DuckDB and text ids on SQLite. Not a
 * secret: reads stay membership-gated.
 */
export function clientRequestMessageId(params: {
  tenantId: string;
  roomId: string;
  threadId?: string | null;
  actorProfileId: string;
  clientRequestId: string;
}): string {
  const namespace = Buffer.from(
    CLIENT_REQUEST_NAMESPACE.replace(/-/g, ''),
    'hex',
  );
  const name = Buffer.from(
    JSON.stringify([
      'smrt-chat:client-request',
      params.tenantId,
      params.roomId,
      params.threadId ?? null,
      params.actorProfileId,
      params.clientRequestId,
    ]),
    'utf8',
  );
  const bytes = createHash('sha1')
    .update(namespace)
    .update(name)
    .digest()
    .subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Thrown by {@link ChatService.sendMessage} when a message for the same
 * `clientRequestId` (same tenant, room, thread and actor) is already stored.
 */
export class ChatClientRequestConflictError extends Error {
  readonly code = 'CHAT_CLIENT_REQUEST_CONFLICT';
  constructor(readonly messageId: string) {
    super('A message for this client request is already stored.');
    this.name = 'ChatClientRequestConflictError';
  }
}

/** Where the turn answering a client request stands (`metadata.turnOutcome`); `running` is a resumed leg in flight. */
export type ChatClientRequestOutcome =
  | 'running'
  | 'completed'
  | 'cancelled'
  | 'suspended'
  | 'failed';

/** Tenant-bound agent session lookup descriptor for the read facade. */
export interface AgentSessionLookup {
  agentSessionId: string;
  tenantId: string | null;
}

/** Tenant-bound thread lookup descriptor for the read facade. */
export interface ThreadLookup {
  threadId: string;
  tenantId: string;
}

/**
 * Module-private bridge key for the agent-reply path (S5 #1392).
 *
 * The agent-authoring path is reachable only through the {@link sendAgentReply}
 * function (re-exported solely from `./internal/agent-runtime`). To let that
 * module-local function reach the `private` {@link ChatService.emitAgentReply}
 * without widening the class's PUBLIC surface, the class exposes a single
 * symbol-keyed static. A symbol key is not a named member: it does not appear on
 * the `ChatService` type, is not enumerable, and is callable only by code that
 * holds this non-exported symbol. This replaces the previous public
 * `_runAgentReply` static, which any consumer of the root-exported `ChatService`
 * could call to author messages as the agent.
 */
const RUN_AGENT_REPLY = Symbol('smrt-chat.runAgentReply');

/**
 * Shape test for an `agentId` that is really a Profile uuid (#2995).
 *
 * Used only to decide whether a pre-#2995 session's `agentId` is worth looking
 * up as a Profile; it is a cheap filter, never an authorization decision — the
 * lookup that follows is tenant-bound and the result is validated.
 */
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

export class ChatService {
  // Raw persistence collections are PRIVATE (S5 #1392). They can author/mutate
  // any row with no actor/membership check, so they must NOT appear on the
  // public `ChatService` type, and the package index no longer re-exports the
  // collection classes for direct construction around the service. Every
  // external read/write goes through the authorized facade methods below.
  readonly #rooms: ChatRoomCollection;
  readonly #messages: ChatMessageCollection;
  readonly #participants: ChatParticipantCollection;
  readonly #threads: ChatThreadCollection;
  readonly #agentSessions: AgentSessionCollection;
  readonly #reactions: ChatReactionCollection;
  readonly #voiceSessions: VoiceSessionCollection;
  /**
   * Profiles of the OWNING package (`@happyvertical/smrt-profiles`), used only
   * to resolve the `bot` Profile an agent authors as (#2995). Private for the
   * same reason as the chat collections: it can mint/read profile rows.
   */
  readonly #profiles: ProfileCollection;

  private constructor(
    rooms: ChatRoomCollection,
    messages: ChatMessageCollection,
    participants: ChatParticipantCollection,
    threads: ChatThreadCollection,
    agentSessions: AgentSessionCollection,
    reactions: ChatReactionCollection,
    voiceSessions: VoiceSessionCollection,
    profiles: ProfileCollection,
  ) {
    this.#rooms = rooms;
    this.#messages = messages;
    this.#participants = participants;
    this.#threads = threads;
    this.#agentSessions = agentSessions;
    this.#reactions = reactions;
    this.#voiceSessions = voiceSessions;
    this.#profiles = profiles;
  }

  static async create(options: SmrtObjectOptions): Promise<ChatService> {
    ObjectRegistry.registerCollection(
      '@happyvertical/smrt-chat:ChatRoom',
      ChatRoomCollection,
    );
    ObjectRegistry.registerCollection(
      '@happyvertical/smrt-chat:ChatMessage',
      ChatMessageCollection,
    );
    ObjectRegistry.registerCollection(
      '@happyvertical/smrt-chat:ChatParticipant',
      ChatParticipantCollection,
    );
    ObjectRegistry.registerCollection(
      '@happyvertical/smrt-chat:ChatThread',
      ChatThreadCollection,
    );
    ObjectRegistry.registerCollection(
      '@happyvertical/smrt-chat:AgentSession',
      AgentSessionCollection,
    );
    ObjectRegistry.registerCollection(
      '@happyvertical/smrt-chat:ChatReaction',
      ChatReactionCollection,
    );
    ObjectRegistry.registerCollection(
      '@happyvertical/smrt-chat:VoiceSession',
      VoiceSessionCollection,
    );

    const rooms = (await ObjectRegistry.getCollection(
      '@happyvertical/smrt-chat:ChatRoom',
      options,
    )) as ChatRoomCollection;
    const messages = (await ObjectRegistry.getCollection(
      '@happyvertical/smrt-chat:ChatMessage',
      options,
    )) as ChatMessageCollection;
    const participants = (await ObjectRegistry.getCollection(
      '@happyvertical/smrt-chat:ChatParticipant',
      options,
    )) as ChatParticipantCollection;
    const threads = (await ObjectRegistry.getCollection(
      '@happyvertical/smrt-chat:ChatThread',
      options,
    )) as ChatThreadCollection;
    const agentSessions = (await ObjectRegistry.getCollection(
      '@happyvertical/smrt-chat:AgentSession',
      options,
    )) as AgentSessionCollection;
    const reactions = (await ObjectRegistry.getCollection(
      '@happyvertical/smrt-chat:ChatReaction',
      options,
    )) as ChatReactionCollection;
    const voiceSessions = (await ObjectRegistry.getCollection(
      '@happyvertical/smrt-chat:VoiceSession',
      options,
    )) as VoiceSessionCollection;
    const profiles = await ProfileCollection.create(options);

    return new ChatService(
      rooms,
      messages,
      participants,
      threads,
      agentSessions,
      reactions,
      voiceSessions,
      profiles,
    );
  }

  /** Initialize all underlying collections (table creation) */
  async initialize(): Promise<void> {
    await this.#rooms.initialize();
    await this.#messages.initialize();
    await this.#participants.initialize();
    await this.#threads.initialize();
    await this.#agentSessions.initialize();
    await this.#reactions.initialize();
    await this.#voiceSessions.initialize();
  }

  /**
   * Create a room and add the creating actor as owner (S5 #1392).
   *
   * The acting identity is the server-supplied `actorProfileId` (the
   * authenticated principal the route injects). The creator/owner is ALWAYS the
   * actor — a caller cannot supply a `createdByProfileId` to attribute the room
   * to (and enroll as owner) some other profile.
   */
  async createRoom(params: {
    tenantId: string;
    name: string;
    roomType: ChatRoomType;
    actorProfileId: string;
    description?: string;
    topic?: string;
  }) {
    const room = await this.#rooms.create({
      tenantId: params.tenantId,
      name: params.name,
      roomType: params.roomType,
      createdByProfileId: params.actorProfileId,
      description: params.description ?? '',
      topic: params.topic ?? '',
      status: 'active',
    });

    await this.#enrollParticipant({
      tenantId: params.tenantId,
      roomId: room.id as string,
      profileId: params.actorProfileId,
      role: 'owner',
    });

    return room;
  }

  /**
   * Send a USER message to a room as the authenticated caller (S5 #1392).
   *
   * The acting identity is the server-supplied `actorProfileId` (the
   * authenticated principal the route injects). The message is ALWAYS authored
   * as `actorProfileId` with `role: 'user'` — the caller cannot supply a
   * `senderProfileId` to impersonate another profile or the agent, and cannot
   * supply a privileged `role` (assistant/system/tool). Agent-authored messages
   * go exclusively through the internal {@link ChatService.sendAgentReply}.
   *
   * Authorization: `actorProfileId` must be an ACTIVE participant of the target
   * room, preventing cross-room IDOR within a tenant. There is no public
   * membership-skip parameter; system-authored writes use the internal
   * {@link ChatService.writeMessage} path.
   */
  async sendMessage(params: {
    tenantId: string;
    roomId: string;
    actorProfileId: string;
    content: string;
    messageType?: ChatMessageType;
    threadId?: string | null;
    agentSessionId?: string | null;
    replyToMessageId?: string | null;
    /**
     * The sending client's idempotency key, stored as
     * `metadata.clientRequestId`. The message then gets the deterministic id
     * {@link clientRequestMessageId} and is inserted, never upserted: a second
     * send with the same key throws {@link ChatClientRequestConflictError}.
     * Untrusted data, never authority.
     */
    clientRequestId?: string | null;
    /** Already-verified file references to store on the message. */
    attachments?: ChatMessageAttachment[] | null;
  }) {
    const id = params.clientRequestId
      ? clientRequestMessageId({
          tenantId: params.tenantId,
          roomId: params.roomId,
          threadId: params.threadId ?? null,
          actorProfileId: params.actorProfileId,
          clientRequestId: params.clientRequestId,
        })
      : undefined;
    // On a PostgreSQL TRANSACTION handle a failed INSERT aborts the whole
    // transaction, so the reservation runs under a savepoint: a conflict
    // rolls back to it and the caller can still read the winner's row.
    // (A base handle autocommits each statement and needs none.)
    const savepoint = id ? this.#reservationSavepoint() : null;
    if (savepoint) await savepoint.open();
    try {
      const message = await this.#writeMessage({
        tenantId: params.tenantId,
        roomId: params.roomId,
        senderProfileId: params.actorProfileId,
        content: params.content,
        role: 'user',
        messageType: params.messageType ?? 'text',
        threadId: params.threadId ?? null,
        agentSessionId: params.agentSessionId ?? null,
        replyToMessageId: params.replyToMessageId ?? null,
        ...(id ? { id } : {}),
        metadata: params.clientRequestId
          ? { clientRequestId: params.clientRequestId }
          : null,
        attachments: params.attachments?.length ? params.attachments : null,
      });
      if (savepoint) await savepoint.release();
      return message;
    } catch (error) {
      if (savepoint) await savepoint.rollback();
      // The deterministic id is the only identity this insert supplies, so a
      // unique violation means the reservation is already taken. The row is
      // not re-read here: callers look it up through the membership-gated
      // read facade.
      if (
        id &&
        (error as { code?: unknown })?.code === 'VALIDATION_UNIQUE_CONSTRAINT'
      ) {
        throw new ChatClientRequestConflictError(id);
      }
      throw error;
    }
  }

  /**
   * A savepoint around a reserved insert when the messages handle is a
   * PostgreSQL transaction handle (`@happyvertical/sql` transaction handles
   * have no `beginTransaction`), else `null`.
   */
  #reservationSavepoint(): {
    open(): Promise<void>;
    release(): Promise<void>;
    rollback(): Promise<void>;
  } | null {
    const db = this.#messages.db as unknown as {
      url?: string;
      beginTransaction?: unknown;
      query(sql: string, ...values: unknown[]): Promise<unknown>;
    };
    if (
      !isPostgresDatabase(db) ||
      typeof db.beginTransaction === 'function' ||
      typeof db.query !== 'function'
    ) {
      return null;
    }
    const name = `smrt_chat_reserve_${createHash('sha1')
      .update(`${Date.now()}:${Math.random()}`)
      .digest('hex')
      .slice(0, 12)}`;
    return {
      open: async () => {
        await db.query(`SAVEPOINT ${name}`);
      },
      release: async () => {
        await db.query(`RELEASE SAVEPOINT ${name}`);
      },
      rollback: async () => {
        await db.query(`ROLLBACK TO SAVEPOINT ${name}`).catch(() => undefined);
      },
    };
  }

  /**
   * INTERNAL persistence path for all message writes. Not exposed publicly: it
   * accepts an arbitrary author/role and an internal-only `skipMembershipCheck`
   * (S5 #1392). Every public entry point (`sendMessage`, `sendAgentUserMessage`,
   * `sendAgentReply`) funnels through here with a server-derived author/role.
   *
   * Membership is enforced unless `skipMembershipCheck` is set, which only the
   * in-class system-authored callers may do.
   */
  async #writeMessage(write: InternalMessageWrite) {
    if (!write.skipMembershipCheck) {
      const isMember = await this.#participants.isActiveMember(
        write.roomId,
        write.senderProfileId,
        write.tenantId,
      );
      if (!isMember) {
        throw new Error(
          'Sender is not an active member of the room (authorization denied)',
        );
      }
    }

    // Every supplied reference (thread / agent session / reply-to message) MUST
    // belong to the SAME room AND tenant as the message being written (S5
    // #1392). Without this, an active member of one room could attach a message
    // to — or pull in/mutate the stats of — an unrelated thread/session/message
    // from another room or tenant. Bind roomId + tenantId into each lookup and
    // reject any mismatch. The validated rows are reused below for stat updates,
    // so there is no second, tenant-UNBOUND lookup.
    const thread = write.threadId
      ? await this.#threads.get({
          id: write.threadId,
          roomId: write.roomId,
          tenantId: write.tenantId,
        })
      : null;
    if (write.threadId && !thread) {
      throw new Error(
        'threadId does not belong to this room/tenant (authorization denied)',
      );
    }

    const session = write.agentSessionId
      ? await this.#agentSessions.get({
          id: write.agentSessionId,
          chatRoomId: write.roomId,
          tenantId: write.tenantId,
        })
      : null;
    if (write.agentSessionId && !session) {
      throw new Error(
        'agentSessionId does not belong to this room/tenant (authorization denied)',
      );
    }

    if (write.replyToMessageId) {
      const replyTo = await this.#messages.get({
        id: write.replyToMessageId,
        roomId: write.roomId,
        tenantId: write.tenantId,
      });
      if (!replyTo) {
        throw new Error(
          'replyToMessageId does not belong to this room/tenant (authorization denied)',
        );
      }
    }

    const message = await this.#messages.create({
      ...(write.id ? { id: write.id, _insertOnly: true } : {}),
      tenantId: write.tenantId,
      roomId: write.roomId,
      senderProfileId: write.senderProfileId,
      content: write.content,
      messageType: write.messageType ?? 'text',
      role: write.role,
      threadId: write.threadId ?? null,
      agentSessionId: write.agentSessionId ?? null,
      replyToMessageId: write.replyToMessageId ?? null,
      toolCallData: write.toolCallData
        ? JSON.stringify(write.toolCallData)
        : null,
      ...(write.metadata ? { metadata: JSON.stringify(write.metadata) } : {}),
      ...(write.attachments
        ? { attachments: JSON.stringify(write.attachments) }
        : {}),
    });

    // Update room's lastMessageAt
    const room = await this.#rooms.get({
      id: write.roomId,
      tenantId: write.tenantId,
    });
    if (room) {
      room.lastMessageAt = new Date();
      await room.save();
    }

    // Update thread stats if threaded (reuse the validated row)
    if (thread) {
      thread.messageCount++;
      thread.lastMessageAt = new Date();
      await thread.save();
    }

    // Record on agent session if applicable (reuse the validated row)
    if (session) {
      await session.recordMessage();
    }

    return message;
  }

  /**
   * Start a thread in a room (S5 #1392).
   *
   * The acting identity is the server-supplied `actorProfileId`, which must be
   * an active member of the room. Generated thread `create` is disabled, so this
   * is the only path to create a thread.
   *
   * When a `rootMessageId` is supplied it is bound to `{ id, roomId, tenantId }`
   * and rejected unless it belongs to the SAME room and tenant — without this a
   * member of one room could anchor a thread to a message from another
   * room/tenant. `rootMessageId` is optional (a thread can be opened without a
   * root message, e.g. an agent-editor thread).
   */
  async startThread(params: {
    tenantId: string;
    roomId: string;
    actorProfileId: string;
    rootMessageId?: string | null;
    title?: string;
  }) {
    await this.#requireActiveMembership(
      params.roomId,
      params.actorProfileId,
      params.tenantId,
    );
    if (params.rootMessageId) {
      const rootMessage = await this.#messages.get({
        id: params.rootMessageId,
        roomId: params.roomId,
        tenantId: params.tenantId,
      });
      if (!rootMessage) {
        throw new Error(
          'rootMessageId does not belong to this room/tenant (authorization denied)',
        );
      }
    }
    const thread = await this.#threads.create({
      tenantId: params.tenantId,
      roomId: params.roomId,
      rootMessageId: params.rootMessageId ?? null,
      title: params.title ?? '',
      messageCount: 0,
    });
    return thread;
  }

  /**
   * Ensure an active agent session and create a new thread (plus an optional
   * atomic `AgentSession.sessionContext` update such as thread scope metadata)
   * in one database transaction, retrying `RUNTIME_REVISION_CONFLICT`.
   */
  async startScopedAgentThread(params: {
    tenantId: string;
    agentId: string;
    actorProfileId: string;
    allowedTools?: string[];
    sessionKey?: string | null;
    title?: string;
    contextUpdater?: (
      session: AgentSession,
      thread: ChatThread,
    ) => Record<string, unknown> | null;
  }): Promise<{ session: AgentSession; thread: ChatThread }> {
    const { session } = await this.createAgentSession({
      tenantId: params.tenantId,
      agentId: params.agentId,
      actorProfileId: params.actorProfileId,
      allowedTools: params.allowedTools,
      sessionKey: params.sessionKey,
    });
    if (!session.chatRoomId) {
      throw new Error('Assistant session has no room');
    }
    const roomId = session.chatRoomId;
    if (!params.contextUpdater) {
      const thread = await this.startThread({
        tenantId: params.tenantId,
        roomId,
        actorProfileId: params.actorProfileId,
        title: params.title,
      });
      return { session, thread };
    }

    const MAX_ATTEMPTS = 8;
    let lastError: unknown;
    let committedIds: { sessionId: string; threadId: string } | undefined;
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      try {
        committedIds = await session.withTransaction(async (boundSession) => {
          const tx = boundSession.db;
          const [participants, threads, agentSessions] = await Promise.all([
            ChatParticipantCollection.create({
              db: tx,
              _reuseInitializedDb: true,
            }),
            ChatThreadCollection.create({ db: tx, _reuseInitializedDb: true }),
            AgentSessionCollection.create({
              db: tx,
              _reuseInitializedDb: true,
            }),
          ]);
          const isMember = await participants.isActiveMember(
            roomId,
            params.actorProfileId,
            params.tenantId,
          );
          if (!isMember) {
            throw new Error(
              'Caller is not an active member of the room (authorization denied)',
            );
          }
          const reloaded = await agentSessions.get({
            id: boundSession.id,
            tenantId: boundSession.tenantId,
          });
          const activeSession = reloaded ?? boundSession;
          const thread = await threads.create({
            tenantId: params.tenantId,
            roomId,
            rootMessageId: null,
            title: params.title ?? '',
            messageCount: 0,
          });
          const rawUpdates = params.contextUpdater?.(activeSession, thread);
          if (rawUpdates) {
            const {
              [AgentSession.SESSION_KEY_CONTEXT_FIELD]: _ignoredSessionKey,
              ...safeUpdates
            } = rawUpdates;
            if (Object.keys(safeUpdates).length > 0) {
              await activeSession.withDatabase(tx, () =>
                activeSession.updateSessionContext(safeUpdates),
              );
            }
          }
          return {
            sessionId: String(activeSession.id),
            threadId: String(thread.id),
          };
        });
        break;
      } catch (error) {
        lastError = error;
        if (
          (error as { code?: unknown })?.code !== 'RUNTIME_REVISION_CONFLICT'
        ) {
          throw error;
        }
      }
    }
    if (!committedIds) throw lastError;
    const [committedSession, committedThread] = await Promise.all([
      this.#agentSessions.get({
        id: committedIds.sessionId,
        tenantId: session.tenantId,
      }),
      this.#threads.get({
        id: committedIds.threadId,
        tenantId: params.tenantId,
      }),
    ]);
    if (!committedSession || !committedThread) {
      throw new Error(
        'Committed scoped assistant thread could not be reloaded',
      );
    }
    return { session: committedSession, thread: committedThread };
  }

  /**
   * Add a participant to a room (S5 #1392).
   *
   * Authorization: the acting identity is the server-supplied `actorProfileId`,
   * which MUST be an owner/admin of the target room. This prevents an arbitrary
   * tenant member from adding anyone (or themselves) to any room with any role —
   * a privilege-escalation / IDOR. System-bootstrap enrollment (room creation,
   * DM/agent-session setup) uses the internal {@link ChatService.enrollParticipant}.
   */
  async addParticipant(params: {
    tenantId: string;
    roomId: string;
    actorProfileId: string;
    profileId: string;
    role?: ChatParticipantRole;
  }) {
    await this.#requireRoomAdmin(
      params.roomId,
      params.actorProfileId,
      params.tenantId,
    );
    return this.#enrollParticipant({
      tenantId: params.tenantId,
      roomId: params.roomId,
      profileId: params.profileId,
      role: params.role,
    });
  }

  /**
   * INTERNAL participant enrollment (S5 #1392). No authorization check — only
   * the trusted in-class bootstrap paths (room creation, DM/agent-session setup)
   * and the owner-checked {@link ChatService.addParticipant} call this. Not
   * exposed publicly so a route cannot enroll an arbitrary profile.
   */
  async #enrollParticipant(params: {
    tenantId: string;
    roomId: string;
    profileId: string;
    role?: ChatParticipantRole;
  }) {
    const existing = await this.#participants.findMembership(
      params.roomId,
      params.profileId,
      params.tenantId,
    );
    if (existing) {
      if (existing.status !== 'active') {
        existing.status = 'active';
        existing.joinedAt = new Date();
        await existing.save();
      }
      return existing;
    }

    const participant = await this.#participants.create({
      tenantId: params.tenantId,
      roomId: params.roomId,
      profileId: params.profileId,
      role: params.role ?? 'member',
      status: 'active',
      joinedAt: new Date(),
    });
    return participant;
  }

  /**
   * Remove (soft-leave) a participant from a room (S5 #1392).
   *
   * Authorization: the server-supplied `actorProfileId` may remove THEMSELVES
   * (leave) at any time; removing ANOTHER profile requires the actor to be an
   * owner/admin of the room. An admin who is not an owner cannot remove an owner.
   */
  async removeParticipant(params: {
    tenantId: string;
    roomId: string;
    actorProfileId: string;
    profileId: string;
  }) {
    const target = await this.#participants.findMembership(
      params.roomId,
      params.profileId,
      params.tenantId,
    );
    if (!target) return;

    const isSelf = params.actorProfileId === params.profileId;
    if (!isSelf) {
      const actor = await this.#participants.findActiveMembership(
        params.roomId,
        params.actorProfileId,
        params.tenantId,
      );
      if (!actor?.isAdmin()) {
        throw new Error(
          'Only a room owner/admin may remove another participant (authorization denied)',
        );
      }
      // An admin (non-owner) cannot remove an owner.
      if (target.isOwner() && !actor.isOwner()) {
        throw new Error(
          'Only a room owner may remove an owner (authorization denied)',
        );
      }
    }

    target.status = 'left';
    await target.save();
  }

  /**
   * Update mutable room fields, restricted to a room owner/admin (S5 #1392).
   *
   * Generated `update` on ChatRoom is disabled, so this owner-checked path is the
   * only way to mutate room state. The acting identity is the server-supplied
   * `actorProfileId`.
   */
  async updateRoom(params: {
    tenantId: string;
    roomId: string;
    actorProfileId: string;
    name?: string;
    description?: string;
    topic?: string;
    avatarUrl?: string;
    status?: ChatRoomStatus;
  }) {
    await this.#requireRoomAdmin(
      params.roomId,
      params.actorProfileId,
      params.tenantId,
    );
    const room = await this.#rooms.get({
      id: params.roomId,
      tenantId: params.tenantId,
    });
    if (!room) throw new Error('Room not found');

    if (params.name !== undefined) room.name = params.name;
    if (params.description !== undefined) room.description = params.description;
    if (params.topic !== undefined) room.topic = params.topic;
    if (params.avatarUrl !== undefined) room.avatarUrl = params.avatarUrl;
    if (params.status !== undefined) room.status = params.status;
    await room.save();
    return room;
  }

  /**
   * Add a reaction to a message as the authenticated caller (S5 #1392).
   *
   * Generated `create` on ChatReaction is disabled. The reaction is always
   * authored as the server-supplied `actorProfileId` (no caller-supplied
   * `profileId`), and the actor must be an active member of the room that owns
   * the message. Idempotent: re-reacting with the same emoji returns the
   * existing row.
   */
  async addReaction(params: {
    tenantId: string;
    messageId: string;
    actorProfileId: string;
    emoji: string;
  }) {
    const message = await this.#messages.get({
      id: params.messageId,
      tenantId: params.tenantId,
    });
    if (!message) throw new Error('Message not found');

    await this.#requireActiveMembership(
      message.roomId,
      params.actorProfileId,
      params.tenantId,
    );

    const existing = await this.#reactions.list({
      where: {
        tenantId: params.tenantId,
        messageId: params.messageId,
        profileId: params.actorProfileId,
        emoji: params.emoji,
      },
      limit: 1,
    });
    if (existing[0]) return existing[0];

    return this.#reactions.create({
      tenantId: params.tenantId,
      messageId: params.messageId,
      profileId: params.actorProfileId,
      emoji: params.emoji,
    });
  }

  /**
   * Remove the caller's own reaction from a message (S5 #1392).
   *
   * Generated `delete` on ChatReaction is disabled. A caller may only delete
   * THEIR OWN reaction (keyed on `actorProfileId`), so the route cannot remove
   * another member's reaction.
   */
  async removeReaction(params: {
    tenantId: string;
    messageId: string;
    actorProfileId: string;
    emoji: string;
  }): Promise<boolean> {
    const existing = await this.#reactions.list({
      where: {
        tenantId: params.tenantId,
        messageId: params.messageId,
        profileId: params.actorProfileId,
        emoji: params.emoji,
      },
      limit: 1,
    });
    if (existing[0]) {
      await existing[0].delete();
      return true;
    }
    return false;
  }

  /**
   * Get or create a DM room with auto-participant setup.
   *
   * The acting identity is the server-supplied `actorProfileId`, which must be
   * one of the two DM participants — a caller cannot open a DM between two other
   * profiles on their behalf (S5 #1392). Enrollment uses the internal system
   * path (no owner check needed for a DM the actor is part of).
   */
  async getOrCreateDM(params: {
    tenantId: string;
    actorProfileId: string;
    profileId1: string;
    profileId2: string;
  }) {
    if (
      params.actorProfileId !== params.profileId1 &&
      params.actorProfileId !== params.profileId2
    ) {
      throw new Error(
        'Caller must be a participant of the DM (authorization denied)',
      );
    }

    const room = await this.#rooms.findOrCreateDM(
      params.profileId1,
      params.profileId2,
      params.tenantId,
      this.#participants,
    );

    await this.#enrollParticipant({
      tenantId: params.tenantId,
      roomId: room.id as string,
      profileId: params.profileId1,
    });
    await this.#enrollParticipant({
      tenantId: params.tenantId,
      roomId: room.id as string,
      profileId: params.profileId2,
    });

    return room;
  }

  /**
   * Create an agent conversation session with a linked chat room (S5 #1392).
   *
   * The acting identity is the server-supplied `actorProfileId`; the session is
   * ALWAYS created for that actor as the owning participant. A caller cannot
   * supply a `participantProfileId` to open (and own) a session on behalf of
   * another profile.
   *
   * `sessionKey` scopes the session's identity to a conversation subject (e.g. a
   * content id) (S5 #1392). The reuse lookup keys on `(agentId,
   * participantProfileId, tenantId)`, which is too coarse for callers that open
   * separate conversations for distinct subjects under one agent/profile/tenant:
   * without a key, a session opened for subject A would be reused for a request
   * about subject B, returning A's room/threads on B's route. When `sessionKey`
   * is set, an existing session is reused ONLY if its key matches exactly, and a
   * newly created session records the key; distinct keys therefore get distinct
   * sessions and rooms. When omitted, behavior is unchanged (single session per
   * agent/profile/tenant).
   */
  async createAgentSession(params: {
    tenantId: string;
    agentId: string;
    actorProfileId: string;
    allowedTools?: string[];
    systemPrompt?: string;
    maxTokens?: number;
    maxMessages?: number;
    sessionKey?: string | null;
    /** Force creating a fresh session & room rather than reusing an active session. */
    createNew?: boolean;
    /** Optional title stored on the session's backing agent ChatRoom. */
    title?: string;
    /**
     * Optional structured metadata stored on `AgentSession.sessionContext`
     * (e.g. contextual form/record scope). `sessionKey` remains authoritative
     * for `__sessionKey`.
     */
    sessionContext?: Record<string, unknown>;
    /**
     * Profile the agent authors as (#2995). Optional: when omitted the agent's
     * `bot` Profile is resolved (created on first use) from `agentId`. Supply
     * it when the SERVER already holds the agent's acting identity — e.g. a
     * persona's `actsAsProfileId`.
     *
     * Like `actorProfileId`, this is a SERVER-supplied value and must never be
     * request input: it selects the author of every later assistant message in
     * the session. It is validated in {@link ChatService.requireAgentProfile}
     * (must exist, must be visible in this tenant, must not be the acting
     * participant) and can never re-point a session that already resolved a
     * different agent profile.
     */
    agentProfileId?: string | null;
  }) {
    const participantProfileId = params.actorProfileId;
    const sessionKey = params.sessionKey ?? null;
    // Validate a supplied authoring Profile now (cheap, no writes); resolution
    // is deferred until we know whether a session is being reused, so reuse
    // never mints a `bot` profile it will not use and never bypasses the
    // adoption rule in #resolveAgentProfileId (#2995).
    const suppliedAgentProfileId = params.agentProfileId
      ? await this.#requireAgentProfile(
          params.agentProfileId,
          params.tenantId,
          participantProfileId,
        )
      : null;
    // Check for existing active session first to avoid orphaned rooms. When a
    // sessionKey is supplied the reuse lookup is narrowed to a matching key so a
    // session opened for a different subject is never reused/rewritten here.
    const existingSession = params.createNew
      ? null
      : await this.#agentSessions.findActiveSession(
          params.agentId,
          participantProfileId,
          params.tenantId,
          sessionKey,
        );
    if (existingSession && existingSession.tenantId === params.tenantId) {
      if (existingSession.chatRoomId) {
        // Tenant-bind the room lookup (S5 #1392): the session's chatRoomId must
        // resolve a room within the SAME tenant, never one from another tenant.
        const existingRoom = await this.#rooms.get({
          id: existingSession.chatRoomId,
          tenantId: params.tenantId,
        });
        if (existingRoom) {
          // Ensure both the participant and the agent are enrolled even on the
          // existing-session path. Legacy sessions created before the agent was
          // enrolled as a member would otherwise fail sendAgentReply's
          // membership check (S5 #1392). enrollParticipant is idempotent.
          await this.#enrollParticipant({
            tenantId: params.tenantId,
            roomId: existingRoom.id as string,
            profileId: participantProfileId,
            role: 'owner',
          });
          // Never RE-POINT a session that already resolved an agent profile
          // (S5 #1392, #2995): a second create with a different
          // `agentProfileId` would silently re-author the rest of an existing
          // conversation and leave the previous agent enrolled. Only a session
          // that has none — i.e. one created before #2995 — is settled here,
          // through the SAME path the reply takes, so a legacy uuid `agentId`
          // is adopted rather than replaced by a synthetic profile.
          if (!existingSession.agentProfileId) {
            if (suppliedAgentProfileId) {
              existingSession.agentProfileId = suppliedAgentProfileId;
              await existingSession.save();
            } else {
              await this.#resolveAgentProfileId(existingSession);
            }
          }
          await this.#enrollParticipant({
            tenantId: params.tenantId,
            roomId: existingRoom.id as string,
            profileId: existingSession.agentProfileId as string,
            role: 'member',
          });
          return { session: existingSession, room: existingRoom };
        }
      }
      // Session exists but room is missing/orphaned — expire it so we create fresh
      await existingSession.expire();
    }

    // No session is being reused, so an authoring Profile is now actually
    // needed: resolve (creating on first use) unless one was supplied (#2995).
    const agentProfileId =
      suppliedAgentProfileId ??
      (await resolveAgentProfileId(this.#profiles, {
        agentId: params.agentId,
        tenantId: params.tenantId,
      }));

    // Create an agent-type room for this session
    const room = await this.#rooms.create({
      tenantId: params.tenantId,
      name: params.title ?? '',
      roomType: 'agent',
      createdByProfileId: participantProfileId,
      status: 'active',
      maxParticipants: 2,
    });

    // Add participant
    await this.#enrollParticipant({
      tenantId: params.tenantId,
      roomId: room.id as string,
      profileId: participantProfileId,
      role: 'owner',
    });

    // Add the agent itself as a member so its assistant/tool messages pass the
    // room-membership authorization check in sendMessage (S5 #1392).
    await this.#enrollParticipant({
      tenantId: params.tenantId,
      roomId: room.id as string,
      profileId: agentProfileId,
      role: 'member',
    });

    // Create session (subject-scoped when a sessionKey is supplied, so the key
    // is persisted on the new session and future reuse lookups stay scoped).
    const session = await this.#agentSessions.findOrCreate({
      agentId: params.agentId,
      agentProfileId,
      participantProfileId,
      tenantId: params.tenantId,
      allowedTools: params.allowedTools,
      chatRoomId: room.id as string,
      systemPrompt: params.systemPrompt,
      sessionKey,
      createNew: params.createNew,
      sessionContext: params.sessionContext,
    });

    if (params.maxTokens) session.maxTokens = params.maxTokens;
    if (params.maxMessages) session.maxMessages = params.maxMessages;
    await session.save();

    return { session, room };
  }

  /**
   * Send a USER message within an agent session (S5 #1392).
   *
   * The authenticated caller (`actorProfileId`) must be the session's owning
   * participant. The message is always authored as `session.participantProfileId`
   * — the caller cannot supply a `senderProfileId`, a `role`, or tool-call data,
   * so this path can never be used to post as the agent (`assistant`/`tool`) or
   * to impersonate another profile. Agent replies go through the internal
   * {@link ChatService.sendAgentReply}.
   */
  async sendAgentUserMessage(params: {
    tenantId: string;
    agentSessionId: string;
    actorProfileId: string;
    content: string;
    messageType?: ChatMessageType;
  }) {
    const session = await this.#loadActiveSession(
      params.agentSessionId,
      params.tenantId,
    );

    if (params.actorProfileId !== session.participantProfileId) {
      throw new Error(
        'Only the session participant may post user messages in this agent session (authorization denied)',
      );
    }

    return this.#writeMessage({
      tenantId: params.tenantId,
      roomId: session.chatRoomId as string,
      senderProfileId: session.participantProfileId,
      content: params.content,
      role: 'user',
      messageType: params.messageType ?? 'text',
      agentSessionId: params.agentSessionId,
    });
  }

  /**
   * Emit an ASSISTANT or TOOL message authored by the agent (S5 #1392).
   *
   * INTERNAL authority: this is the only path that authors a message as the
   * agent, and it is not reachable with a caller-supplied `senderProfileId`/
   * `role`. The author is always the session's resolved agent Profile
   * (`session.agentProfileId`), never the `agentId` slug (#2995). Tool calls are gated
   * fail-closed against the session's allow-list. Intended for the trusted
   * agent-runtime, never a per-tenant request handler driven by client-supplied
   * role/sender.
   *
   * This is a `private` method and is NOT exported from the package index. The
   * in-process agent runtime reaches it through the {@link sendAgentReply}
   * bridge in this module, which is deliberately not re-exported from
   * `src/index.ts`, so a route/consumer can never author a message as the agent.
   */
  async #emitAgentReply(params: AgentReplyParams) {
    const session = await this.#loadActiveSession(
      params.agentSessionId,
      params.tenantId,
    );

    const role: ChatMessageRole = params.kind === 'tool' ? 'tool' : 'assistant';

    // Enforce the per-session tool allow-list, fail-closed (S5 #1392, broadened
    // T2 #1391). A tool message carries its tool name in toolCallData.name (or
    // .tool); any call to a tool not on the session's whitelist is rejected.
    // The gate covers every tool-shaped message — `tool_call` AND `tool_result`
    // message types, the `tool` role, and any payload that carries toolCallData
    // — so a `tool_result` emitted with the default `assistant` kind and no
    // toolCallData can never render a tool bubble for a non-whitelisted tool.
    if (
      params.messageType === 'tool_call' ||
      params.messageType === 'tool_result' ||
      role === 'tool' ||
      params.toolCallData
    ) {
      const toolName = ChatService.#extractToolName(params.toolCallData);
      if (!toolName) {
        throw new Error('Tool call is missing a tool name');
      }
      if (!session.isToolAllowed(toolName)) {
        throw new Error(
          `Tool '${toolName}' is not allowed for this agent session (authorization denied)`,
        );
      }
    }

    // The author is the agent's resolved `bot` Profile uuid, never the
    // `agentId` slug: `senderProfileId` is a uuid column (#2995). Enrolment is
    // idempotent and repeated here so a session created before #2995 — whose
    // room enrolled the slug, not the profile — still satisfies #writeMessage's
    // membership check on its first agent turn after the upgrade.
    const agentProfileId = await this.#resolveAgentProfileId(session);
    await this.#enrollParticipant({
      tenantId: params.tenantId,
      roomId: session.chatRoomId as string,
      profileId: agentProfileId,
      role: 'member',
    });

    return this.#writeMessage({
      tenantId: params.tenantId,
      roomId: session.chatRoomId as string,
      senderProfileId: agentProfileId,
      content: params.content,
      role,
      messageType: params.messageType ?? 'text',
      threadId: params.threadId ?? null,
      agentSessionId: params.agentSessionId,
      replyToMessageId: params.replyToMessageId ?? null,
      toolCallData: params.toolCallData ?? null,
      ...(params.metadata ? { metadata: params.metadata } : {}),
    });
  }

  /**
   * Validate a SERVER-supplied agent authoring Profile (S5 #1392, #2995).
   *
   * `agentProfileId` selects the author of every later assistant message in the
   * session and is enrolled as a room member, so it is held to the same
   * standard as `actorProfileId`: it must resolve to a Profile that is VISIBLE
   * IN THIS TENANT (the model uses optional tenancy, so an untenanted profile
   * is legitimate and a profile owned by another tenant is not), and it must
   * not be the acting participant — an agent room has exactly two identities.
   *
   * The `bot` profile type is deliberately NOT required: a persona's
   * `actsAsProfileId` is an ordinary `crossPackageRef` to `Profile` with no
   * type constraint anywhere in the framework, and demanding one here would
   * reject the framework's own acting identities.
   */
  async #requireAgentProfile(
    agentProfileId: string,
    tenantId: string,
    actorProfileId: string,
  ): Promise<string> {
    if (agentProfileId === actorProfileId) {
      throw new Error(
        'agentProfileId must not be the acting participant (authorization denied)',
      );
    }
    const profile = await this.#profiles.get({ id: agentProfileId });
    if (!profile) {
      throw new Error(
        'agentProfileId does not resolve to a profile (authorization denied)',
      );
    }
    if (profile.tenantId !== null && profile.tenantId !== tenantId) {
      throw new Error(
        'agentProfileId belongs to another tenant (authorization denied)',
      );
    }
    return agentProfileId;
  }

  /**
   * Resolve the Profile uuid an agent session's agent authors as (#2995).
   *
   * `agentId` is an application slug; every authoring seam is a uuid column
   * referencing `Profile`, so the slug can never be the author. The agent's
   * `bot` Profile is resolved — created on first use, tenant-bound — through
   * the owning package's `resolveAgentProfile()` API.
   *
   * Sessions created before #2995 carry no `agentProfileId`. They are backfilled
   * lazily here, on the first agent turn after the upgrade, so an existing
   * conversation keeps working without an offline migration.
   *
   * One pre-#2995 cohort must be ADOPTED rather than resolved: the voice path
   * used to collapse a persona's `actsAsProfileId` into `agentId`, so those
   * sessions carry a real Profile uuid there — and on PostgreSQL those rows
   * committed, because the uuid cast succeeded. Minting a fresh `bot` profile
   * for them would change the author mid-conversation, permanently (the
   * no-re-point rule), and enrol a third identity in a two-seat room. When
   * `agentId` already names a Profile visible in this tenant that is not the
   * session participant, that Profile IS the author and is adopted as-is.
   */
  async #resolveAgentProfileId(session: AgentSession): Promise<string> {
    if (session.agentProfileId) return session.agentProfileId;

    const agentProfileId =
      (await this.#adoptLegacyAgentIdProfile(session)) ??
      (await resolveAgentProfileId(this.#profiles, {
        agentId: session.agentId,
        tenantId: session.tenantId,
      }));
    session.agentProfileId = agentProfileId;
    await session.save();
    return agentProfileId;
  }

  /**
   * Adopt a pre-#2995 session whose `agentId` is already a Profile uuid, or
   * return `null` when it is an ordinary agent slug.
   *
   * Held to the same standard as a caller-supplied `agentProfileId`: the
   * Profile must be visible in the session's tenant and must not be the session
   * participant, so an `agentId` that happens to collide with a human profile
   * cannot make that human the author.
   */
  async #adoptLegacyAgentIdProfile(
    session: AgentSession,
  ): Promise<string | null> {
    const candidate = session.agentId;
    if (!UUID_PATTERN.test(candidate)) return null;
    if (candidate === session.participantProfileId) return null;

    const profile = await this.#profiles.get({ id: candidate });
    if (!profile) return null;
    if (profile.tenantId !== null && profile.tenantId !== session.tenantId) {
      return null;
    }
    return candidate;
  }

  /** Load an active agent session by id, tenant-bound, or throw. */
  async #loadActiveSession(agentSessionId: string, tenantId: string) {
    const session = await this.#agentSessions.get({
      id: agentSessionId,
      tenantId,
    });
    if (!session) throw new Error('Agent session not found');
    if (!session.isActive()) throw new Error('Agent session is not active');
    if (!session.chatRoomId) throw new Error('Agent session has no chat room');
    return session;
  }

  /**
   * Read messages in a room, gated on the AUTHENTICATED CALLER's active
   * membership (S5 #1392).
   *
   * The acting identity is the server-supplied `actorProfileId` (the
   * authenticated principal the route injects), NOT a caller-controlled
   * `profileId`. Authorizing a supplied `profileId` would make a route a
   * confused deputy: any caller could read a room by smuggling some member's
   * profile id. Throws if `actorProfileId` is not an active participant of
   * `roomId`. `tenantId` is required so the membership gate is always
   * tenant-scoped.
   */
  async getRoomMessages(params: {
    roomId: string;
    actorProfileId: string;
    tenantId: string;
    limit?: number;
    before?: string;
    /**
     * Keep only these roles, in SQL, so `limit` counts them alone (#4458).
     * Omitted or empty reads every role.
     */
    roles?: readonly ChatMessageRole[];
  }) {
    await this.#requireActiveMembership(
      params.roomId,
      params.actorProfileId,
      params.tenantId,
    );
    return this.#messages.getByRoom(params.roomId, params.tenantId, {
      limit: params.limit,
      before: params.before,
      roles: params.roles,
    });
  }

  /**
   * Load a room only if the AUTHENTICATED CALLER is an active member (S5 #1392).
   *
   * The acting identity is the server-supplied `actorProfileId`, never a
   * caller-controlled `profileId` (confused-deputy avoidance — see
   * {@link ChatService.getRoomMessages}). Returns null when the room does not
   * exist; throws when the actor is not an active participant. `tenantId` is
   * required so the lookup and the membership gate are always tenant-scoped.
   */
  async getRoomForMember(
    roomId: string,
    actorProfileId: string,
    tenantId: string,
  ) {
    const room = await this.#rooms.get({ id: roomId, tenantId });
    if (!room) return null;
    await this.#requireActiveMembership(roomId, actorProfileId, tenantId);
    return room;
  }

  /**
   * Tenant-bound read of a single agent session (S5 #1392).
   *
   * The lookup ALWAYS binds `tenantId` (including the `null`/untenanted scope),
   * so a caller can never resolve a session belonging to another tenant by id.
   * Returns `null` when no session matches the id within the tenant. Replaces
   * direct `agentSessions.get(id)` reach-ins in package consumers; consumers
   * still apply their own ownership/context authorization on the returned row.
   */
  async getAgentSession(
    lookup: AgentSessionLookup,
  ): Promise<AgentSession | null> {
    const session = await this.#agentSessions.get({
      id: lookup.agentSessionId,
      tenantId: lookup.tenantId,
    });
    return session ?? null;
  }

  /**
   * Tenant-bound list of ACTIVE agent sessions for an (agent, participant) pair
   * (S5 #1392).
   *
   * Binds `tenantId` into the query so the result can never include a session
   * from another tenant. Replaces direct `agentSessions.list({ where })`
   * reach-ins; consumers apply their own per-session context authorization.
   */
  async findActiveAgentSessions(params: {
    tenantId: string | null;
    agentId: string;
    participantProfileId: string;
  }): Promise<AgentSession[]> {
    const sessions = await this.#agentSessions.list({
      where: {
        tenantId: params.tenantId,
        agentId: params.agentId,
        participantProfileId: params.participantProfileId,
        status: 'active',
      },
    });
    return sessions.filter((s) => s.isActive());
  }

  /**
   * Tenant-bound read of a single thread (S5 #1392).
   *
   * Binds `tenantId` into the lookup so a thread from another tenant can never
   * be resolved by id. Returns `null` when no thread matches within the tenant.
   * Replaces direct `threads.get(id)` reach-ins.
   */
  async getThread(lookup: ThreadLookup): Promise<ChatThread | null> {
    const thread = await this.#threads.get({
      id: lookup.threadId,
      tenantId: lookup.tenantId,
    });
    return thread ?? null;
  }

  /**
   * List a room's threads, gated on the caller's active membership (S5 #1392).
   *
   * Tenant- and membership-scoped: throws if `actorProfileId` is not an active
   * participant of `roomId`. Replaces direct `threads.list({ where: { roomId } })`
   * reach-ins that returned threads without a membership/tenant gate.
   */
  async listRoomThreads(params: {
    roomId: string;
    actorProfileId: string;
    tenantId: string;
  }): Promise<ChatThread[]> {
    await this.#requireActiveMembership(
      params.roomId,
      params.actorProfileId,
      params.tenantId,
    );
    return this.#threads.list({
      where: { tenantId: params.tenantId, roomId: params.roomId },
      orderBy: 'createdAt DESC',
    });
  }

  /**
   * Read messages within a thread, tenant- and membership-bound (S5 #1392).
   *
   * The thread is resolved tenant-bound; the caller must be an active member of
   * the thread's room. Messages are returned oldest-first (chronological).
   * Replaces direct `messages.list({ where: { threadId } })` reach-ins that
   * could read another tenant's/room's thread history by raw id.
   *
   * `roles` (non-empty) keeps only those roles, in SQL, so `limit` counts
   * them alone: a history builder passes the roles it replays and gets the
   * newest `limit` of those, however many tool rows sit between (#4458).
   * Omitted or empty reads every role.
   */
  /** Filter trusted agent provenance only; user metadata never changes visibility. */
  #isConversationMessage(message: ChatMessage): boolean {
    if (message.role !== 'assistant' && message.role !== 'tool') return true;
    const metadata = message.getMetadata();
    return !(
      metadata &&
      typeof metadata === 'object' &&
      (metadata.assistantInternalTurn === true ||
        (message.role === 'assistant' &&
          Object.hasOwn(metadata, 'workflowOutput')))
    );
  }

  async #listConversationMessages(
    options: NonNullable<Parameters<ChatMessageCollection['list']>[0]>,
  ): Promise<ChatMessage[]> {
    const visible: ChatMessage[] = [];
    const limit = resolveListLimit(options.limit, { defaultValue: 200 });
    const pageSize = 200;
    const seen = new Set<string>();
    for (let offset = 0; visible.length < limit; offset += pageSize) {
      const page = await this.#messages.list({
        ...options,
        limit: pageSize,
        offset,
      });
      for (const message of page) {
        if (seen.has(String(message.id))) continue;
        seen.add(String(message.id));
        if (this.#isConversationMessage(message)) visible.push(message);
        if (visible.length === limit) break;
      }
      if (page.length < pageSize) break;
    }
    return visible;
  }

  async getThreadMessages(params: {
    threadId: string;
    actorProfileId: string;
    tenantId: string;
    limit?: number;
    roles?: readonly ChatMessageRole[];
    /** Trusted presentation query only. Raw provider history remains the default. */
    visibility?: 'conversation';
  }): Promise<ChatMessage[]> {
    const thread = await this.#threads.get({
      id: params.threadId,
      tenantId: params.tenantId,
    });
    if (!thread) {
      throw new Error('Thread not found');
    }
    await this.#requireActiveMembership(
      thread.roomId,
      params.actorProfileId,
      params.tenantId,
    );
    const read =
      params.visibility === 'conversation'
        ? this.#listConversationMessages.bind(this)
        : this.#messages.list.bind(this.#messages);
    const messages = await read({
      where: {
        tenantId: params.tenantId,
        threadId: params.threadId,
        isDeleted: false,
        ...(params.roles?.length ? { role: [...params.roles] } : {}),
      },
      orderBy:
        params.visibility === 'conversation'
          ? ['created_at DESC', 'id DESC']
          : 'created_at DESC',
      limit: params.limit,
    });
    return messages.reverse();
  }

  /**
   * A stored message and the replies linked to it (`replyToMessageId`),
   * oldest first (#3368), or `null` when the message is not in the thread.
   * Tenant- and membership-bound like {@link ChatService.getThreadMessages}.
   * Replies are found by their link, not by position, so overlapping turns
   * in one thread never claim each other's replies.
   */
  async getThreadMessageReplies(params: {
    threadId: string;
    messageId: string;
    actorProfileId: string;
    tenantId: string;
    limit?: number;
    visibility?: 'conversation';
  }): Promise<{ message: ChatMessage; replies: ChatMessage[] } | null> {
    const thread = await this.#threads.get({
      id: params.threadId,
      tenantId: params.tenantId,
    });
    if (!thread) {
      throw new Error('Thread not found');
    }
    await this.#requireActiveMembership(
      thread.roomId,
      params.actorProfileId,
      params.tenantId,
    );
    const message = await this.#messages.get({
      id: params.messageId,
      threadId: params.threadId,
      tenantId: params.tenantId,
    });
    if (
      !message ||
      message.isDeleted ||
      (params.visibility === 'conversation' &&
        !this.#isConversationMessage(message))
    )
      return null;
    const read =
      params.visibility === 'conversation'
        ? this.#listConversationMessages.bind(this)
        : this.#messages.list.bind(this.#messages);
    const replies = await read({
      where: {
        tenantId: params.tenantId,
        threadId: params.threadId,
        replyToMessageId: params.messageId,
        isDeleted: false,
      },
      orderBy:
        params.visibility === 'conversation'
          ? ['created_at ASC', 'id ASC']
          : 'created_at ASC',
      limit: params.limit ?? 100,
    });
    return { message, replies };
  }

  /**
   * Record where the turn answering a client request stands, on the actor's
   * own user message (`metadata.turnOutcome`, #3368). Only the message's
   * author, still a member of its room, can record it.
   *
   * Transitions only move forward, per leg, and are compare-and-set on the
   * row's revision (a concurrent writer re-reads and is re-checked):
   * `unset → running → suspended(c) → running(resumedFrom c) → … →
   * completed | cancelled | failed`, plus `unset → suspended | terminal` for
   * a first leg whose earlier write was lost. A write from a leg that is not
   * the current one (its `resumedFrom` differs), a `running` that does not
   * consume the waiting continuation, or anything after a terminal outcome
   * is refused. Returns whether the write was applied.
   */
  async recordClientRequestOutcome(params: {
    tenantId: string;
    threadId: string;
    messageId: string;
    actorProfileId: string;
    outcome: ChatClientRequestOutcome;
    /** The continuation the writing leg consumed; `null` for the first leg. */
    resumedFrom?: string | null;
    /** The continuation a `suspended` turn now waits on. */
    continuationId?: string | null;
  }): Promise<boolean> {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const message = await this.#messages.get({
        id: params.messageId,
        threadId: params.threadId,
        tenantId: params.tenantId,
      });
      if (
        message?.role !== 'user' ||
        message.senderProfileId !== params.actorProfileId
      ) {
        throw new Error('Message not found');
      }
      await this.#requireActiveMembership(
        message.roomId,
        params.actorProfileId,
        params.tenantId,
      );
      const metadata = message.getMetadata();
      if (
        !ChatService.#outcomeTransitionAllowed(
          metadata,
          params.outcome,
          params.resumedFrom ?? null,
          params.continuationId ?? null,
        )
      ) {
        return false;
      }
      message.setMetadata({
        ...metadata,
        turnOutcome: params.outcome,
        turnSettledAt: new Date().toISOString(),
        // While running: the leg (continuation it consumed); while
        // suspended: the continuation it waits on.
        turnContinuationId:
          params.outcome === 'suspended'
            ? (params.continuationId ?? null)
            : (params.resumedFrom ?? null),
      });
      try {
        await message.save();
        return true;
      } catch (error) {
        if (
          (error as { code?: unknown })?.code !== 'RUNTIME_REVISION_CONFLICT'
        ) {
          throw error;
        }
        // Another writer moved it first: re-read and re-check.
      }
    }
    return false;
  }

  static #outcomeTransitionAllowed(
    metadata: Record<string, unknown>,
    next: ChatClientRequestOutcome,
    resumedFrom: string | null,
    continuationId: string | null,
  ): boolean {
    const current =
      typeof metadata.turnOutcome === 'string' ? metadata.turnOutcome : null;
    const recordedId =
      typeof metadata.turnContinuationId === 'string'
        ? metadata.turnContinuationId
        : null;
    if (
      current === 'completed' ||
      current === 'cancelled' ||
      current === 'failed'
    ) {
      return false;
    }
    if (next === 'running') {
      // A first leg starts from nothing; a resumed leg consumes exactly the
      // continuation the send is waiting on.
      return resumedFrom === null
        ? current === null
        : current === 'suspended' && recordedId === resumedFrom;
    }
    if (next === 'suspended' && !continuationId) return false;
    // suspended or terminal: written by the leg that is running now.
    if (current === 'running') return recordedId === resumedFrom;
    return current === null && resumedFrom === null;
  }

  /**
   * Update the per-session agent configuration (allowedTools / systemPrompt),
   * restricted to the session owner — the room owner participant (S5 #1392).
   *
   * Tool whitelist and system prompt govern what the agent may do, so only the
   * owning participant (not arbitrary tenant members or the agent itself) may
   * mutate them.
   */
  async updateAgentSessionConfig(params: {
    agentSessionId: string;
    actorProfileId: string;
    tenantId: string | null;
    allowedTools?: string[];
    systemPrompt?: string;
  }) {
    // `tenantId` is mandatory and ALWAYS bound into the lookup (S5 #1392).
    // AgentSession tenancy is optional, so `null` is the explicit "no tenant"
    // scope — never "any tenant". This prevents mutating allowedTools /
    // systemPrompt on a session belonging to another tenant via an unbound get.
    const session = await this.#agentSessions.get({
      id: params.agentSessionId,
      tenantId: params.tenantId,
    });
    if (!session) throw new Error('Agent session not found');

    const isOwner = params.actorProfileId === session.participantProfileId;
    if (!isOwner) {
      throw new Error(
        'Only the session owner may update agent session configuration (authorization denied)',
      );
    }

    if (params.allowedTools !== undefined) {
      session.setAllowedTools(params.allowedTools);
    }
    if (params.systemPrompt !== undefined) {
      session.systemPrompt = params.systemPrompt;
    }
    await session.save();
    return session;
  }

  /** Throw unless the profile is an active participant of the room. */
  async #requireActiveMembership(
    roomId: string,
    profileId: string,
    tenantId: string,
  ): Promise<void> {
    const isMember = await this.#participants.isActiveMember(
      roomId,
      profileId,
      tenantId,
    );
    if (!isMember) {
      throw new Error(
        'Caller is not an active member of the room (authorization denied)',
      );
    }
  }

  /** Throw unless the profile is an active owner/admin of the room. */
  async #requireRoomAdmin(
    roomId: string,
    profileId: string,
    tenantId: string,
  ): Promise<void> {
    const actor = await this.#participants.findActiveMembership(
      roomId,
      profileId,
      tenantId,
    );
    if (!actor?.isAdmin()) {
      throw new Error(
        'Caller must be a room owner/admin (authorization denied)',
      );
    }
  }

  /** Extract a tool name from tool-call payload data, if present. */
  static #extractToolName(
    data: Record<string, unknown> | null | undefined,
  ): string | null {
    if (!data || typeof data !== 'object') return null;
    const candidate =
      (data.name as unknown) ??
      (data.tool as unknown) ??
      (data.toolName as unknown);
    return typeof candidate === 'string' && candidate.length > 0
      ? candidate
      : null;
  }

  /**
   * Symbol-keyed bridge to the `private` {@link ChatService.emitAgentReply} for
   * the module-local {@link sendAgentReply} function (S5 #1392). A static member
   * may reach a private instance member of its own class, so this is the
   * sanctioned "friend" access without widening the public instance surface.
   *
   * Keyed on the module-private {@link RUN_AGENT_REPLY} symbol — NOT a named
   * static — so it does not appear on the `ChatService` type, is not enumerable,
   * and is callable only by code holding the (non-exported) symbol. This is the
   * sole path the agent-runtime bridge uses to author a message as the agent.
   */
  static [RUN_AGENT_REPLY](
    service: AgentReplyService,
    params: AgentReplyParams,
  ) {
    // The structural param lets this bridge be called across pnpm
    // module-instance boundaries (src vs dist). Any real instance is a
    // ChatService, so reaching the private `emitAgentReply` here is safe.
    return (service as ChatService).#emitAgentReply(params);
  }
}

/**
 * Structural ChatService surface accepted by {@link sendAgentReply}. The chat
 * collections are `#private`, so they cannot appear in a `Pick`; this opaque
 * marker type keeps the agent-runtime bridge callable across module-instance
 * boundaries (in a pnpm workspace a consumer's `ChatService` type may resolve to
 * the package source while this function resolves to dist) without naming any
 * private member. Any real ChatService instance satisfies it.
 */
export type AgentReplyService = Pick<ChatService, 'initialize'>;

/**
 * Internal agent-runtime entry point: emit an ASSISTANT/TOOL message authored
 * as the session's agent (S5 #1392).
 *
 * NOT re-exported from `src/index.ts`. Only in-process, trusted agent-runtime
 * code that imports this module path directly can author messages as the agent;
 * route handlers and package consumers (which import from the package index)
 * cannot. The author is always the session's resolved agent Profile
 * (`session.agentProfileId`), never a caller-supplied
 * sender/role, and tool calls are gated fail-closed against `allowedTools`.
 *
 * Because this lives in the same module as {@link ChatService}, reaching the
 * symbol-keyed bridge (and through it the `private` method) is the owning
 * module's sanctioned "friend" access, not an external private reach-in.
 */
export function sendAgentReply(
  service: AgentReplyService,
  params: AgentReplyParams,
) {
  return ChatService[RUN_AGENT_REPLY](service, params);
}
