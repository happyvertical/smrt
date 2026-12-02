<script lang="ts">
import '../../i18n/strings.foundation.js';
import { useI18n } from '../../i18n/use-i18n.js';

const i18n = useI18n();
const { t } = i18n;

/**
 * MessageBubble — a single chat message, tokenised and a11y-clean.
 *
 * Two complementary forms share one styled container:
 *
 * - **Bare bubble** (the common case for a message list that renders its own
 *   author/time/reactions around each row): opt into the styling axes by passing
 *   `variant` and/or `own` (plus `content` or a `children` snippet). No header or
 *   labelled group is rendered — unless you also pass an `author` — so it nests
 *   cleanly inside an already-labelled message row without a redundant landmark.
 * - **Self-contained card** (legacy form): pass `role` / `author` / `timestamp`
 *   (and optionally the `reactions` / `actions` snippets) without the styling
 *   axes. A header and a labelled `role="group"` (`<author|role> (<role>)`) are
 *   rendered so assistive tech can announce who sent each message; `author`
 *   falls back to a role label ("You" / "Assistant" / "System").
 *
 * `variant` + `own` are the canonical styling axes. The legacy `role` prop sets
 * the header's role label and derives `variant`/`own` when those are not given.
 */
import type { Snippet } from 'svelte';
import type { ChatMessageRole } from '../../types-generic';

/** Visual tone: a peer message, an assistant message, or a centered notice. */
export type MessageBubbleVariant = 'default' | 'agent' | 'system';

export interface Props {
  /** Visual tone. Canonical styling axis. */
  variant?: MessageBubbleVariant;
  /** Whether the current viewer authored this message — drives alignment + own-color. */
  own?: boolean;
  /**
   * Legacy role. Prefer `variant` + `own`. Sets the header's role label and,
   * when `variant`/`own` are unset, derives them (user → own default, agent →
   * agent, system → system).
   */
  role?: ChatMessageRole;
  /** Plain-text body. Ignored when a `children` snippet is provided. */
  content?: string;
  /** Body snippet (takes precedence over `content`). */
  children?: Snippet;
  /** Display name of the sender. When set, a header + labelled group render. */
  author?: string;
  /** Message time; rendered in a `<time datetime>` element in the header. */
  timestamp?: Date;
  /** Override the visible timestamp text (defaults to a locale time). */
  timestampLabel?: string;
  /** Optional reactions row (e.g. a `ReactionPicker` or reaction chips). */
  reactions?: Snippet;
  /** Optional per-message actions (reply, copy, …). */
  actions?: Snippet;
}

const {
  variant,
  own,
  role = 'user',
  content,
  children,
  author,
  timestamp,
  timestampLabel,
  reactions,
  actions,
}: Props = $props();

const roleNoun = $derived<Record<ChatMessageRole, string>>({
  user: t('ui.message_bubble.user'),
  agent: t('ui.message_bubble.agent'),
  system: t('ui.message_bubble.system'),
});

// `variant`/`own` are canonical; derive them from the legacy `role` only when
// they are not explicitly supplied.
const effectiveVariant = $derived<MessageBubbleVariant>(
  variant ??
    (role === 'agent' ? 'agent' : role === 'system' ? 'system' : 'default'),
);
const effectiveOwn = $derived(own ?? role === 'user');

// The bare-bubble form is signalled by opting into the explicit styling axes
// (`variant`/`own`); the legacy card form (`role`/`author`/`timestamp`) is not.
const isBareForm = $derived(variant !== undefined || own !== undefined);
const headerName = $derived(author ?? roleNoun[role]);
// Render a header + labelled group for the legacy card form, or whenever an
// author is supplied. A bare bubble with no author stays a plain styled
// container (its host row owns the label).
const hasHeader = $derived(author !== undefined || !isBareForm);
const groupLabel = $derived(
  t('ui.message_bubble.group', {
    name: headerName,
    role: t(`ui.message_bubble.role_${role}`),
  }),
);
const isoTime = $derived(timestamp ? timestamp.toISOString() : undefined);
const timeText = $derived(
  timestampLabel ?? timestamp?.toLocaleTimeString(i18n.locale) ?? '',
);
</script>

