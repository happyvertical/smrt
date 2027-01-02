/** Browser-safe status and request contracts. No storage or native runtime. */
export {
  type LocalChatMessage,
  type LocalChatReply,
  type LocalChatRequest,
  type LocalChatTool,
  LocalContextExceededError,
  LocalIncompleteReplyError,
  type LocalInferenceAvailability,
  type LocalInferenceProvider,
  type LocalInferenceReadiness,
  type LocalInferenceReason,
  type LocalInferenceTarget,
  type LocalTextProvider,
  type LocalTextRequest,
  type LocalToolCall,
  type ManagedLocalInferenceAvailability,
} from '@happyvertical/smrt-desktop/local-inference';
