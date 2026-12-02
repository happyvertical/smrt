<script lang="ts">
import { useI18n as useShellI18n } from '@happyvertical/smrt-ui/i18n';
import { M as ShellM } from '../i18n/messages.js';
import { localizeStoredMessage } from '../i18n/stored.js';
import {
  formatSupportDate,
  supportCategoryKey,
  supportError,
} from './localization.js';

const shellI18n = useShellI18n();
const shellT = shellI18n.t;

import type {
  SupportSubmissionView,
  SupportUserSubmissionSummary,
} from '@happyvertical/smrt-support-contract';
import { createSupportApi, type SupportApi } from './api.js';

export interface Props {
  /** A shared client. Default: one built from `basePath` and `fetch`. */
  api?: SupportApi;
  /** Where the kit mounted its routes. Default `/api/support`. */
  basePath?: string;
  fetch?: typeof fetch;
  heading?: string;
  /** Explicit display time zone; defaults to UTC. */
  timeZone?: string;
}

const STATUS_LABELS: Record<string, string> = $derived({
  received: shellT(ShellM['product_kit.my_requests.received']),
  in_progress: shellT(ShellM['product_kit.my_requests.in_progress']),
  waiting_on_you: shellT(ShellM['product_kit.my_requests.waiting_on_you']),
  resolved: shellT(ShellM['product_kit.my_requests.resolved']),
  closed: shellT(ShellM['product_kit.my_requests.closed']),
});

let {
  api,
  basePath,
  fetch: fetchImpl,
  heading,
  timeZone = 'UTC',
}: Props = $props();

const client: SupportApi = $derived(
  api ?? createSupportApi({ basePath, fetch: fetchImpl }),
);

let requests = $state<SupportUserSubmissionSummary[]>([]);
let loading = $state(true);
let error = $state('');
let openId = $state<string | null>(null);
let detail = $state<SupportSubmissionView | null>(null);
let replyText = $state('');
let sending = $state(false);

function message(caught: unknown, fallback: string): string {
  return supportError(caught, shellT, fallback);
}

async function load() {
  loading = true;
  error = '';
  try {
    requests = (await client.list()).submissions;
  } catch (caught) {
    error = message(
      caught,
      ShellM['product_kit.my_requests.could_not_load_your_requests'],
    );
  } finally {
    loading = false;
  }
}

async function open(submissionId: string) {
  if (openId === submissionId) {
    openId = null;
    detail = null;
    return;
  }
  openId = submissionId;
  detail = null;
  error = '';
  try {
    detail = await client.get(submissionId);
  } catch (caught) {
    error = message(
      caught,
      ShellM['product_kit.my_requests.could_not_open_this_request'],
    );
  }
}

async function sendReply(event: SubmitEvent) {
  event.preventDefault();
  const text = replyText.trim();
  if (!openId || !text || sending) return;
  sending = true;
  error = '';
  try {
    await client.reply(openId, text);
    replyText = '';
    detail = await client.get(openId);
    await load();
  } catch (caught) {
    error = message(
      caught,
      ShellM['product_kit.my_requests.could_not_send_your_reply'],
    );
  } finally {
    sending = false;
  }
}

$effect(() => {
  // Reload when the client changes (a different base path or session).
  void client;
  void load();
});
const translatedheading = $derived(
  heading ?? shellT(ShellM['product_kit.my_requests.my_requests']),
);
</script>

<section
  aria-label={translatedheading}
  class="smrt-support-requests__root"
  data-smrt-component="MyRequests"
>
  <h2>{translatedheading}</h2>
  {#if error}<p role="alert">{localizeStoredMessage(error,shellT)}</p>{/if}
  {#if loading}
    <p role="status">{shellT(ShellM["product_kit.my_requests.loading"])}</p>
  {:else if requests.length === 0}
    <p data-smrt-part="empty">{shellT(ShellM["product_kit.my_requests.you_have_not_sent_any_requests_yet"])}</p>
  {:else}
    <ul>
      {#each requests as item (item.submissionId)}
        <li>
          <button
            type="button"
            aria-expanded={openId === item.submissionId}
            onclick={() => open(item.submissionId)}
          >
            <span>{item.subject}</span>
            <small>
              {item.caseNumber} ·
              {shellT(supportCategoryKey(item.category))} ·
              {STATUS_LABELS[item.status] ?? shellT(ShellM['product_kit.status.unknown'])}
              {#if item.lastOutboundAt} {shellT(ShellM["product_kit.my_requests.support_replied"])}{/if}
            </small>
          </button>
          {#if openId === item.submissionId}
            {#if detail}
              <ol data-smrt-part="timeline">
                {#each detail.timeline as entry (entry.id)}
                  <li data-direction={entry.direction}>
                    <strong>
                      {entry.direction === 'outbound' ? shellT(ShellM["product_kit.my_requests.support"]) : shellT(ShellM["product_kit.my_requests.you"])}
                    </strong>
                    <p>{entry.body}</p>
                    <time datetime={entry.occurredAt}>{formatSupportDate(entry.occurredAt,shellI18n.locale,timeZone,shellT)}</time>
                  </li>
                {/each}
              </ol>
              <form onsubmit={sendReply}>
                <label>
                  {shellT(ShellM["product_kit.my_requests.reply"])}
                  <textarea
                    bind:value={replyText}
                    rows="3"
                    maxlength="8000"
                  ></textarea>
                </label>
                <button type="submit" disabled={sending || !replyText.trim()}>
                  {sending ? shellT(ShellM["product_kit.my_requests.sending"]) : shellT(ShellM["product_kit.my_requests.send_reply"])}
                </button>
              </form>
            {:else}
              <p role="status">{shellT(ShellM["product_kit.my_requests.loading"])}</p>
            {/if}
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</section>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-support-requests__root ul,
  .smrt-support-requests__root ol {
    display: grid;
    gap: 0.5rem;
    padding: 0;
    list-style: none;
  }
  .smrt-support-requests__root li > button {
    display: grid;
    width: 100%;
  }
  form {
    display: grid;
    gap: 0.5rem;
  }
}
@layer smrt.theme {
  .smrt-support-requests__root li > button {
    text-align: start;
  }
}
</style>