<div
  class="smrt-message-bubble__root smrt-message-bubble__{effectiveVariant}"
  class:smrt-message-bubble__own={effectiveOwn}
  role={hasHeader ? 'group' : undefined}
  aria-label={hasHeader ? groupLabel : undefined} data-smrt-component="MessageBubble"
>
  {#if hasHeader}
    <div class="smrt-message-bubble__header" data-smrt-part="header">
      <span class="smrt-message-bubble__author" data-smrt-part="author">{headerName}</span>
      {#if timeText}
        <time class="smrt-message-bubble__time" data-smrt-part="time" datetime={isoTime}>{timeText}</time>
      {/if}
    </div>
  {/if}

  <div class="smrt-message-bubble__body" data-smrt-part="body">
    {#if children}
      {@render children()}
    {:else if content !== undefined}
      <p class="smrt-message-bubble__content" data-smrt-part="message">{content}</p>
    {/if}
  </div>

  {#if reactions}
    <div class="smrt-message-bubble__reactions" data-smrt-part="reactions">{@render reactions()}</div>
  {/if}

  {#if actions}
    <div class="smrt-message-bubble__actions" data-smrt-part="actions">{@render actions()}</div>
  {/if}
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-message-bubble__root {
    display: flex;
    flex-direction: column;
    gap: var(--smrt-spacing-1);
    max-width: 75%;
    padding: var(--smrt-spacing-3) var(--smrt-spacing-4);
    word-break: break-word;
  }
  /* system — centered notice. */
  .smrt-message-bubble__system {
    max-width: 100%;
    padding: var(--smrt-spacing-2) var(--smrt-spacing-4);
    align-self: center;
  }
  /* Self-align own messages when laid out in a column (card form). In a host
  row that already aligns own messages this is a harmless no-op. */
  .smrt-message-bubble__own {
    align-self: flex-end;
  }
  .smrt-message-bubble__header {
    display: flex;
    align-items: baseline;
    gap: var(--smrt-spacing-2);
  }
  .smrt-message-bubble__body {
    white-space: pre-wrap;
    word-break: break-word;
  }
  .smrt-message-bubble__content {
    margin: 0;
    white-space: pre-wrap;
  }
  .smrt-message-bubble__reactions,
  .smrt-message-bubble__actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--smrt-spacing-1);
  }
}

@layer smrt.theme {
  .smrt-message-bubble__root {
    border-radius: var(--smrt-radius-large);
    font-size: var(--smrt-typography-body-medium-size, 0.875rem);
    line-height: 1.4;
  }
  /* default — a peer message; `own` is the current viewer's message. */
  .smrt-message-bubble__default {
    background: var(--smrt-color-surface-container);
    color: var(--smrt-color-on-surface);
    border-bottom-left-radius: var(--smrt-radius-small);
  }
  .smrt-message-bubble__default.smrt-message-bubble__own {
    background: var(--smrt-color-primary);
    color: var(--smrt-color-on-primary);
    border-bottom-right-radius: var(--smrt-radius-small);
    border-bottom-left-radius: var(--smrt-radius-large);
  }
  /* agent — assistant message, accented on the leading edge. */
  .smrt-message-bubble__agent {
    background: var(--smrt-color-tertiary-container);
    color: var(--smrt-color-on-tertiary-container);
    border-bottom-left-radius: var(--smrt-radius-small);
    border-left: 3px solid var(--smrt-color-tertiary);
  }
  .smrt-message-bubble__agent.smrt-message-bubble__own {
    border-left: none;
    border-right: 3px solid var(--smrt-color-tertiary);
    border-bottom-right-radius: var(--smrt-radius-small);
    border-bottom-left-radius: var(--smrt-radius-large);
  }
  /* system — centered notice. */
  .smrt-message-bubble__system {
    background: transparent;
    color: var(--smrt-color-on-surface-variant);
    text-align: center;
    font-size: var(--smrt-typography-body-small-size, 0.75rem);
    border-radius: 0;
  }
  .smrt-message-bubble__author {
    font-weight: var(--smrt-typography-weight-semibold, 600);
    font-size: var(--smrt-typography-label-large-size, 0.875rem);
  }
  .smrt-message-bubble__time {
    font-size: var(--smrt-typography-label-small-size, 0.6875rem);
    color: var(--smrt-color-on-surface-variant);
    opacity: 0.8;
  }
}

</style>
