<script lang="ts">
import type {
  SupportSubmissionView,
  SupportUserSubmissionSummary,
} from '@happyvertical/smrt-support-contract';
import {
  createSupportApi,
  SUPPORT_CATEGORY_LABELS,
  type SupportApi,
} from './api.js';

export interface Props {
  /** A shared client. Default: one built from `basePath` and `fetch`. */
  api?: SupportApi;
  /** Where the kit mounted its routes. Default `/api/support`. */
  basePath?: string;
  fetch?: typeof fetch;
  heading?: string;
}

const STATUS_LABELS: Record<string, string> = {
  received: 'Received',
  in_progress: 'In progress',
  waiting_on_you: 'Waiting on you',
  resolved: 'Resolved',
  closed: 'Closed',
};

let {
  api,
  basePath,
  fetch: fetchImpl,
  heading = 'My requests',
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
  return caught instanceof Error && caught.message ? caught.message : fallback;
}

async function load() {
  loading = true;
  error = '';
  try {
    requests = (await client.list()).submissions;
  } catch (caught) {
    error = message(caught, 'Could not load your requests.');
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
    error = message(caught, 'Could not open this request.');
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
    error = message(caught, 'Could not send your reply.');
  } finally {
    sending = false;
  }
}

$effect(() => {
  // Reload when the client changes (a different base path or session).
  void client;
  void load();
});
</script>

<section
  aria-label={heading}
  class="smrt-support-requests__root"
  data-smrt-component="MyRequests"
>
  <h2>{heading}</h2>
  {#if error}<p role="alert">{error}</p>{/if}
  {#if loading}
    <p role="status">Loading...</p>
  {:else if requests.length === 0}
    <p data-smrt-part="empty">You have not sent any requests yet.</p>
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
              {SUPPORT_CATEGORY_LABELS[item.category]} ·
              {STATUS_LABELS[item.status] ?? item.status}
              {#if item.lastOutboundAt} · Support replied{/if}
            </small>
          </button>
          {#if openId === item.submissionId}
            {#if detail}
              <ol data-smrt-part="timeline">
                {#each detail.timeline as entry (entry.id)}
                  <li data-direction={entry.direction}>
                    <strong>
                      {entry.direction === 'outbound' ? 'Support' : 'You'}
                    </strong>
                    <p>{entry.body}</p>
                    <time datetime={entry.occurredAt}>{entry.occurredAt}</time>
                  </li>
                {/each}
              </ol>
              <form onsubmit={sendReply}>
                <label>
                  Reply
                  <textarea
                    bind:value={replyText}
                    rows="3"
                    maxlength="8000"
                  ></textarea>
                </label>
                <button type="submit" disabled={sending || !replyText.trim()}>
                  {sending ? 'Sending...' : 'Send reply'}
                </button>
              </form>
            {:else}
              <p role="status">Loading...</p>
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
