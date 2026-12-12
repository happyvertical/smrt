<script lang="ts">
import { useI18n as useShellI18n } from '@happyvertical/smrt-ui/i18n';
import { M as ShellM } from '../i18n/messages.js';
import {
  formatSupportDate,
  type SupportAlertKey,
  supportCategoryKey,
  supportErrorKey,
} from './localization.js';

const shellI18n = useShellI18n();
const shellT = shellI18n.t;

import type {
  SupportSubmissionView,
  SupportUserSubmissionSummary,
} from '@happyvertical/smrt-support-contract';
import {
  createSupportApi,
  newSupportId,
  type SupportApi,
  type SupportMedia,
} from './api.js';
import VoiceNoteInput from './VoiceNoteInput.svelte';
import { voiceMedia } from './voice-media.js';

export interface Props {
  /** A shared client. Default: one built from `basePath` and `fetch`. */
  api?: SupportApi;
  /** Where the kit mounted its routes. Default `/api/support`. */
  basePath?: string;
  fetch?: typeof fetch;
  heading?: string;
  /** Show the visible heading above this section. */
  showHeading?: boolean;
  /** Set false when hidden to release the microphone while preserving the draft. */
  active?: boolean;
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
  showHeading = true,
  active = true,
  timeZone = 'UTC',
}: Props = $props();

const client: SupportApi = $derived(
  api ?? createSupportApi({ basePath, fetch: fetchImpl }),
);

const voiceDisclosureId = $props.id();
let requests = $state<SupportUserSubmissionSummary[]>([]);
let loading = $state(true);
let alertKey = $state<SupportAlertKey | null>(null);
let openId = $state<string | null>(null);
let detail = $state<SupportSubmissionView | null>(null);
let replyText = $state('');
let voiceNote = $state<Blob | null>(null);
let recording = $state(false);
let openAttempt = 0;
let sending = $state(false);
const supportsVoiceReplies = $derived(!!client.replyWithVoice);
const voiceUnavailable = $derived(!!voiceNote && !supportsVoiceReplies);
let pendingReply:
  | {
      retryScope: object;
      submissionId: string;
      text: string;
      clip: Blob | null;
      audio?: SupportMedia;
      messageId: string;
    }
  | undefined;

async function load() {
  loading = true;
  alertKey = null;
  try {
    requests = (await client.list()).submissions;
  } catch (caught) {
    alertKey = supportErrorKey(
      caught,
      ShellM['product_kit.my_requests.could_not_load_your_requests'],
    );
  } finally {
    loading = false;
  }
}

async function open(submissionId: string) {
  if (sending) return;
  const attempt = ++openAttempt;
  const previous = openId;
  pendingReply = undefined;
  replyText = '';
  voiceNote = null;
  detail = null;
  alertKey = null;
  if (previous === submissionId) {
    openId = null;
    return;
  }
  openId = submissionId;
  try {
    const item = await client.get(submissionId);
    if (attempt === openAttempt) detail = item;
  } catch (caught) {
    if (attempt !== openAttempt) return;
    alertKey = supportErrorKey(
      caught,
      ShellM['product_kit.my_requests.could_not_open_this_request'],
    );
  }
}

async function sendReply(event: SubmitEvent) {
  event.preventDefault();
  const text = replyText.trim();
  const submissionId = openId;
  const submissionClient = client;
  const retryScope = submissionClient.retryScope ?? submissionClient;
  const sendVoice = submissionClient.replyWithVoice;
  const clip = voiceNote;
  if (
    !active ||
    !submissionId ||
    sending ||
    recording ||
    voiceUnavailable ||
    (!text && !clip)
  )
    return;
  sending = true;
  alertKey = null;
  try {
    if (
      pendingReply?.retryScope !== retryScope ||
      pendingReply.submissionId !== submissionId ||
      pendingReply.text !== text ||
      pendingReply.clip !== clip
    ) {
      pendingReply = {
        retryScope,
        submissionId,
        text,
        clip,
        audio: clip ? await voiceMedia(clip) : undefined,
        messageId: newSupportId('msg'),
      };
    }
    const { audio, messageId } = pendingReply;
    if (audio && sendVoice) {
      await sendVoice.call(
        submissionClient,
        submissionId,
        text,
        audio,
        messageId,
      );
    } else {
      await submissionClient.reply(submissionId, text, messageId);
    }
    pendingReply = undefined;
    replyText = '';
    voiceNote = null;
    detail = await client.get(submissionId);
    await load();
  } catch (caught) {
    alertKey = supportErrorKey(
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
  {#if showHeading}<h2>{translatedheading}</h2>{/if}
  {#if alertKey}<p role="alert">{shellT(alertKey)}</p>{/if}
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
            disabled={sending}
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
                    {#each entry.attachments ?? [] as attachment (attachment.id)}
                      {#if attachment.kind === 'audio'}
                        <p>{shellT(ShellM['product_kit.voice.attached'])}</p>
                        {#if attachment.transcript && attachment.transcript !== entry.body}
                          <p>{attachment.transcript}</p>
                        {/if}
                      {/if}
                    {/each}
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
                {#if supportsVoiceReplies || voiceNote}
                  <VoiceNoteInput
                    bind:voiceNote
                    bind:busy={recording}
                    {active}
                    canAttach={supportsVoiceReplies}
                    disabled={sending}
                    canTranscribe={!replyText.trim()}
                    transcribe={client.transcribe?.bind(client)}
                    ontranscribed={(text) => (replyText = text)}
                  />
                {/if}
                {#if voiceNote}
                  <p id={voiceDisclosureId}>
                    {shellT(voiceUnavailable ? ShellM['product_kit.voice.capability_lost'] : ShellM['product_kit.voice.reply_transcription_disclosure'])}
                  </p>
                {/if}
                <button type="submit" disabled={!active || sending || recording || voiceUnavailable || (!replyText.trim() && !voiceNote)}
                  aria-describedby={voiceNote ? voiceDisclosureId : undefined}>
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
    gap: 0.75rem;
  }
  label {
    display: grid;
    gap: 0.25rem;
  }
  textarea {
    box-sizing: border-box;
    inline-size: 100%;
  }
}
@layer smrt.theme {
  .smrt-support-requests__root li > button {
    text-align: start;
  }
}
</style>
