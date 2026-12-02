<script lang="ts">
/**
 * ThreadView - Conversation thread with collapsible messages
 */
import { formatLocalizedDate, useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button } from '@happyvertical/smrt-ui/ui';
import { M } from '../i18n.messages.js';
import { L } from '../strings.js';
import type { MessageData } from '../types.js';
import MessageDetail from './MessageDetail.svelte';

const i18n = useI18n();
const { t } = i18n;

export interface Props {
  /** Explicit user format locale; defaults to the active interface locale. */
  formatLocale?: string;
  /** Explicit user time zone; never inferred from language. */
  timeZone?: string;
  /** Messages in the thread to display. */
  messages: MessageData[];
  /** ID of the currently active or expanded message. */
  activeMessageId?: string;
  /** Set of message IDs to start in collapsed state. */
  initialCollapsed?: Set<string>;
  /** Called when user clicks on a message to expand it. */
  onmessageclick?: (message: MessageData) => void;
  /** Called when user clicks reply on a message. */
  onreply?: (message: MessageData) => void;
}

const {
  formatLocale,
  timeZone,
  messages,
  activeMessageId,
  initialCollapsed = new Set<string>(),
  onmessageclick,
  onreply,
}: Props = $props();

function getInitialThreadState() {
  return {
    collapsed: new Set(initialCollapsed),
    initialCollapsed,
  };
}

const initialThreadState = getInitialThreadState();
let collapsed: Set<string> = $state(initialThreadState.collapsed);
let appliedInitialCollapsed: Set<string> | undefined =
  initialThreadState.initialCollapsed;

$effect(() => {
  if (appliedInitialCollapsed === initialCollapsed) {
    return;
  }

  appliedInitialCollapsed = initialCollapsed;
  collapsed = new Set(initialCollapsed);
});

function handleMessageClick(event: MouseEvent, message: MessageData) {
  // MessageDetail renders its own Reply/Forward/Delete buttons inside this
  // role="button" wrapper. Ignore clicks that originate inside an interactive
  // control so only the message surface itself fires onmessageclick.
  const target = event.target as HTMLElement | null;
  if (target?.closest('button, a, input, select, textarea')) {
    return;
  }
  onmessageclick?.(message);
}

function handleMessageKeydown(event: KeyboardEvent, message: MessageData) {
  if (event.target !== event.currentTarget) {
    return;
  }

  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    onmessageclick?.(message);
  }
}

function toggleCollapse(messageId: string) {
  if (collapsed.has(messageId)) {
    collapsed.delete(messageId);
  } else {
    collapsed.add(messageId);
  }
  collapsed = new Set(collapsed);
}

const _sortedMessages = $derived(
  [...messages].sort((a, b) => {
    const dateA =
      typeof a.date === 'string'
        ? new Date(a.date).getTime()
        : a.date?.getTime() || 0;
    const dateB =
      typeof b.date === 'string'
        ? new Date(b.date).getTime()
        : b.date?.getTime() || 0;
    return dateA - dateB;
  }),
);
</script>

