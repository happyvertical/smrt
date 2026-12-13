import type { AssistantConversationOperationName } from '@happyvertical/smrt-chat/assistant-conversations/operations';
import type { AssistantTransport } from '@happyvertical/smrt-chat/svelte';
import type { RecipeSettingsHost } from '../recipe-settings/types.js';

export interface AssistantConversationToolsProps
  extends Pick<
    RecipeSettingsHost<AssistantConversationOperationName>,
    'agentTools' | 'confirmToolWrite' | 'onchange'
  > {
  /** The transport the dock uses, normally `createAssistantHttpTransport`. */
  transport: AssistantTransport;
}
