<script lang="ts">
/**
 * ChatTabs - Bottom bar with expandable chat tabs (Facebook Messenger style)
 * Fixed to viewport bottom. Shows collapsed tab headers that expand upward on click.
 */
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { M } from '../../i18n.messages.js';
import type { ChatMessageData, ChatTabState } from '../../types.js';
import ChatTab from './ChatTab.svelte';
import ChatTabList from './ChatTabList.svelte';

const { t } = useI18n();

export interface Props {
  /** Active chat tabs */
  tabs: ChatTabState[];
  /** Messages keyed by roomId */
  messagesByRoom?: Record<string, ChatMessageData[]>;
  /** Current user's profile ID */
  currentProfileId?: string;
  /** Expand a tab */
  onexpand: (roomId: string) => void;
  /** Collapse a tab */
  oncollapse: (roomId: string) => void;
  /** Close a tab */
  onclose: (roomId: string) => void;
  /** Send a message in a tab */
  onsend?: (roomId: string, content: string) => void;
}

const {
  tabs,
  messagesByRoom = {},
  currentProfileId = '',
  onexpand,
  oncollapse,
  onclose,
  onsend,
}: Props = $props();

const expandedTabs = $derived(tabs.filter((t) => t.isExpanded));
const collapsedTabs = $derived(tabs.filter((t) => !t.isExpanded));
</script>

<div class="smrt-chat-tabs__root" aria-label={t(M['chat.chat_tabs.tabs_label'])} data-smrt-component="ChatTabs">
  <div class="smrt-chat-tabs__expanded" data-smrt-part="body">
    {#each expandedTabs as tab (tab.roomId)}
      <ChatTab
        {tab}
        messages={messagesByRoom[tab.roomId] ?? []}
        {currentProfileId}
        onsend={(content) => onsend?.(tab.roomId, content)}
        oncollapse={() => oncollapse(tab.roomId)}
        onclose={() => onclose(tab.roomId)}
        onexpand={() => onexpand(tab.roomId)}
      />
    {/each}
  </div>

  {#if collapsedTabs.length > 0}
    <ChatTabList
      tabs={collapsedTabs}
      onselect={(roomId) => onexpand(roomId)}
      onclose={(roomId) => onclose(roomId)}
    />
  {/if}
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-chat-tabs__root {
    position: fixed;
    bottom: 0;
    inset-inline-end: 0;
    display: flex;
    align-items: flex-end;
    gap: var(--smrt-spacing-2);
    padding: 0 var(--smrt-spacing-4);
    z-index: var(--smrt-z-index-sticky, 1100);
    pointer-events: none;
  }
  .smrt-chat-tabs__expanded {
    display: flex;
    align-items: flex-end;
    gap: var(--smrt-spacing-2);
    pointer-events: auto;
  }
}

</style>
