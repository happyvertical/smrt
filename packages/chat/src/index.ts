export {
  type AssistantModelSelection,
  type AssistantRunTypeOptions,
  assertToolRunType,
  ToolRunTypeRefusal,
  toolRunTypes,
} from './tool-run-types.js';

/**
 * @happyvertical/smrt-chat
 *
 * Chat rooms, DMs, threads, and agent conversations for the SMRT framework.
 *
 * Provides models and collections for real-time chat with support for:
 * - Public/private rooms and channels
 * - Direct messages between profiles
 * - Threaded conversations (Slack-style)
 * - Agent conversation sessions with tool access control
 * - Message reactions and read receipts
 *
 * @example
 * ```typescript
 * import { ChatService } from '@happyvertical/smrt-chat';
 *
 * const chat = await ChatService.create({
 *   persistence: { type: 'sql', url: 'chat.db' }
 * });
 *
 * // actorProfileId is the authenticated principal injected by the route; the
 * // acting actor becomes the room owner.
 * const room = await chat.createRoom({
 *   tenantId: 'tenant-1',
 *   name: 'General',
 *   roomType: 'public',
 *   actorProfileId: 'profile-1',
 * });
 *
 * // actorProfileId is the authenticated principal injected by the route;
 * // the message is always authored as that actor with role 'user'.
 * await chat.sendMessage({
 *   tenantId: 'tenant-1',
 *   roomId: room.id,
 *   actorProfileId: 'profile-1',
 *   content: 'Hello, world!',
 * });
 * ```
 *
 * @packageDocumentation
 */

// Self-register this package's manifest before any @smrt() decorator fires
// downstream. Must come first so the side effect runs ahead of the class
// module loads below. See __smrt-register__.ts for issue #1132 context.
import './__smrt-register__.js';

// Collections are intentionally NOT exported (S5 #1392). The raw
// SmrtCollection handles (ChatRoomCollection, ChatMessageCollection,
// ChatParticipantCollection, ChatThreadCollection, AgentSessionCollection,
// ChatReactionCollection) can author/mutate any row with NO actor/membership
// authorization. Exposing them let a consumer call e.g.
// `messages.create({ senderProfileId, role })` or `participants.create(...)` to
// bypass the entire ChatService facade. All reads/writes now go through the
// authorized ChatService methods; legitimate reads have dedicated facade
// methods (getAgentSession, findActiveAgentSessions, getThread, listRoomThreads,
// getThreadMessages, getRoomMessages, getRoomForMember, ...).

