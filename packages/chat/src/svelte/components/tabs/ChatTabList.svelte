<script lang="ts">
/**
 * ChatTabList - Minimized tab overview bar
 * Horizontal bar of small avatars/names at bottom. Shows unread badges.
 */
import { formatLocalizedNumber, useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button } from '@happyvertical/smrt-ui/ui';
import { M } from '../../i18n.messages.js';
import type { ChatTabState } from '../../types.js';
import Avatar from '../shared/Avatar.svelte';

const i18n = useI18n();
const { t } = i18n;

export interface Props {
  /** Collapsed/minimized tabs */
  tabs: ChatTabState[];
  /** Select (expand) a tab */
  onselect: (roomId: string) => void;
  /** Close a tab */
  onclose: (roomId: string) => void;
}

const { tabs, onselect, onclose }: Props = $props();
</script>

{#if tabs.length > 0}
  <nav class="smrt-chat-tab-list__root" aria-label={t(M['chat.chat_tab_list.minimized_chats'])} data-smrt-component="ChatTabList">
    {#each tabs as tab (tab.roomId)}
      <div class="smrt-chat-tab-list__item" data-smrt-part="item">
        <!-- raw-primitive-allow: pressable circular avatar tab wrapping rich content (room avatar component and overlaid unread badge) that opens the chat on click; no Button primitive owns this structural avatar-tab pattern -->
        <button
          class="smrt-chat-tab-list__tab"
          type="button"
          onclick={() => onselect(tab.roomId)}
          aria-label={t(M['chat.chat_tab_list.open_chat_with'], { name: tab.room.name })}
          title={tab.room.name} data-smrt-part="trigger"
        >
          <Avatar
            name={tab.room.name}
            avatarUrl={tab.room.avatarUrl}
            size="sm"
          />
          {#if tab.unreadCount > 0}
            <span class="smrt-chat-tab-list__badge" data-smrt-part="badge" aria-label={t(M['chat.chat_tab_list.unread'], { count: formatLocalizedNumber(tab.unreadCount, { locale: i18n.locale }) })}>
              {formatLocalizedNumber(Math.min(tab.unreadCount, 99), { locale: i18n.locale })}{tab.unreadCount > 99 ? '+' : ''}
            </span>
          {/if}
        </button>
        <Button
          variant="ghost"
          size="sm"
          type="button"
          onclick={(e) => { e.stopPropagation(); onclose(tab.roomId); }}
          aria-label={t(M['chat.chat_tab_list.close_chat_with'], { name: tab.room.name })}
          title={t(M['chat.chat_tab_list.close'])}
        >
          <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
            <path d="M4.646 4.646a.5.5 0 0 1 .708 0L8 7.293l2.646-2.647a.5.5 0 0 1 .708.708L8.707 8l2.647 2.646a.5.5 0 0 1-.708.708L8 8.707l-2.646 2.647a.5.5 0 0 1-.708-.708L7.293 8 4.646 5.354a.5.5 0 0 1 0-.708z" />
          </svg>
        </Button>
      </div>
    {/each}
  </nav>
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-chat-tab-list__root {
    display: flex;
    align-items: flex-end;
    gap: var(--smrt-spacing-1);
    pointer-events: auto;
  }
  .smrt-chat-tab-list__item {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
  }
  .smrt-chat-tab-list__tab {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: var(--smrt-spacing-2);
    cursor: pointer;
  }
  .smrt-chat-tab-list__badge {
    position: absolute;
    top: -2px;
    inset-inline-end: -2px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 16px;
    height: 16px;
    padding: 0 var(--smrt-spacing-1);
  }
  /* :global() pierces into the Button child's rendered <button> (see #1589). */
  .smrt-chat-tab-list__item :global([data-smrt-component="Button"]) {
    display: none;
    position: absolute;
    top: -4px;
    inset-inline-end: -4px;
    width: 18px;
    height: 18px;
    padding: 0;
  }
  .smrt-chat-tab-list__item:hover :global([data-smrt-component="Button"]),
  .smrt-chat-tab-list__item:focus-within :global([data-smrt-component="Button"]) {
    display: inline-flex;
  }
  .smrt-chat-tab-list__item:hover .smrt-chat-tab-list__badge,
  .smrt-chat-tab-list__item:focus-within .smrt-chat-tab-list__badge {
    display: none;
  }
}

@layer smrt.theme {
  .smrt-chat-tab-list__tab {
    border: none;
    background: var(--smrt-color-surface-container);
    border-radius: var(--smrt-radius-full);
    transition: background var(--smrt-duration-short2, 150ms),
      box-shadow var(--smrt-duration-short2, 150ms);
    box-shadow: var(--smrt-elevation-1, 0 1px 3px rgba(0, 0, 0, 0.1));
  }
  .smrt-chat-tab-list__tab:hover {
    background: var(--smrt-color-surface-container-high);
    box-shadow: var(--smrt-elevation-2, 0 2px 6px rgba(0, 0, 0, 0.15));
  }
  .smrt-chat-tab-list__tab:focus-visible {
    outline: 2px solid var(--smrt-color-primary);
    outline-offset: 2px;
  }
  .smrt-chat-tab-list__badge {
    border-radius: var(--smrt-radius-full);
    background: var(--smrt-color-error);
    color: var(--smrt-color-on-error);
    font-size: var(--smrt-typography-label-small-size, 0.625rem);
    font-weight: var(--smrt-typography-weight-semibold, 600);
    line-height: 1;
    border: 2px solid var(--smrt-color-surface);
  }
  /* :global() pierces into the Button child's rendered <button> (see #1589). */
  .smrt-chat-tab-list__item :global([data-smrt-component="Button"]) {
    background: var(--smrt-color-surface-variant);
    color: var(--smrt-color-on-surface-variant);
    border-radius: var(--smrt-radius-full);
    font-size: 0;
  }
  .smrt-chat-tab-list__item :global([data-smrt-component="Button"]:hover) {
    background: var(--smrt-color-error-container);
    color: var(--smrt-color-on-error-container);
  }
  @media (prefers-reduced-motion: reduce) {
    .smrt-chat-tab-list__tab {
      transition: none;
    }
  }
}

</style>
