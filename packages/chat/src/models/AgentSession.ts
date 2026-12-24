import {
  crossPackageRef,
  field,
  foreignKey,
  SmrtObject,
  smrt,
} from '@happyvertical/smrt-core';
import { TenantScoped, tenantId } from '@happyvertical/smrt-tenancy';
import type { AgentSessionOptions, AgentSessionStatus } from '../types.js';

/**
 * Agent conversation session. Internal model — sessions must be created via
 * {@link ChatService.createAgentSession} and their security-relevant config
 * (`allowedTools` / `systemPrompt` / `chatRoomId` / `participantProfileId`)
 * mutated only via the owner-checked {@link ChatService.updateAgentSessionConfig}
 * (S5 #1392). The generated CRUD surface is read-only (`get`/`list`);
 * `create`/`update`/`delete` are NOT generated, otherwise a `PUT` could rewrite
 * the tool allow-list or system prompt and bypass the owner check.
 */
@TenantScoped({ mode: 'optional' })
@smrt({
  tableName: 'agent_sessions',
  api: { include: ['list', 'get'] },
  mcp: { include: ['list', 'get'] },
  cli: { skipApiCheck: true },
})
export class AgentSession extends SmrtObject {
  /**
   * Reserved `sessionContext` key that scopes a session's identity to a caller-
   * supplied conversation subject (e.g. a content id) (S5 #1392).
   *
   * `createAgentSession`'s reuse path keys on `(agentId, participantProfileId,
   * tenantId)`; without a discriminator a session opened for subject A would be
   * reused (and its context rewritten) for a request about subject B, returning
   * A's room/threads on B's route. Storing the key here lets the reuse lookup
   * require an exact match so distinct subjects get distinct sessions.
   */
  static readonly SESSION_KEY_CONTEXT_FIELD = '__sessionKey';

  @tenantId({ nullable: true })
  tenantId: string | null = null;

  @field({ required: true, requiredFor: 'identity' })
  agentId: string = '';

  /**
   * Profile the agent authors messages as (#2995).
   *
   * `agentId` is an application-supplied slug and is NOT a representable
   * author: every authoring seam (`ChatMessage.senderProfileId`,
   * `ChatParticipant.profileId`) is a `crossPackageRef` to `Profile` and
   * therefore a native uuid column, so writing the slug fails the uuid cast
   * (22P02) on PostgreSQL. The agent's `bot` Profile is resolved — created on
   * first use — through `resolveAgentProfile()` in `@happyvertical/smrt-profiles`
   * and recorded here.
   *
   * Nullable so sessions created before #2995 keep loading; `ChatService`
   * resolves and persists the profile lazily on their next agent turn.
   */
  @crossPackageRef('@happyvertical/smrt-profiles:Profile')
  agentProfileId: string | null = null;

  @crossPackageRef('@happyvertical/smrt-profiles:Profile', {
    required: true,
    requiredFor: 'identity',
  })
  participantProfileId: string = '';

  @foreignKey('ChatRoom')
  chatRoomId: string | null = null;

  @field({ required: true })
  status: AgentSessionStatus = 'active';

  /** JSON array of tool names the consuming app has allowed for this session */
  @field()
  allowedTools: string = '[]';

  /**
   * Conversation context/memory for multi-turn state (JSON string).
   *
   * `sensitive`: it holds suspended assistant turns (the full in-flight loop
   * transcript, `createSessionContinuationStore`) and the `__sessionKey`
   * subject. The generated `list`/`get` routes are tenant-bound but NOT
   * participant-bound, so any other member of the tenant could otherwise read
   * it; sensitive fields are dropped by `toPublicJSON()` (every generated
   * REST/MCP response) and rejected as filter keys. Server code reads it
   * through the model as before.
   */
  @field({ sensitive: true })
  sessionContext: string = '{}';

  /** System prompt override for this session */
  @field()
  systemPrompt: string = '';

  @field()
  messageCount: number = 0;
  @field()
  totalTokensUsed: number = 0;
  @field()
  maxTokens: number = 0;
  @field()
  maxMessages: number = 0;

  @field()
  lastMessageAt: Date | null = null;
  @field()
  expiresAt: Date | null = null;
  @field()
  closedAt: Date | null = null;

