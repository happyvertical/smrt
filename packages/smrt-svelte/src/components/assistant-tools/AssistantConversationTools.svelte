<!--
  The assistant's conversation actions as WebMCP tools, for an agent in the
  browser. Each write asks the person. Mount once beside the dock; it draws
  only that question.
-->
<script lang="ts">
import { ASSISTANT_CONVERSATION_OPERATIONS } from '@happyvertical/smrt-chat/assistant-conversations/operations';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { untrack } from 'svelte';
import { M } from '../../i18n/strings.assistant-tools.js';
import OperationTools from '../recipe-settings/OperationTools.svelte';
import { assistantConversationCall } from './call.js';
import type { AssistantConversationToolsProps } from './types.js';

let {
  transport,
  agentTools,
  confirmToolWrite,
  onchange,
}: AssistantConversationToolsProps = $props();
const { t } = useI18n();

const host = {
  call: assistantConversationCall(untrack(() => transport)),
  get agentTools() {
    return agentTools;
  },
  confirmToolWrite: untrack(() => confirmToolWrite),
  get onchange() {
    return onchange;
  },
};
</script>

<OperationTools
  group="assistant-conversations"
  operations={ASSISTANT_CONVERSATION_OPERATIONS}
  {host}
  confirmText={{
    title: t(M['ui.assistant_tools.agent_title']),
    message: t(M['ui.assistant_tools.agent_message']),
  }}
/>
