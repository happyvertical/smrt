<script lang="ts">
/**
 * ChatTab - Individual collapsible chat window
 * Compact header with title, collapse/close buttons. Contains message list and input.
 * Expands upward from the bottom tab bar.
 */
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button } from '@happyvertical/smrt-ui/ui';
import { M } from '../../i18n.messages.js';
import type { ChatMessageData, ChatTabState } from '../../types.js';
import Avatar from '../shared/Avatar.svelte';
import MiniChat from './MiniChat.svelte';

const i18n = useI18n();
const { t } = i18n;

export interface Props {
  /** Tab state */
  tab: ChatTabState;
  /** Messages in this chat */
  messages: ChatMessageData[];
  /** Current user's profile ID */
  currentProfileId: string;
  /** Send a message */
  onsend: (content: string) => void;
  /** Collapse this tab */
  oncollapse: () => void;
  /** Close this tab */
  onclose: () => void;
  /** Expand this tab */
  onexpand: () => void;
}

const {
  tab,
  messages,
  currentProfileId,
  onsend,
  oncollapse,
  onclose,
  onexpand,
}: Props = $props();
</script>

{#if tab.isExpanded}
  <div class="smrt-chat-tab__root smrt-chat-tab__expanded" aria-label={t(M['chat.chat_tab.chat_with'], { name: tab.room.name })} data-smrt-component="ChatTab">
    <div class="smrt-chat-tab__header" data-smrt-part="header">
      <!-- raw-primitive-allow: pressable header title wrapping rich content (room avatar component and name) that collapses the chat window on click; no Button primitive owns this structural avatar-header pattern -->
      <button
        class="smrt-chat-tab__trigger"
        data-smrt-part="trigger"
        type="button"
        onclick={oncollapse}
        aria-label={t(M['chat.chat_tab.collapse'])}
      >
        <Avatar
          name={tab.room.name}
          avatarUrl={tab.room.avatarUrl}
          size="sm"
        />
        <span class="smrt-chat-tab__title" data-smrt-part="title">{tab.room.name}</span>
      </button>

      <div class="smrt-chat-tab__actions" data-smrt-part="actions">
        <Button
          variant="ghost"
          size="sm"
          type="button"
          onclick={oncollapse}
          aria-label={t(M['chat.chat_tab.minimize'])}
          title={t(M['chat.chat_tab.minimize'])}
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
            <rect x="3" y="12" width="10" height="2" rx="1" />
          </svg>
        </Button>
        <Button
          variant="ghost"
          size="sm"
          type="button"
          onclick={onclose}
          aria-label={t(M['chat.chat_tab.close'])}
          title={t(M['chat.chat_tab.close'])}
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
            <path d="M4.646 4.646a.5.5 0 0 1 .708 0L8 7.293l2.646-2.647a.5.5 0 0 1 .708.708L8.707 8l2.647 2.646a.5.5 0 0 1-.708.708L8 8.707l-2.646 2.647a.5.5 0 0 1-.708-.708L7.293 8 4.646 5.354a.5.5 0 0 1 0-.708z" />
          </svg>
        </Button>
      </div>
    </div>

    <div class="smrt-chat-tab__body" data-smrt-part="body">
      <MiniChat
        {messages}
        {currentProfileId}
        {onsend}
        maxHeight={320}
      />
    </div>
  </div>
{:else}
  <!-- raw-primitive-allow: large pressable collapsed-tab card wrapping rich content (room avatar component, name, unread badge) that expands the chat window on click; no Button primitive owns this structural selection-card pattern -->
  <button
    class="smrt-chat-tab__root smrt-chat-tab__collapsed"
    type="button"
    onclick={onexpand}
    aria-label={t(M['chat.chat_tab.open_chat_with'], { name: tab.room.name })} data-smrt-component="ChatTab"
  >
    <Avatar
      name={tab.room.name}
      avatarUrl={tab.room.avatarUrl}
      size="sm"
    />
    <span class="smrt-chat-tab__title" data-smrt-part="title">{tab.room.name}</span>
    {#if tab.unreadCount > 0}
      <span class="smrt-chat-tab__badge" data-smrt-part="badge" aria-label={t(M['chat.chat_tab.unread'], { count: new Intl.NumberFormat(i18n.locale).format(tab.unreadCount) })}>{new Intl.NumberFormat(i18n.locale).format(tab.unreadCount)}</span>
    {/if}
  </button>
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-chat-tab__expanded {
    display: flex;
    flex-direction: column;
    width: 328px;
    overflow: hidden;
  }
  .smrt-chat-tab__header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: var(--smrt-spacing-2) var(--smrt-spacing-3);
    min-height: 44px;
  }
  .smrt-chat-tab__trigger {
    display: flex;
    align-items: center;
    gap: var(--smrt-spacing-2);
    cursor: pointer;
    padding: 0;
    min-width: 0;
  }
  .smrt-chat-tab__title {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .smrt-chat-tab__actions {
    display: flex;
    align-items: center;
    gap: var(--smrt-spacing-1);
    flex-shrink: 0;
  }
  /* :global() pierces into each Button's rendered <button> (see #1589). */
  .smrt-chat-tab__actions :global([data-smrt-component="Button"]) {
    width: 28px;
    height: 28px;
    padding: 0;
  }
  .smrt-chat-tab__body {
    flex: 1;
    min-height: 0;
  }
  .smrt-chat-tab__collapsed {
    display: flex;
    align-items: center;
    gap: var(--smrt-spacing-2);
    padding: var(--smrt-spacing-2) var(--smrt-spacing-3);
    cursor: pointer;
    white-space: nowrap;
  }
  .smrt-chat-tab__badge {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 18px;
    height: 18px;
    padding: 0 var(--smrt-spacing-1);
  }
}

@layer smrt.theme {
  .smrt-chat-tab__expanded {
    background: var(--smrt-color-surface);
    border-radius: var(--smrt-radius-large) var(--smrt-radius-large) 0 0;
    box-shadow: var(--smrt-elevation-3, 0 4px 8px rgba(0, 0, 0, 0.15));
  }
  .smrt-chat-tab__header {
    background: var(--smrt-color-primary);
    color: var(--smrt-color-on-primary);
  }
  .smrt-chat-tab__trigger {
    background: none;
    border: none;
    color: inherit;
  }
  .smrt-chat-tab__trigger:focus-visible {
    outline: 2px solid var(--smrt-color-on-primary);
    outline-offset: 2px;
    border-radius: var(--smrt-radius-small);
  }
  .smrt-chat-tab__title {
    font: var(--smrt-typography-label-large-font, 500 0.875rem/1.25 sans-serif);
  }
  /* :global() pierces into each Button's rendered <button> (see #1589). */
  .smrt-chat-tab__actions :global([data-smrt-component="Button"]) {
    background: none;
    color: inherit;
    border-radius: var(--smrt-radius-full);
    transition: background var(--smrt-duration-short2, 150ms);
  }
  .smrt-chat-tab__actions :global([data-smrt-component="Button"]:hover) {
    background: color-mix(in srgb, var(--smrt-color-on-primary) 15%, transparent);
  }
  .smrt-chat-tab__collapsed {
    background: var(--smrt-color-surface-container);
    border: none;
    border-radius: var(--smrt-radius-large) var(--smrt-radius-large) 0 0;
    box-shadow: var(--smrt-elevation-2, 0 2px 6px rgba(0, 0, 0, 0.1));
    color: var(--smrt-color-on-surface);
    transition: background var(--smrt-duration-short2, 150ms);
  }
  .smrt-chat-tab__collapsed:hover {
    background: var(--smrt-color-surface-container-high);
  }
  .smrt-chat-tab__collapsed:focus-visible {
    outline: 2px solid var(--smrt-color-primary);
    outline-offset: -2px;
  }
  .smrt-chat-tab__badge {
    border-radius: var(--smrt-radius-full);
    background: var(--smrt-color-error);
    color: var(--smrt-color-on-error);
    font-size: var(--smrt-typography-label-small-size, 0.6875rem);
    font-weight: var(--smrt-typography-weight-semibold, 600);
    line-height: 1;
  }
  @media (prefers-reduced-motion: reduce) {
    .smrt-chat-tab__collapsed {
      transition: none;
    }
    .smrt-chat-tab__actions :global([data-smrt-component="Button"]) {
      transition: none;
    }
  }
}

</style>
