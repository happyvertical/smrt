<script lang="ts" module>
import type { MessageData } from '../types.js';

export interface Props {
  /** Explicit user format locale; defaults to the active interface locale. */
  formatLocale?: string;
  /** Explicit user time zone; never inferred from language. */
  timeZone?: string;
  /** Message to reply to, shown as quoted text. */
  originalMessage: MessageData;
  /** Reply to all recipients when true; reply to sender only when false. */
  replyAll?: boolean;
  /** Called when user sends the reply. */
  onsend?: (body: string) => void;
  /** Called when user cancels the reply. */
  oncancel?: () => void;
}
</script>

<script lang="ts">
import { captureMessagingFeedback, messagingFeedback } from '../feedback.js';
import { L } from '../strings.js';

  import { formatLocalizedDate, useI18n } from '@happyvertical/smrt-ui/i18n';
  import { Textarea } from '@happyvertical/smrt-ui/forms';
  import { Button } from '@happyvertical/smrt-ui/ui';
  import { M } from '../i18n.js';

  const i18n = useI18n();
const { t } = i18n;

  let {
    formatLocale,
    timeZone,
    originalMessage,
    replyAll = false,
    onsend,
    oncancel,
  }: Props = $props();

  let body = $state('');
  let isSending = $state(false);
  let sendError = $state<Error | string | null>(null);

  const quotedBody = $derived.by(() => {
    const dateStr = originalMessage.date
      ? formatLocalizedDate(new Date(originalMessage.date), { locale: i18n.locale, formatLocale, timeZone, options: { year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', ...{ timeZone } } })
      : t(L['messages.replyform.unknown_date']);
    const from = originalMessage.senderName || originalMessage.senderAddress;
    const lines = (originalMessage.body || '')
      .split('\n')
      .map((l) => `> ${l}`)
      .join('\n');
    return t(L['messages.reply_form.on_wrote'], { date: dateStr, name: from, body: lines });
  });

  async function handleSend() {
    if (isSending) return;
    isSending = true;
    sendError = null;
    try {
      // onsend may be sync or async; awaiting handles both so the button never
      // latches in the "Sending…" state on failure.
      await onsend?.(body);
    } catch (e) {
      sendError = captureMessagingFeedback(e);
    } finally {
      isSending = false;
    }
  }
</script>

<div class="smrt-reply-form__root" data-smrt-component="ReplyForm">
  <div class="smrt-reply-form__header" data-smrt-part="header">
    {t(replyAll ? L['messages.reply_form.reply_all_to'] : L['messages.reply_form.reply_to'], { name: originalMessage.senderName || originalMessage.senderAddress })}
  </div>

  <Textarea
    bind:value={body}
    placeholder={t(M['messages.reply_form.body_placeholder'])}
    rows={5}
  />

  <div class="smrt-reply-form__body" data-smrt-part="body">
    <pre class="smrt-reply-form__content" data-smrt-part="body">{quotedBody}</pre>
  </div>

  {#if sendError}
    <div class="smrt-reply-form__message" role="alert" aria-live="assertive" data-smrt-part="message">
      {t(L['messages.replyform.could_not_send_reply'], { message: messagingFeedback(sendError, t, i18n.hasMessage) })}
    </div>
  {/if}

  <div class="smrt-reply-form__actions" data-smrt-part="actions">
    <Button
      variant="primary"
      disabled={isSending || !body.trim()}
      onclick={handleSend}
    >
      {isSending ? t(L['messages.replyform.sending']) : t(L['messages.replyform.send_reply'])}
    </Button>
    <Button variant="ghost" class="btn-text" onclick={() => oncancel?.()}>
      {t(L['messages.replyform.cancel'])}
    </Button>
  </div>
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-reply-form__root {
    display: flex;
    flex-direction: column;
    gap: var(--smrt-spacing-2);
    padding: var(--smrt-spacing-3);
  }
  .smrt-reply-form__body {
    padding: var(--smrt-spacing-2);
    max-height: 200px;
    overflow-y: auto;
  }
  .smrt-reply-form__content {
    margin: 0;
    white-space: pre-wrap;
  }
  .smrt-reply-form__message {
    padding: var(--smrt-spacing-2) var(--smrt-spacing-3);
  }
  .smrt-reply-form__actions {
    display: flex;
    gap: var(--smrt-spacing-2);
  }
}

@layer smrt.theme {
  .smrt-reply-form__root {
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-md);
    background: var(--smrt-color-surface);
    font-family: var(--smrt-font-family, system-ui);
  }
  .smrt-reply-form__header {
    font-size: var(--smrt-typography-title-small-size);
    color: var(--smrt-color-on-surface-variant);
    font-weight: var(--smrt-typography-weight-medium, 500);
  }
  .smrt-reply-form__body {
    border-inline-start: 3px solid var(--smrt-color-outline-variant);
    background: var(--smrt-color-surface-variant);
    border-radius: 0 var(--smrt-radius-sm) var(--smrt-radius-sm) 0;
  }
  .smrt-reply-form__content {
    font-size: var(--smrt-typography-body-small-size);
    color: var(--smrt-color-on-surface-variant);
    font-family: var(--smrt-font-family, system-ui);
  }
  .smrt-reply-form__message {
    border-radius: var(--smrt-radius-sm);
    background: var(--smrt-color-error-container);
    color: var(--smrt-color-on-error-container);
    font-size: var(--smrt-typography-body-small-size);
  }
  /*
  * Send Reply now uses Button's primary variant directly (dead .btn-primary CSS
  * removed). The Cancel button keeps its neutral on-surface-variant text via
  * `.smrt-reply-form__actions :global(.btn-text)` (Button's ghost uses the primary color) —
  * issue #1589.
  */
  .smrt-reply-form__actions :global(.btn-text) {
    color: var(--smrt-color-on-surface-variant);
  }
}

</style>
