/**
 * `@happyvertical/smrt-svelte/assistant-tools`: WebMCP tools for the
 * assistant dock's conversation actions.
 */
export {
  ASSISTANT_CONVERSATION_OPERATIONS,
  type AssistantConversationOperationName,
} from '@happyvertical/smrt-chat/assistant-conversations/operations';
export { default as AssistantConversationTools } from './AssistantConversationTools.svelte';
export { assistantConversationCall } from './call.js';
export type { AssistantConversationToolsProps } from './types.js';
