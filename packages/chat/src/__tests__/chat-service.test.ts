/**
 * ChatService orchestration layer tests
 */

import { existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getTestDatabase } from '@happyvertical/smrt-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentSession } from '../models/AgentSession.js';
import { ChatService, sendAgentReply } from '../services/ChatService.js';
import {
  getRawChatCollections,
  type RawChatCollections,
} from './raw-collections.js';

describe('ChatService', () => {
  let dbPath: string;
  let chat: ChatService;
  // Raw collections are #private on ChatService; tests resolve them from the
  // registry to assert persisted state at the data layer (S5 #1392).
  let raw: RawChatCollections;

  beforeEach(async () => {
    dbPath = join(tmpdir(), `smrt-chat-service-test-${Date.now()}.db`);
    const options = { db: { type: 'sqlite' as const, url: dbPath } };
    chat = await ChatService.create(options);
    raw = await getRawChatCollections(options);
  });

  afterEach(() => {
    if (existsSync(dbPath)) {
      try {
        rmSync(dbPath, { force: true });
      } catch {
        // Ignore cleanup errors
      }
    }
  });

  describe('Room Management', () => {
    it('should work when attached to an existing fresh database after explicit schema preparation', async () => {
      const sharedDb = await getTestDatabase({ classes: [] });

      try {
        await getTestDatabase({ db: sharedDb });
        const sharedOptions = { db: sharedDb };
        const sharedChat = await ChatService.create(sharedOptions);
        const sharedRaw = await getRawChatCollections(sharedOptions);
        const room = await sharedChat.createRoom({
          tenantId: 'tenant-1',
          name: 'Bootstrap',
          roomType: 'public',
          actorProfileId: 'profile-1',
        });

        expect(room.id).toBeDefined();

        const rooms = await sharedRaw.rooms.list({
          where: { tenantId: 'tenant-1' },
        });
        expect(rooms).toHaveLength(1);
      } finally {
        if (typeof sharedDb.close === 'function') {
          await sharedDb.close();
        }
      }
    });

    it('should create a room and add creator as owner', async () => {
      const room = await chat.createRoom({
        tenantId: 'tenant-1',
        name: 'General',
        roomType: 'public',
        actorProfileId: 'profile-1',
      });

      expect(room.name).toBe('General');
      expect(room.roomType).toBe('public');

      // Creator should be added as owner participant
      const membership = await raw.participants.findMembership(
        room.id as string,
        'profile-1',
        'tenant-1',
      );
      expect(membership).toBeDefined();
      expect(membership?.role).toBe('owner');
    });

    it('should create room with description and topic', async () => {
      const room = await chat.createRoom({
        tenantId: 'tenant-1',
        name: 'Engineering',
        roomType: 'private',
        actorProfileId: 'profile-1',
        description: 'Engineering team discussion',
        topic: 'Sprint 42',
      });

      expect(room.description).toBe('Engineering team discussion');
      expect(room.topic).toBe('Sprint 42');
    });
  });

  describe('Messaging', () => {
    it('should send a message and update room timestamps', async () => {
      const room = await chat.createRoom({
        tenantId: 'tenant-1',
        name: 'Test Room',
        roomType: 'public',
        actorProfileId: 'profile-1',
      });

      const message = await chat.sendMessage({
        tenantId: 'tenant-1',
        roomId: room.id as string,
        actorProfileId: 'profile-1',
        content: 'Hello, world!',
      });

      expect(message.content).toBe('Hello, world!');
      expect(message.messageType).toBe('text');
      expect(message.role).toBe('user');

      // Room's lastMessageAt should be updated
      const updatedRoom = await raw.rooms.get({ id: room.id });
      expect(updatedRoom?.lastMessageAt).toBeDefined();
    });

    it('should send threaded messages and update thread stats', async () => {
      const room = await chat.createRoom({
        tenantId: 'tenant-1',
        name: 'Test Room',
        roomType: 'public',
        actorProfileId: 'profile-1',
      });

      // Send root message
      const rootMsg = await chat.sendMessage({
        tenantId: 'tenant-1',
        roomId: room.id as string,
        actorProfileId: 'profile-1',
        content: 'Root message',
      });

      // Start a thread (owner is an active member of the room)
      const thread = await chat.startThread({
        tenantId: 'tenant-1',
        roomId: room.id as string,
        actorProfileId: 'profile-1',
        rootMessageId: rootMsg.id as string,
        title: 'Discussion',
      });

      expect(thread.messageCount).toBe(0);

      // profile-2 must be an active member to send (room-membership authz);
      // the room owner (profile-1) adds them.
      await chat.addParticipant({
        tenantId: 'tenant-1',
        roomId: room.id as string,
        actorProfileId: 'profile-1',
        profileId: 'profile-2',
      });

      // Send message in thread
      await chat.sendMessage({
        tenantId: 'tenant-1',
        roomId: room.id as string,
        actorProfileId: 'profile-2',
        content: 'Thread reply',
        threadId: thread.id as string,
      });

      // Thread stats should be updated
      const updatedThread = await raw.threads.get({ id: thread.id });
      expect(updatedThread?.messageCount).toBe(1);
      expect(updatedThread?.lastMessageAt).toBeDefined();
    });

    // Regression (S5 #1392): a rootless thread must persist rootMessageId as
    // NULL, never an empty string. `''` is a valid TEXT value on SQLite but is
    // rejected by native-`uuid` FK columns (Postgres/DuckDB), so the previous
    // `rootMessageId: ''` default would break those backends.
    it('startThread with no root persists rootMessageId as null (no empty FK)', async () => {
      const room = await chat.createRoom({
        tenantId: 'tenant-1',
        name: 'Rootless Thread Room',
        roomType: 'agent',
        actorProfileId: 'profile-1',
      });

      const thread = await chat.startThread({
        tenantId: 'tenant-1',
        roomId: room.id as string,
        actorProfileId: 'profile-1',
        title: 'Editor session',
      });

      expect(thread.rootMessageId).toBeNull();

      // Re-read from the data layer to confirm what was actually persisted.
      const persisted = await raw.threads.get({
        id: thread.id,
        tenantId: 'tenant-1',
      });
      expect(persisted?.rootMessageId).toBeNull();
      expect(persisted?.rootMessageId).not.toBe('');
    });
  });

  // Regression (S5 #1392): getRoomMessages threads tenantId through to the
  // underlying read. A foreign-tenant message row that shares this room's id
  // must never appear in the result, even though membership is also gated.
  describe('Tenant-bound room reads', () => {
    it('getRoomMessages excludes a foreign-tenant message sharing the same room id', async () => {
      const room = await chat.createRoom({
        tenantId: 'tenant-a',
        name: 'A room',
        roomType: 'public',
        actorProfileId: 'profile-a',
      });
      const roomId = room.id as string;

      await chat.sendMessage({
        tenantId: 'tenant-a',
        roomId,
        actorProfileId: 'profile-a',
        content: 'A secret',
      });

      // Inject a message row from ANOTHER tenant that reuses this room id (the
      // roomId column is not tenant-unique). A roomId-only read would surface
      // it; the tenant-bound read must not.
      await raw.messages.create({
        tenantId: 'tenant-b',
        roomId,
        senderProfileId: 'profile-b',
        content: 'B secret',
        role: 'user',
        messageType: 'text',
      });

      const aMessages = await chat.getRoomMessages({
        roomId,
        actorProfileId: 'profile-a',
        tenantId: 'tenant-a',
      });
      expect(aMessages).toHaveLength(1);
      expect(aMessages[0].content).toBe('A secret');
      expect(aMessages.some((m) => m.content === 'B secret')).toBe(false);
    });
  });

  // #4458: a history builder passes the roles it replays, so `limit` counts
  // those rows alone and persisted tool rows never take a slot.
  describe('Role-filtered message reads', () => {
    async function seed(roles: Array<'user' | 'assistant' | 'tool'>) {
      const room = await chat.createRoom({
        tenantId: 'tenant-1',
        name: 'History Room',
        roomType: 'agent',
        actorProfileId: 'profile-1',
      });
      const thread = await chat.startThread({
        tenantId: 'tenant-1',
        roomId: room.id as string,
        actorProfileId: 'profile-1',
        title: 'History',
      });
      const base = Date.UTC(2026, 0, 1);
      for (const [index, role] of roles.entries()) {
        for (const threadId of [thread.id as string, null]) {
          const row = await raw.messages.create({
            tenantId: 'tenant-1',
            roomId: room.id as string,
            threadId,
            senderProfileId: 'profile-1',
            content: `${role}-${index}`,
            role,
            messageType: role === 'tool' ? 'tool_result' : 'text',
            created_at: new Date(base + index * 1000),
          });
          await row.save();
        }
      }
      return { roomId: room.id as string, threadId: thread.id as string };
    }

    it('counts only the requested roles, however many tool rows sit between', async () => {
      // u, 200 tool rows, a, u, 200 tool rows, a.
      const tools = Array.from({ length: 200 }, () => 'tool' as const);
      const { roomId, threadId } = await seed([
        'user',
        ...tools,
        'assistant',
        'user',
        ...tools,
        'assistant',
      ]);
      const roles = ['user', 'assistant'] as const;
      const thread = await chat.getThreadMessages({
        threadId,
        actorProfileId: 'profile-1',
        tenantId: 'tenant-1',
        limit: 3,
        roles,
      });
      // The scan is bounded by `limit`: exactly 3 rows, oldest first.
      expect(thread.map((m) => m.content)).toEqual([
        'assistant-201',
        'user-202',
        'assistant-403',
      ]);
      const room = await chat.getRoomMessages({
        roomId,
        actorProfileId: 'profile-1',
        tenantId: 'tenant-1',
        limit: 3,
        roles,
      });
      expect(room.map((m) => m.content)).toEqual([
        'assistant-403',
        'user-202',
        'assistant-201',
      ]);
    });

    it('reads every role when roles is omitted or empty (unchanged)', async () => {
      const { threadId } = await seed(['user', 'tool', 'assistant']);
      for (const roles of [undefined, []]) {
        const messages = await chat.getThreadMessages({
          threadId,
          actorProfileId: 'profile-1',
          tenantId: 'tenant-1',
          limit: 2,
          roles,
        });
        expect(messages.map((m) => m.content)).toEqual([
          'tool-1',
          'assistant-2',
        ]);
      }
    });
  });

  describe('Participants', () => {
    it('should add a participant to a room', async () => {
      const room = await chat.createRoom({
        tenantId: 'tenant-1',
        name: 'Test Room',
        roomType: 'public',
        actorProfileId: 'profile-1',
      });

      const participant = await chat.addParticipant({
        tenantId: 'tenant-1',
        roomId: room.id as string,
        actorProfileId: 'profile-1',
        profileId: 'profile-2',
      });

      expect(participant.profileId).toBe('profile-2');
      expect(participant.role).toBe('member');
    });

    it('should be idempotent when adding existing active participant', async () => {
      const room = await chat.createRoom({
        tenantId: 'tenant-1',
        name: 'Test Room',
        roomType: 'public',
        actorProfileId: 'profile-1',
      });

      const p1 = await chat.addParticipant({
        tenantId: 'tenant-1',
        roomId: room.id as string,
        actorProfileId: 'profile-1',
        profileId: 'profile-2',
      });

      const p2 = await chat.addParticipant({
        tenantId: 'tenant-1',
        roomId: room.id as string,
        actorProfileId: 'profile-1',
        profileId: 'profile-2',
      });

      expect(p2.id).toBe(p1.id);
    });
  });

  describe('Direct Messages', () => {
    it('should get or create a DM room', async () => {
      const room = await chat.getOrCreateDM({
        tenantId: 'tenant-1',
        actorProfileId: 'profile-a',
        profileId1: 'profile-a',
        profileId2: 'profile-b',
      });

      expect(room.roomType).toBe('dm');

      // Both profiles should be participants
      const membership1 = await raw.participants.findMembership(
        room.id as string,
        'profile-a',
        'tenant-1',
      );
      const membership2 = await raw.participants.findMembership(
        room.id as string,
        'profile-b',
        'tenant-1',
      );
      expect(membership1).toBeDefined();
      expect(membership2).toBeDefined();
    });

    it('should return same DM room on repeated calls', async () => {
      const room1 = await chat.getOrCreateDM({
        tenantId: 'tenant-1',
        actorProfileId: 'profile-a',
        profileId1: 'profile-a',
        profileId2: 'profile-b',
      });

      const room2 = await chat.getOrCreateDM({
        tenantId: 'tenant-1',
        actorProfileId: 'profile-b',
        profileId1: 'profile-a',
        profileId2: 'profile-b',
      });

      expect(room2.id).toBe(room1.id);
    });
  });

  describe('Agent Sessions', () => {
    it('should create an agent session with linked room', async () => {
      const { session, room } = await chat.createAgentSession({
        tenantId: 'tenant-1',
        agentId: 'agent-1',
        actorProfileId: 'profile-1',
        allowedTools: ['search', 'calculate'],
        systemPrompt: 'You are a helpful assistant',
      });

      expect(session.agentId).toBe('agent-1');
      expect(session.getAllowedTools()).toEqual(['search', 'calculate']);
      expect(session.systemPrompt).toBe('You are a helpful assistant');
      expect(session.chatRoomId).toBe(room.id);

      expect(room.roomType).toBe('agent');

      // Profile should be a participant in the room
      const membership = await raw.participants.findMembership(
        room.id as string,
        'profile-1',
        'tenant-1',
      );
      expect(membership).toBeDefined();
      expect(membership?.role).toBe('owner');
    });

    it('should return existing session when called twice', async () => {
      const result1 = await chat.createAgentSession({
        tenantId: 'tenant-1',
        agentId: 'agent-1',
        actorProfileId: 'profile-1',
      });

      const result2 = await chat.createAgentSession({
        tenantId: 'tenant-1',
        agentId: 'agent-1',
        actorProfileId: 'profile-1',
      });

      // Should return the same session and room (no orphaned rooms)
      expect(result2.session.id).toBe(result1.session.id);
      expect(result2.room.id).toBe(result1.room.id);

      // Verify only one agent room was created
      const agentRooms = await raw.rooms.findAgentRooms();
      expect(agentRooms).toHaveLength(1);
    });

    // Regression (S5 #1392): a sessionKey scopes session identity to a subject.
    // Two distinct keys under the same agent/profile/tenant must NOT collapse
    // onto one session/room — otherwise a request about subject B would reuse
    // (and rewrite) subject A's session and surface A's room/threads.
    it('creates distinct sessions/rooms for distinct sessionKeys', async () => {
      const a = await chat.createAgentSession({
        tenantId: 'tenant-1',
        agentId: 'content_editor',
        actorProfileId: 'profile-1',
        sessionKey: 'content:A',
      });
      const b = await chat.createAgentSession({
        tenantId: 'tenant-1',
        agentId: 'content_editor',
        actorProfileId: 'profile-1',
        sessionKey: 'content:B',
      });

      expect(b.session.id).not.toBe(a.session.id);
      expect(b.room.id).not.toBe(a.room.id);
      expect(a.session.getSessionKey()).toBe('content:A');
      expect(b.session.getSessionKey()).toBe('content:B');

      // Re-requesting subject A returns A's original session/room, never B's.
      const aAgain = await chat.createAgentSession({
        tenantId: 'tenant-1',
        agentId: 'content_editor',
        actorProfileId: 'profile-1',
        sessionKey: 'content:A',
      });
      expect(aAgain.session.id).toBe(a.session.id);
      expect(aAgain.room.id).toBe(a.room.id);

      // Two keyed subjects => two distinct agent rooms.
      const agentRooms = await raw.rooms.findAgentRooms();
      expect(agentRooms).toHaveLength(2);
    });

    // Regression (S5 #1392): a keyed create must not reuse a keyless (legacy)
    // session for the same agent/profile/tenant — distinct subject, distinct
    // session.
    it('does not reuse a keyless session for a keyed create', async () => {
      const keyless = await chat.createAgentSession({
        tenantId: 'tenant-1',
        agentId: 'content_editor',
        actorProfileId: 'profile-1',
      });
      const keyed = await chat.createAgentSession({
        tenantId: 'tenant-1',
        agentId: 'content_editor',
        actorProfileId: 'profile-1',
        sessionKey: 'content:A',
      });

      expect(keyed.session.id).not.toBe(keyless.session.id);
      expect(keyless.session.getSessionKey()).toBeNull();
      expect(keyed.session.getSessionKey()).toBe('content:A');
    });

    it('should send messages within an agent session', async () => {
      const { session, room } = await chat.createAgentSession({
        tenantId: 'tenant-1',
        agentId: 'agent-1',
        actorProfileId: 'profile-1',
      });

      // User sends a message
      const userMsg = await chat.sendAgentUserMessage({
        tenantId: 'tenant-1',
        agentSessionId: session.id as string,
        actorProfileId: 'profile-1',
        content: 'What is the weather?',
      });

      expect(userMsg.roomId).toBe(room.id);
      expect(userMsg.agentSessionId).toBe(session.id);
      expect(userMsg.role).toBe('user');

      // Agent responds (internal reply path, authored as the agent)
      const agentMsg = await sendAgentReply(chat, {
        tenantId: 'tenant-1',
        agentSessionId: session.id as string,
        content: 'The weather is sunny.',
        kind: 'assistant',
      });

      expect(agentMsg.role).toBe('assistant');
      // The agent authors as its resolved `bot` Profile, never as the
      // `agentId` slug (#2995). `senderProfileId` is a uuid column on
      // PostgreSQL, so the slug cannot be an author there; SQLite would
      // silently accept it, hence this explicit assertion.
      expect(agentMsg.senderProfileId).not.toBe('agent-1');
      expect(agentMsg.senderProfileId).toBe(session.agentProfileId);
      expect(session.agentProfileId).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu,
      );

      // The agent is enrolled in the room under that profile, not the slug.
      const agentMembership = await raw.participants.findMembership(
        room.id as string,
        session.agentProfileId as string,
        'tenant-1',
      );
      expect(agentMembership?.status).toBe('active');
    });

    it('should reject messages to closed sessions', async () => {
      const { session } = await chat.createAgentSession({
        tenantId: 'tenant-1',
        agentId: 'agent-1',
        actorProfileId: 'profile-1',
      });

      await session.close();

      await expect(
        chat.sendAgentUserMessage({
          tenantId: 'tenant-1',
          agentSessionId: session.id as string,
          actorProfileId: 'profile-1',
          content: 'Hello',
        }),
      ).rejects.toThrow('Agent session is not active');
    });

    it('should create session with max limits', async () => {
      const { session } = await chat.createAgentSession({
        tenantId: 'tenant-1',
        agentId: 'agent-1',
        actorProfileId: 'profile-1',
        maxTokens: 10000,
        maxMessages: 20,
      });

      expect(session.maxTokens).toBe(10000);
      expect(session.maxMessages).toBe(20);
    });

    it('creates distinct sessions when createNew is true and stores room title + sessionContext safely', async () => {
      const first = await chat.createAgentSession({
        tenantId: 'tenant-1',
        agentId: 'content_editor',
        actorProfileId: 'profile-1',
        sessionKey: 'lead:lead-1',
        title: 'Lead review #1',
        sessionContext: { sectionId: 'sales', parentId: 'lead-1' },
      });
      const second = await chat.createAgentSession({
        tenantId: 'tenant-1',
        agentId: 'content_editor',
        actorProfileId: 'profile-1',
        sessionKey: 'lead:lead-1',
        createNew: true,
        title: 'Lead follow-up #2',
        sessionContext: { sectionId: 'sales', parentId: 'lead-1' },
      });

      expect(second.session.id).not.toBe(first.session.id);
      expect(second.room.id).not.toBe(first.room.id);
      expect(first.room.name).toBe('Lead review #1');
      expect(second.room.name).toBe('Lead follow-up #2');
      expect(second.session.getSessionKey()).toBe('lead:lead-1');
      expect(second.session.getSessionContext()).toMatchObject({
        sectionId: 'sales',
        parentId: 'lead-1',
      });
    });

    it('strips caller-supplied __sessionKey from sessionContext across omitted, null, and conflicting sessionKey values', async () => {
      const omitted = await chat.createAgentSession({
        tenantId: 'tenant-1',
        agentId: 'content_editor',
        actorProfileId: 'profile-1',
        createNew: true,
        sessionContext: {
          __sessionKey: 'spoofed-omitted',
          sectionId: 'sales',
        },
      });
      expect(omitted.session.getSessionKey()).toBeNull();
      expect(omitted.session.getSessionContext()).toEqual({
        sectionId: 'sales',
      });

      const nulled = await chat.createAgentSession({
        tenantId: 'tenant-1',
        agentId: 'content_editor',
        actorProfileId: 'profile-1',
        sessionKey: null,
        createNew: true,
        sessionContext: {
          __sessionKey: 'spoofed-null',
          sectionId: 'support',
        },
      });
      expect(nulled.session.getSessionKey()).toBeNull();
      expect(nulled.session.getSessionContext()).toEqual({
        sectionId: 'support',
      });

      const conflicting = await chat.createAgentSession({
        tenantId: 'tenant-1',
        agentId: 'content_editor',
        actorProfileId: 'profile-1',
        sessionKey: 'authoritative-key',
        createNew: true,
        sessionContext: {
          __sessionKey: 'spoofed-conflict',
          parentId: 'rec-42',
        },
      });
      expect(conflicting.session.getSessionKey()).toBe('authoritative-key');
      expect(conflicting.session.getSessionContext()).toEqual({
        __sessionKey: 'authoritative-key',
        parentId: 'rec-42',
      });
    });

    it('isolates transaction-local collections during startScopedAgentThread, reloads post-commit models, and protects __sessionKey', async () => {
      const { session: baseSession } = await chat.createAgentSession({
        tenantId: 'tenant-1',
        agentId: 'content_editor',
        actorProfileId: 'profile-1',
        sessionKey: 'fixed-session-key',
      });
      const roomId = baseSession.chatRoomId;
      if (!roomId) throw new Error('Expected chatRoomId on baseSession');

      // 1) Protected __sessionKey + live-db models can save post-commit with zero post-commit DB reads.
      const origUpdate = AgentSession.prototype.updateSessionContext;
      let afterScopeSave = false;
      const postCommitGetSpy = vi
        .spyOn(Object.getPrototypeOf(raw.threads), 'get')
        .mockImplementation(async function (this: unknown, ...args: unknown[]) {
          if (afterScopeSave) {
            throw new Error('Post-commit read outage');
          }
          const baseGet = Object.getPrototypeOf(
            Object.getPrototypeOf(raw.threads),
          ).get;
          return await baseGet.apply(this, args);
        });
      const scopeSpy = vi
        .spyOn(AgentSession.prototype, 'updateSessionContext')
        .mockImplementation(async function (
          this: AgentSession,
          updates: Record<string, unknown>,
        ) {
          const res = await origUpdate.call(this, updates);
          afterScopeSave = true;
          return res;
        });
      let committedSession: Awaited<
        ReturnType<typeof chat.startScopedAgentThread>
      >['session'];
      let committedThread: Awaited<
        ReturnType<typeof chat.startScopedAgentThread>
      >['thread'];
      try {
        const result = await chat.startScopedAgentThread({
          tenantId: 'tenant-1',
          agentId: 'content_editor',
          actorProfileId: 'profile-1',
          sessionKey: 'fixed-session-key',
          title: 'Scoped Atomic Thread',
          contextUpdater: () => ({
            [AgentSession.SESSION_KEY_CONTEXT_FIELD]: 'hijacked-key',
            scopeMarker: 'v1',
          }),
        });
        committedSession = result.session;
        committedThread = result.thread;
      } finally {
        scopeSpy.mockRestore();
        postCommitGetSpy.mockRestore();
      }
      expect(committedSession.getSessionKey()).toBe('fixed-session-key');
      expect(committedSession.getSessionContext()).toMatchObject({
        [AgentSession.SESSION_KEY_CONTEXT_FIELD]: 'fixed-session-key',
        scopeMarker: 'v1',
      });
      const lookedUp = await chat.findActiveAgentSessions({
        tenantId: 'tenant-1',
        agentId: 'content_editor',
        participantProfileId: 'profile-1',
      });
      expect(
        lookedUp.some((s) => s.getSessionKey() === 'fixed-session-key'),
      ).toBe(true);

      // Verify returned models are bound to live root DB (not ended tx).
      await committedSession.updateSessionContext({ postCommitWrite: true });
      committedThread.title = 'Scoped Atomic Thread Updated';
      await committedThread.save();
      const reloadedThread = await chat.getThread({
        threadId: String(committedThread.id),
        tenantId: 'tenant-1',
      });
      expect(reloadedThread?.title).toBe('Scoped Atomic Thread Updated');

      // 2) Concurrent startThread on the same ChatService overlapping a failing scoped rollback stays committed.
      let releaseScopedFail!: () => void;
      let signalInTx!: () => void;
      const enteredTx = new Promise<void>((resolve) => {
        signalInTx = resolve;
      });
      const gateScopedFail = new Promise<void>((resolve) => {
        releaseScopedFail = resolve;
      });
      const failSpy = vi
        .spyOn(AgentSession.prototype, 'updateSessionContext')
        .mockImplementationOnce(async () => {
          signalInTx();
          await gateScopedFail;
          throw new Error('Abort scoped tx');
        });
      let failingResult: unknown;
      try {
        const failingScopedPromise = chat
          .startScopedAgentThread({
            tenantId: 'tenant-1',
            agentId: 'content_editor',
            actorProfileId: 'profile-1',
            sessionKey: 'fixed-session-key',
            title: 'Will Roll Back',
            contextUpdater: () => ({ triggerRollback: true }),
          })
          .catch(() => 'rolled-back');

        await enteredTx;
        const independentStartPromise = chat.startThread({
          tenantId: 'tenant-1',
          roomId,
          actorProfileId: 'profile-1',
          title: 'Independent Concurrent Thread',
        });
        // Give concurrent startThread a tick to run while scoped tx is open, then fail/rollback scoped tx.
        await new Promise((r) => setTimeout(r, 20));
        releaseScopedFail();
        const [indepThread, rolledBack] = await Promise.all([
          independentStartPromise,
          failingScopedPromise,
        ]);
        failingResult = rolledBack;
        expect(failingResult).toBe('rolled-back');

        const roomThreads = await chat.listRoomThreads({
          roomId,
          actorProfileId: 'profile-1',
          tenantId: 'tenant-1',
        });
        expect(roomThreads.some((t) => t.id === indepThread.id)).toBe(true);
        expect(roomThreads.some((t) => t.title === 'Will Roll Back')).toBe(
          false,
        );
      } finally {
        failSpy.mockRestore();
      }
    });
  });
});
