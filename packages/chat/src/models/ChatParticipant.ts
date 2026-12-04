import {
  crossPackageRef,
  field,
  foreignKey,
  SmrtObject,
  smrt,
} from '@happyvertical/smrt-core';
import { TenantScoped, tenantId } from '@happyvertical/smrt-tenancy';
import type {
  ChatParticipantOptions,
  ChatParticipantRole,
  ChatParticipantStatus,
  OnlineStatus,
} from '../types.js';

/**
 * Room membership row. Internal model — membership must be established and
 * mutated only through the membership/owner-checked {@link ChatService}
 * (S5 #1392). The generated CRUD surface is read-only (`get`/`list`);
 * `create`/`update`/`delete` are NOT generated, otherwise an authenticated
 * caller could POST a ChatParticipant to forge their own membership of any room
 * (privilege escalation) and bypass every downstream membership check.
 */
@TenantScoped({ mode: 'required' })
@smrt({
  tableName: 'chat_participants',
  api: { include: ['list', 'get'] },
  mcp: { include: ['list', 'get'] },
  cli: { skipApiCheck: true },
})
export class ChatParticipant extends SmrtObject {
  @tenantId()
  tenantId: string = '';

  @foreignKey('ChatRoom', { required: true, requiredFor: 'identity' })
  @field({
    description: 'The room to which this membership belongs.',
    descriptionKey: 'chat.fields.ChatParticipant.roomId.description',
  })
  roomId: string = '';
  @crossPackageRef('@happyvertical/smrt-profiles:Profile', {
    required: true,
    requiredFor: 'identity',
  })
  @field({
    description: 'The person or assistant participating in the room.',
    descriptionKey: 'chat.fields.ChatParticipant.profileId.description',
  })
  profileId: string = '';
  @field({
    required: true,
    description:
      'The member role that determines what they can do in the room.',
    descriptionKey: 'chat.fields.ChatParticipant.role.description',
  })
  role: ChatParticipantRole = 'member';
  @field({
    required: true,
    description:
      'Whether this member is active, has left, was removed, or is banned.',
    descriptionKey: 'chat.fields.ChatParticipant.status.description',
  })
  status: ChatParticipantStatus = 'active';
  @field({
    required: true,
    description:
      'The availability shown for this member, such as online or away.',
    descriptionKey: 'chat.fields.ChatParticipant.onlineStatus.description',
  })
  onlineStatus: OnlineStatus = 'offline';
  @foreignKey('ChatMessage')
  @field({
    description: 'The most recent message this member has read.',
    descriptionKey: 'chat.fields.ChatParticipant.lastReadMessageId.description',
  })
  lastReadMessageId: string | null = null;
  @field({
    description: 'When this member was last seen in the conversation.',
    descriptionKey: 'chat.fields.ChatParticipant.lastSeenAt.description',
  })
  lastSeenAt: Date | null = null;
  @field({
    description: 'When this member joined the room.',
    descriptionKey: 'chat.fields.ChatParticipant.joinedAt.description',
  })
  joinedAt: Date | null = null;
  @field({
    description: 'The display name this member uses within the room.',
    descriptionKey: 'chat.fields.ChatParticipant.nickname.description',
  })
  nickname: string = '';
  @field({
    description:
      'Whether notifications for this room are muted for this member.',
    descriptionKey: 'chat.fields.ChatParticipant.isMuted.description',
  })
  isMuted: boolean = false;
  @field({
    description: 'Whether this room is pinned for this member.',
    descriptionKey: 'chat.fields.ChatParticipant.isPinned.description',
  })
  isPinned: boolean = false;

  constructor(options: ChatParticipantOptions = {}) {
    super(options);
    if (options.tenantId !== undefined) this.tenantId = options.tenantId;
    if (options.roomId !== undefined) this.roomId = options.roomId;
    if (options.profileId !== undefined) this.profileId = options.profileId;
    if (options.role !== undefined) this.role = options.role;
    if (options.status !== undefined) this.status = options.status;
    if (options.onlineStatus !== undefined)
      this.onlineStatus = options.onlineStatus;
    if (options.lastReadMessageId !== undefined)
      this.lastReadMessageId = options.lastReadMessageId;
    if (options.lastSeenAt !== undefined) this.lastSeenAt = options.lastSeenAt;
    if (options.joinedAt !== undefined) this.joinedAt = options.joinedAt;
    if (options.nickname !== undefined) this.nickname = options.nickname;
    if (options.isMuted !== undefined) this.isMuted = options.isMuted;
    if (options.isPinned !== undefined) this.isPinned = options.isPinned;
  }

  isActive(): boolean {
    return this.status === 'active';
  }

  isOwner(): boolean {
    return this.role === 'owner';
  }

  isAdmin(): boolean {
    return this.role === 'admin' || this.role === 'owner';
  }

  async markRead(messageId: string): Promise<void> {
    this.lastReadMessageId = messageId;
    this.lastSeenAt = new Date();
    await this.save();
  }

  async leave(): Promise<void> {
    this.status = 'left';
    await this.save();
  }

  async setOnline(status: OnlineStatus): Promise<void> {
    this.onlineStatus = status;
    this.lastSeenAt = new Date();
    await this.save();
  }
}