<div class="smrt-thread-view__root" role="list" aria-label={t(M['messages.thread_view.conversation_thread'])} data-smrt-component="ThreadView">
  {#each _sortedMessages as message, i (message.id)}
    <div
      class="smrt-thread-view__message"
      class:smrt-thread-view__active={message.id === activeMessageId}
      class:smrt-thread-view__collapsed={collapsed.has(message.id)}
      role="listitem"
      data-smrt-part="row"
    >
      {#if collapsed.has(message.id)}
        <Button
          variant="ghost"
          fullWidth
          class="collapsed-header"
          onclick={() => toggleCollapse(message.id)}
        >
          <span class="smrt-thread-view__sender" data-smrt-part="author">
            {message.senderName || message.senderAddress}
          </span>
          <span class="smrt-thread-view__preview" data-smrt-part="panel">
            {message.body?.slice(0, 80) || t(L['messages.threadview.no_content'])}...
          </span>
          <span class="smrt-thread-view__date" data-smrt-part="time">
            {formatLocalizedDate(message.date, { locale: i18n.locale, formatLocale, timeZone, fallback: '' })}
          </span>
        </Button>
      {:else}
        <div class="smrt-thread-view__content" data-smrt-part="body">
          {#if messages.length > 1}
            <Button
              variant="ghost"
              class="collapse-btn"
              onclick={() => toggleCollapse(message.id)}
              title={t(M['messages.thread_view.collapse'])}
              aria-label={t(M['messages.thread_view.collapse_message'])}
            >
              ▼
            </Button>
          {/if}
          {#if onmessageclick}
            <div
              role="button"
              tabindex="0"
              onclick={(event) => handleMessageClick(event, message)}
              onkeydown={(event) => handleMessageKeydown(event, message)}
            >
              <MessageDetail
            {formatLocale}
            {timeZone}
                {message}
                onreply={onreply}
              />
            </div>
          {:else}
            <div>
              <MessageDetail
            {formatLocale}
            {timeZone}
                {message}
                onreply={onreply}
              />
            </div>
          {/if}
        </div>
      {/if}

      {#if i < _sortedMessages.length - 1}
        <div class="smrt-thread-view__connector" data-smrt-part="marker"></div>
      {/if}
    </div>
  {/each}
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-thread-view__root {
    display: flex;
    flex-direction: column;
    gap: 0;
  }
  .smrt-thread-view__message {
    position: relative;
  }
  .smrt-thread-view__connector {
    width: 2px;
    height: 1rem;
    margin-inline-start: 1.5rem;
  }
  .smrt-thread-view__content {
    position: relative;
  }
  /*
  * The collapse toggle and collapsed header now render through smrt-ui's
  * <Button variant="ghost">. The <button> is emitted inside the Button child,
  * so anchoring on the real `.smrt-thread-view__content` / `.smrt-thread-view__message` elements and
  * piercing with `:global(...)` keeps the original positioning and styling
  * (issue #1589).
  */
  .smrt-thread-view__content :global(.collapse-btn) {
    position: absolute;
    top: 0.75rem;
    inset-inline-end: 0.75rem;
    z-index: 1;
    padding: 0.25rem;
  }
  .smrt-thread-view__message :global(.collapsed-header) {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    width: 100%;
    padding: 0.75rem;
  }
  .smrt-thread-view__sender {
    flex-shrink: 0;
  }
  .smrt-thread-view__preview {
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .smrt-thread-view__date {
    flex-shrink: 0;
  }
}

@layer smrt.theme {
  .smrt-thread-view__active {
    box-shadow: -3px 0 0 0 var(--smrt-color-primary);
  }
  .smrt-thread-view__connector {
    background: var(--smrt-color-outline-variant);
  }
  /*
  * The collapse toggle and collapsed header now render through smrt-ui's
  * <Button variant="ghost">. The <button> is emitted inside the Button child,
  * so anchoring on the real `.smrt-thread-view__content` / `.smrt-thread-view__message` elements and
  * piercing with `:global(...)` keeps the original positioning and styling
  * (issue #1589).
  */
  .smrt-thread-view__content :global(.collapse-btn) {
    border: none;
    background: none;
    font-size: var(--smrt-typography-label-medium-size, 0.75rem);
    color: var(--smrt-color-on-surface-variant);
    border-radius: var(--smrt-radius-small, 0.25rem);
  }
  .smrt-thread-view__content :global(.collapse-btn):hover {
    background: var(--smrt-color-surface-variant);
  }
  .smrt-thread-view__message :global(.collapsed-header) {
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-medium, 0.5rem);
    background: var(--smrt-color-surface-variant);
    text-align: start;
    color: inherit;
    font: inherit;
  }
  .smrt-thread-view__message :global(.collapsed-header):hover {
    background: color-mix(in srgb, var(--smrt-color-surface-variant) 92%, var(--smrt-color-shadow));
  }
  .smrt-thread-view__sender {
    font: var(--smrt-typography-body-medium-font, 0.875rem / 1.25 sans-serif);
    font-weight: var(--smrt-typography-weight-medium, 500);
  }
  .smrt-thread-view__preview {
    font: var(--smrt-typography-body-small-font, 0.75rem / 1.33 sans-serif);
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-thread-view__date {
    font: var(--smrt-typography-label-small-font, 500 0.6875rem / 1 sans-serif);
    color: var(--smrt-color-on-surface-variant);
  }
}

</style>