  constructor(options: AgentSessionOptions = {}) {
    super(options);
    if (options.tenantId !== undefined) this.tenantId = options.tenantId;
    if (options.agentId !== undefined) this.agentId = options.agentId;
    if (options.agentProfileId !== undefined)
      this.agentProfileId = options.agentProfileId;
    if (options.participantProfileId !== undefined)
      this.participantProfileId = options.participantProfileId;
    if (options.chatRoomId !== undefined) this.chatRoomId = options.chatRoomId;
    if (options.status !== undefined) this.status = options.status;
    if (options.allowedTools !== undefined)
      this.allowedTools = options.allowedTools;
    if (options.sessionContext !== undefined)
      this.sessionContext = options.sessionContext;
    if (options.systemPrompt !== undefined)
      this.systemPrompt = options.systemPrompt;
    if (options.messageCount !== undefined)
      this.messageCount = options.messageCount;
    if (options.totalTokensUsed !== undefined)
      this.totalTokensUsed = options.totalTokensUsed;
    if (options.maxTokens !== undefined) this.maxTokens = options.maxTokens;
    if (options.maxMessages !== undefined)
      this.maxMessages = options.maxMessages;
    if (options.lastMessageAt !== undefined)
      this.lastMessageAt = options.lastMessageAt;
    if (options.expiresAt !== undefined) this.expiresAt = options.expiresAt;
    if (options.closedAt !== undefined) this.closedAt = options.closedAt;
  }

  getAllowedTools(): string[] {
    try {
      const parsed = JSON.parse(this.allowedTools);
      return Array.isArray(parsed)
        ? parsed.filter((t): t is string => typeof t === 'string')
        : [];
    } catch {
      return [];
    }
  }

  setAllowedTools(tools: string[]): void {
    this.allowedTools = JSON.stringify(tools);
  }

  /**
   * Fail-closed authorization check for an agent tool call (S5 #1392).
   *
   * A tool may only be invoked when it appears in this session's allow-list.
   * If the allow-list is empty or unparseable, NO tools are permitted. This is
   * deliberately conservative: an empty whitelist means "no tools", never
   * "all tools".
   */
  isToolAllowed(toolName: string): boolean {
    if (typeof toolName !== 'string' || toolName.length === 0) return false;
    return this.getAllowedTools().includes(toolName);
  }

  isActive(): boolean {
    if (this.status !== 'active') return false;
    if (this.expiresAt && new Date() >= this.expiresAt) return false;
    if (this.maxMessages > 0 && this.messageCount >= this.maxMessages)
      return false;
    if (this.maxTokens > 0 && this.totalTokensUsed >= this.maxTokens)
      return false;
    return true;
  }

  isExpired(): boolean {
    return this.expiresAt !== null && new Date() >= this.expiresAt;
  }

  async close(): Promise<void> {
    this.status = 'closed';
    this.closedAt = new Date();
    await this.save();
  }

  async expire(): Promise<void> {
    this.status = 'expired';
    this.closedAt = new Date();
    await this.save();
  }

  getSessionContext(): Record<string, unknown> {
    try {
      return JSON.parse(this.sessionContext);
    } catch {
      return {};
    }
  }

  setSessionContext(ctx: Record<string, unknown>): void {
    this.sessionContext = JSON.stringify(ctx);
  }

  /**
   * Stable identity key that scopes this session to a conversation subject
   * (S5 #1392). Returns `null` when the session is not subject-scoped. Used by
   * the reuse lookup so a session opened for one subject is never reused for a
   * request about a different subject.
   */
  getSessionKey(): string | null {
    const value =
      this.getSessionContext()[AgentSession.SESSION_KEY_CONTEXT_FIELD];
    return typeof value === 'string' && value.length > 0 ? value : null;
  }

  async updateSessionContext(updates: Record<string, unknown>): Promise<void> {
    const current = this.getSessionContext();
    this.sessionContext = JSON.stringify({ ...current, ...updates });
    await this.save();
  }

  /**
   * Count one message. A background run writes to its conversation while the
   * turn that started it is still answering: whichever saves second counts
   * again from the stored row, so neither message fails and both are counted.
   */
  async recordMessage(tokensUsed: number = 0): Promise<void> {
    for (let attempt = 0; ; attempt++) {
      this.messageCount++;
      this.totalTokensUsed += tokensUsed;
      this.lastMessageAt = new Date();
      try {
        await this.save();
        return;
      } catch (error) {
        if (
          attempt >= 5 ||
          (error as { code?: unknown }).code !== 'RUNTIME_REVISION_CONFLICT'
        )
          throw error;
        await this.loadFromId();
      }
    }
  }

  /**
   * Rebind this session handle to a live database adapter (for example after
   * loading inside a transaction that has since committed).
   */
  rebindDatabase(db: AgentSession['db']): void {
    this._db = db;
    this.options.db = db;
  }
}
