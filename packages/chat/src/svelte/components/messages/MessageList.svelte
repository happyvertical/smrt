<script lang="ts">
import { L } from '../../strings.js';
/**
 * MessageList - Scrollable message feed
 * Renders MessageItem for each message, grouped by date.
 * Supports infinite scroll via onloadmore callback.
 */

import { formatLocalizedDate, useI18n } from '@happyvertical/smrt-ui/i18n';
import { M } from '../../i18n.messages.js';
import type { ChatMessageData } from '../../types.js';
import MessageItem from './MessageItem.svelte';

const i18n = useI18n();
const { t } = i18n;

export interface Props {
  /** Explicit user format locale; defaults to the active interface locale. */
  formatLocale?: string;
  /** Explicit user time zone; never inferred from language. */
  timeZone?: string;
  /** Messages to display */
  messages: ChatMessageData[];
  /** Current user's profile ID to determine own messages */
  currentProfileId: string;
  /** Load more messages (infinite scroll) */
  onloadmore?: () => void;
  /** Reply to a message */
  onreply?: (id: string) => void;
  /** React to a message */
  onreact?: (id: string, emoji: string) => void;
}

const {
  formatLocale,
  timeZone,
  messages,
  currentProfileId,
  onloadmore,
  onreply,
  onreact,
}: Props = $props();

let scrollContainer: HTMLDivElement | undefined = $state();

/** Group messages by date for date separator headers */
const groupedMessages = $derived.by(() => {
  const groups: Array<{ dateLabel: string; messages: ChatMessageData[] }> = [];
  let currentDate = '';

  for (const msg of messages) {
    const d =
      msg.createdAt instanceof Date ? msg.createdAt : new Date(msg.createdAt);
    const dateStr = formatLocalizedDate(d, {
      locale: i18n.locale,
      formatLocale,
      timeZone,
      options: {
        timeZone,
        year: 'numeric',
        month: 'long',
        day: 'numeric',
      },
    });

    if (dateStr !== currentDate) {
      currentDate = dateStr;
      groups.push({ dateLabel: dateStr, messages: [] });
    }
    groups[groups.length - 1].messages.push(msg);
  }

  return groups;
});

function handleScroll(event: Event) {
  if (!onloadmore) return;
  const target = event.target as HTMLElement;
  if (target.scrollTop < 60) {
    onloadmore();
  }
}
</script>

<div
  class="smrt-message-list__root"
  bind:this={scrollContainer}
  onscroll={handleScroll}
  role="log"
  aria-label={t(M['chat.message_list.messages_label'])} data-smrt-component="MessageList"
>
  {#if messages.length === 0}
    <div class="smrt-message-list__empty" data-smrt-part="empty">
      <span>{t(M['chat.message_list.no_messages'])}</span>
    </div>
  {:else}
    {#each groupedMessages as group}
      <div class="smrt-message-list__separator" data-smrt-part="marker" role="separator">
        <span class="smrt-message-list__label" data-smrt-part="label">{group.dateLabel}</span>
      </div>
      {#each group.messages as message (message.id)}
        <MessageItem
          {formatLocale}
          {timeZone}
          {message}
          isOwn={message.senderProfileId === currentProfileId}
          {onreply}
          {onreact}
        />
      {/each}
    {/each}
  {/if}
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-message-list__root {
    display: flex;
    flex-direction: column;
    gap: var(--smrt-spacing-2, 0.375rem);
    overflow-y: auto;
    flex: 1;
    padding: var(--smrt-spacing-4, 1rem) 0;
    min-height: 0;
  }
  .smrt-message-list__empty {
    display: flex;
    align-items: center;
    justify-content: center;
    flex: 1;
  }
  .smrt-message-list__separator {
    display: flex;
    align-items: center;
    justify-content: center;
    padding: var(--smrt-spacing-3, 0.75rem) var(--smrt-spacing-4, 1rem);
  }
  .smrt-message-list__label {
    padding: var(--smrt-spacing-1, 0.25rem) var(--smrt-spacing-3, 0.75rem);
    white-space: nowrap;
  }
}

@layer smrt.theme {
  .smrt-message-list__empty {
    color: var(--smrt-color-on-surface-variant);
    font-size: var(--smrt-typography-body-medium-size, 0.875rem);
  }
  .smrt-message-list__label {
    font-size: var(--smrt-typography-body-small-size, 0.75rem);
    color: var(--smrt-color-on-surface-variant);
    background: var(--smrt-color-surface-container);
    border-radius: var(--smrt-radius-full);
  }
}

</style>