export {
  CHAT_AI_UNAVAILABLE_CODE,
  type ChatUnavailableBody,
  chatUnavailableBody,
  chatUnconfiguredBody,
} from './ai-unavailable.js';
export * from './assistant-approvals.js';
// Streamed assistant turn over the tool loop, with browser-executed tools
// (#2908). The wire types are browser-safe (`./assistant-turn` subpath).
export {
  ASSISTANT_TURN_GENERIC_ERROR,
  type AssistantContinuationStore,
  type AssistantTurnAuthor,
  type AssistantTurnContinuation,
  type AssistantTurnErrorLogger,
  type AssistantTurnOptions,
  type AssistantTurnResult,
  type AssistantTurnState,
  AssistantTurnUserError,
  type AuthoredToolReply,
  CONTINUATION_CLAIM_TTL_MS,
  type ContinuationSessionLike,
  createAssistantTurnResponse,
  createMemoryContinuationStore,
  createSessionContinuationStore,
  DEFAULT_ASSISTANT_TURN_HEARTBEAT_MS,
  DEFAULT_CONTINUATION_TTL_MS,
  type ProviderErrorFallback,
  runAssistantTurn,
  SESSION_CONTINUATIONS_FIELD,
} from './assistant-turn.js';
export type * from './assistant-turn-driver.js';
export * from './assistant-turn-events.js';
export {
  acceptAppliedChange,
  type CaptureChatFeedbackOptions,
  type ChatFeedbackBase,
  type ChatFeedbackPersona,
  type ChatFeedbackResult,
  captureChatFeedback,
  correctResponse,
  rateResponse,
  rejectAppliedChange,
  thumbsDown,
  thumbsUp,
} from './chat-feedback.js';
// Conversational harness (L3, #1891): the persona-bound agentic tool-loop and
// in-chat feedback capture. `chat → personas` is the new acyclic edge.
export {
  CHAT_STREAM_TIMEOUT_ERROR,
  ChatStreamBadRequestError,
  type ChatStreamContext,
  type ChatStreamControlCommand,
  ChatStreamError,
  type ChatStreamEvent,
  type ChatStreamHandlerOptions,
  type ChatStreamMessage,
  type ChatStreamPersonaBinding,
  type ChatStreamRequestBody,
  type ChatStreamRole,
  type ChatStreamSession,
  ChatStreamUnauthorizedError,
  createChatStreamHandler,
  DEFAULT_CHAT_STREAM_HEARTBEAT_MS,
  encodeChatStreamEvent,
  MAX_CHAT_STREAM_CONTENT_LENGTH,
  MAX_CHAT_STREAM_MESSAGES,
  type RunChatConversationStreamOptions,
  runChatConversationStream,
} from './chat-stream.js';
// Authenticated browser data-surface command/ack/event bridge. This adapter is
// transport-neutral; the consuming app supplies its authorized transport.
export {
  createDataSurfaceBridge,
  createDataSurfaceCommandBridge,
  createServerDataSurfaceBridge,
  DATA_SURFACE_BRIDGE_VERSION,
  type DataSurfaceBridgeConnectionState,
  type DataSurfaceBridgeEvent,
  type DataSurfaceBridgeFailureReason,
  type DataSurfaceBridgeMessage,
  type DataSurfaceBridgeTransport,
  type DataSurfaceCommandAck,
  type DataSurfaceCommandBridge,
  type DataSurfaceCommandBridgeOptions,
  type DataSurfaceCommandRequest,
  DEFAULT_DATA_SURFACE_BRIDGE_TTL_MS,
} from './data-surface-bridge.js';
// Principal-bound data discovery/inspection/query tools are offered through
// the same `extraTools` seam as invoke-agent; authority remains in agents.
export * from './data-surface-tools.js';
// Browser-safe helper preference DTOs are deliberately separate from the
// Profile-backed server adapter below, so browser consumers cannot pull SQL or
// Profile runtime dependencies into their bundle.
export {
  HELPER_CLEARED_PREFERENCES,
  HELPER_PREFERENCES_VERSION,
  type HelperClearedPreferences,
  type HelperClient,
  type HelperContext,
  type HelperOffering,
  type HelperPlacement,
  type HelperPolicy,
  type HelperPreferenceField,
  type HelperPreferenceStore,
  type HelperPreferences,
  type HelperRecovery,
  type HelperSelectionPolicy,
  type HelperSnapshot,
  type HelperVoiceOption,
  helperPreferenceFields,
  isHelperClearedPreferences,
  parseHelperPreferences,
} from './helper-preferences.js';
export {
  HelperPreferencesAuthorizationError,
  HelperPreferencesService,
  type HelperPreferencesServiceOptions,
  HelperPreferencesValidationError,
} from './helper-preferences-service.js';
export {
  createHelperProfilePreferenceStore,
  type HelperProfilePreferenceStoreOptions,
  HelperProfileStoreError,
  ProfileHelperPreferenceStore,
} from './helper-profile-store.js';
// Models
export {
  AgentSession,
  ChatMessage,
  ChatParticipant,
  ChatReaction,
  ChatRoom,
  ChatThread,
  VoiceGatewayTurn,
  VoiceSession,
} from './models/index.js';
// Assistant tools that change customizable overview pages (#3727 phase 4).
export {
  createMemoryOverviewUndoStore,
  createOverviewTools,
  defaultOverviewUndoStore,
  formatOverviewIssues,
  OVERVIEW_APPLY_FUNCTION_NAME,
  OVERVIEW_APPLY_TOOL_SLUG,
  OVERVIEW_DESCRIBE_FUNCTION_NAME,
  OVERVIEW_DESCRIBE_TOOL_SLUG,
  OVERVIEW_TOOL_MAX_OPERATIONS,
  OVERVIEW_UNDO_FUNCTION_NAME,
  OVERVIEW_UNDO_TOOL_SLUG,
  type OverviewToolAuditEntry,
  type OverviewToolCheck,
  OverviewToolError,
  type OverviewToolPersistResult,
  type OverviewToolPlan,
  type OverviewToolSurface,
  type OverviewToolsHost,
  type OverviewToolsOptions,
  type OverviewUndoEntry,
  type OverviewUndoStore,
} from './overview-tools.js';
export {
  type AuthoredConversationMessages,
  type BindPersonaToSessionOptions,
  bindPersonaToSession,
  type ConversationPersona,
  type ConversationReplyService,
  conversationPersonaFromAgentPersona,
  conversationPersonaFromResolved,
  formatRecalledMemory,
  type PersonaConversationTurnOptions,
  type PersonaConversationTurnResult,
  type PersonaRecallOptions,
  principalBindingFor,
  recallPersonaMemory,
  resolveConversationInstructions,
  runPersonaConversationTurn,
} from './persona-conversation.js';
// Declared recipes (#3719)
export { AssistantRecipe, ChatRoomsRecipe } from './recipes.js';
// Assistant tools for reports defined at runtime from a user request (#3711).
export {
  createRuntimeReportTools,
  RUNTIME_REPORT_DEFINE_FUNCTION_NAME,
  RUNTIME_REPORT_DEFINE_TOOL_SLUG,
  RUNTIME_REPORT_LIST_FUNCTION_NAME,
  RUNTIME_REPORT_LIST_TOOL_SLUG,
  RUNTIME_REPORT_RUN_FUNCTION_NAME,
  RUNTIME_REPORT_RUN_TOOL_SLUG,
  RUNTIME_REPORT_SOURCES_FUNCTION_NAME,
  RUNTIME_REPORT_SOURCES_TOOL_SLUG,
  type RuntimeReportAuditEntry,
  type RuntimeReportConfirmationHost,
  type RuntimeReportSaveRequest,
  type RuntimeReportToolSource,
  type RuntimeReportToolsOptions,
} from './runtime-report-tools.js';
// Services
export {
  ChatClientRequestConflictError,
  type ChatClientRequestOutcome,
  type ChatMessageAttachment,
  ChatService,
  clientRequestMessageId,
} from './services/index.js';
export {
  appendClientToolResults,
  buildManifestToolCatalog,
  CLIENT_TOOL_RESULT_GUIDANCE,
  type ClientToolDefinition,
  type ClientToolEffect,
  type ClientToolResultInput,
  classifyToolError,
  DEFAULT_EMPTY_ANSWER_FALLBACK,
  DEFAULT_MAX_REPEATED_CALLS,
  DEFAULT_MAX_STEPS,
  FALLBACK_HISTORY_PLACEHOLDER,
  FALLBACK_REPLY_METADATA_KEY,
  type FallbackReplyReason,
  invokeManifestTool,
  isFallbackReply,
  isMoneyField,
  MAX_CLIENT_TOOL_RESULT_CHARS,
  MAX_CLIENT_TOOL_SCHEMA_BYTES,
  MAX_CLIENT_TOOLS,
  MAX_DEDUPED_CALLS_PER_TURN,
  MAX_REPEATED_CALLS_LIMIT,
  MAX_SERVER_TOOL_OBSERVATION_CHARS,
  MAX_TOOL_FAILURE_ARGS_CHARS,
  MAX_TOOL_LOOP_REASONING_CHARS,
  type ManifestTool,
  MINOR_UNITS_HINT,
  manifestToolToAITool,
  matchesToolAllowList,
  type PendingClientToolCall,
  replyContentFor,
  replyMetadataFor,
  resolveTurnReply,
  runToolLoop,
  SERVER_TOOL_OBSERVATION_TRUNCATED_MARKER,
  sanitizeClientToolDeclarations,
  TOOL_CALL_DEDUPED_NOTE,
  TOOL_CALL_DEDUPED_REJECTED_NOTE,
  TOOL_EXECUTION_ERROR_HINT,
  TOOL_LOOP_ANSWER_NOW_INSTRUCTION,
  TOOL_LOOP_REPEATED_CALLS_INSTRUCTION,
  type ToolErrorKind,
  type ToolExecutionContext,
  type ToolFailureRecord,
  type ToolInvocation,
  type ToolLoopCapReason,
  type ToolLoopOptions,
  type ToolLoopResult,
  type ToolLoopStepEvent,
  type ToolLoopStopReason,
  type ToolLoopUsage,
  type TurnReply,
  toolFailureAuditMetadata,
  toolFailureRecord,
} from './tool-loop.js';
export {
  type AssistantToolOutcome,
  type DescribeAssistantTool,
  describeAssistantTool,
  toolSummary,
} from './tool-summary.js';
export {
  AssistantTurnRun,
  type AssistantTurnTracking,
  CHAT_ASSISTANT_PROMPT_KEY,
  CHAT_TURN_DEFINITION_KEY,
  chatAssistantSystemPrompt,
  chatClientForTracking,
  resolveChatAssistantPrompt,
  resolveChatAssistantTier,
} from './turn-tracking.js';
// Types
export type {
  AgentSessionOptions,
  AgentSessionStatus,
  ChatMessageOptions,
  ChatMessageRole,
  ChatMessageSearchFilters,
  ChatMessageType,
  ChatParticipantOptions,
  ChatParticipantRole,
  ChatParticipantStatus,
  ChatReactionOptions,
  ChatRoomOptions,
  ChatRoomStatus,
  ChatRoomType,
  ChatThreadOptions,
  OnlineStatus,
  VoiceGatewayTurnOptions,
  VoiceGatewayTurnStatus,
  VoiceSessionOptions,
  VoiceSessionStatus,
} from './types.js';
// UI metadata (no Svelte dependency - import ./svelte for components)
export { CHAT_MODULE_META, CHAT_UI_SLOTS } from './ui.js';
export {
  assertVoiceGatewayBearer,
  type CreateVoiceChatSessionOptions,
  createVoiceChatSession,
  createVoiceGatewayTurnHandler,
  type HandleVoiceGatewayTurnOptions,
  handleVoiceGatewayTurn,
  MAX_VOICE_GATEWAY_TEXT_LENGTH,
  SMRT_CHAT_VOICE_TARGET,
  type VoiceChatSessionCreationResult,
  VoiceGatewayBadRequestError,
  VoiceGatewayError,
  VoiceGatewayReplayError,
  type VoiceGatewayTurnHandlerOptions,
  type VoiceGatewayTurnMetadata,
  type VoiceGatewayTurnPayload,
  type VoiceGatewayTurnResponse,
  type VoiceGatewayTurnResponseMetadata,
  VoiceGatewayUnauthorizedError,
  VoiceSessionExpiredError,
  VoiceSessionRejectedError,
} from './voice.js';
export {
  runWorkflowStepTurn,
  type WorkflowStepTurnOptions,
} from './workflow-step-turn.js';
