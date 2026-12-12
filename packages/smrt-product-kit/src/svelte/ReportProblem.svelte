<script lang="ts">
import { useI18n as useShellI18n } from '@happyvertical/smrt-ui/i18n';
import { M as ShellM } from '../i18n/messages.js';
import {
  type SupportAlertKey,
  supportCategoryKey,
  supportErrorKey,
} from './localization.js';

const shellI18n = useShellI18n();
const shellT = shellI18n.t;

import type {
  SupportCategory,
  SupportSubmitResponse,
} from '@happyvertical/smrt-support-contract';
import { untrack } from 'svelte';
import {
  createSupportApi,
  newSupportId,
  SUPPORT_CATEGORY_VALUES,
  type SubmitSupportInput,
  type SupportApi,
  SupportClientError,
} from './api.js';
import { blobToBase64, gatherDiagnostics } from './diagnostics.js';
import VoiceNoteInput from './VoiceNoteInput.svelte';
import { voiceMedia } from './voice-media.js';

export interface Props {
  /** A shared client. Default: one built from `basePath` and `fetch`. */
  api?: SupportApi;
  /** Where the kit mounted its routes. Default `/api/support`. */
  basePath?: string;
  fetch?: typeof fetch;
  /** Categories offered. Default: every contract category. */
  categories?: readonly SupportCategory[];
  defaultCategory?: SupportCategory;
  heading?: string;
  /** Show the visible heading above this section. */
  showHeading?: boolean;
  /** Set false when hidden to release the microphone while preserving the draft. */
  active?: boolean;
  /** Sent as the report's version, platform and build. */
  clientInfo?: { version?: string; platform?: string; build?: string };
  /** Product-specific fields added to the auto-gathered diagnostics. */
  diagnosticsExtra?: () => Record<string, unknown>;
  /** Called after Work accepted the report. */
  onsubmitted?: (result: SupportSubmitResponse) => void;
}

const ACCEPTED_IMAGES = ['image/png', 'image/jpeg', 'image/webp'];
const MAX_SCREENSHOT_BYTES = 8 * 1024 * 1024;

let {
  api,
  basePath,
  fetch: fetchImpl,
  categories = SUPPORT_CATEGORY_VALUES,
  defaultCategory = 'bug',
  heading,
  showHeading = true,
  active = true,
  clientInfo,
  diagnosticsExtra,
  onsubmitted,
}: Props = $props();

const client: SupportApi = $derived(
  api ?? createSupportApi({ basePath, fetch: fetchImpl }),
);

const voiceDisclosureId = $props.id();
const supportsVoiceReports = $derived(client.supportsVoiceReports === true);
let category = $state<SupportCategory>(untrack(() => defaultCategory));
let description = $state('');
let includeDiagnostics = $state(true);
let screenshot = $state<File | null>(null);
let voiceNote = $state<Blob | null>(null);
let recording = $state(false);
let sending = $state(false);
let alertKey = $state<SupportAlertKey | null>(null);
let sent = $state<SupportSubmitResponse | null>(null);
const voiceUnavailable = $derived(!!voiceNote && !supportsVoiceReports);
let pendingReport = $state.raw<
  | {
      retryScope: object;
      withDiagnostics: boolean;
      screenshot: File | null;
      clip: Blob | null;
      payload: SubmitSupportInput;
    }
  | undefined
>(undefined);
const replayableReport = $derived(
  pendingReport?.retryScope === (client.retryScope ?? client) &&
    pendingReport.payload.category === category &&
    pendingReport.payload.description === description.trim() &&
    pendingReport.withDiagnostics === includeDiagnostics &&
    pendingReport.screenshot === screenshot &&
    pendingReport.clip === voiceNote
    ? pendingReport
    : undefined,
);
let diagnosticPreview = $state<Record<string, unknown>>({});
const diagnostics = $derived(
  replayableReport?.payload.diagnostics ?? diagnosticPreview,
);

$effect(() => {
  diagnosticPreview = gatherDiagnostics({ extra: diagnosticsExtra?.() });
});

function pickScreenshot(event: Event) {
  const input = event.currentTarget as HTMLInputElement;
  const file = input.files?.[0] ?? null;
  alertKey = null;
  if (file && !ACCEPTED_IMAGES.includes(file.type)) {
    alertKey =
      ShellM[
        'product_kit.report_problem.the_screenshot_must_be_a_png_jpeg_or_webp_image'
      ];
    input.value = '';
    screenshot = null;
    return;
  }
  if (file && file.size > MAX_SCREENSHOT_BYTES) {
    alertKey =
      ShellM['product_kit.report_problem.the_screenshot_is_larger_than_8_mib'];
    input.value = '';
    screenshot = null;
    return;
  }
  screenshot = file;
}

async function submit(event: SubmitEvent) {
  event.preventDefault();
  if (sending || recording || !active || voiceUnavailable) return;
  const text = description.trim();
  const submissionClient = client;
  const clip = voiceNote;
  if (!text && !clip) {
    alertKey = supportsVoiceReports
      ? ShellM['product_kit.voice.report_required']
      : ShellM['product_kit.report_problem.tell_us_what_happened'];
    return;
  }
  sending = true;
  alertKey = null;
  const replay = replayableReport;
  try {
    const image = screenshot;
    const reportCategory = category;
    const withDiagnostics = includeDiagnostics;
    let report = replay;
    if (!report) {
      // Snapshot host-provided fields and capture browser diagnostics once per intent.
      const submittedClientInfo = clientInfo && { ...clientInfo };
      const captured = withDiagnostics
        ? (JSON.parse(
            JSON.stringify(gatherDiagnostics({ extra: diagnosticsExtra?.() })),
          ) as Record<string, unknown>)
        : undefined;
      const [media, audio] = await Promise.all([
        image
          ? blobToBase64(image).then((base64) => ({
              mimeType: image.type,
              base64,
            }))
          : undefined,
        clip ? voiceMedia(clip) : undefined,
      ]);
      report = {
        retryScope: submissionClient.retryScope ?? submissionClient,
        withDiagnostics,
        screenshot: image,
        clip,
        payload: {
          submissionId: newSupportId('sub'),
          category: reportCategory,
          description: text,
          ...(submittedClientInfo ? { clientInfo: submittedClientInfo } : {}),
          ...(captured ? { diagnostics: captured } : {}),
          ...(media ? { screenshot: media } : {}),
          ...(audio ? { voiceNote: audio } : {}),
        },
      };
    }
    pendingReport = report;
    const result = await submissionClient.submit(report.payload);
    pendingReport = undefined;
    sent = result;
    voiceNote = null;
    onsubmitted?.(result);
  } catch (caught) {
    // A rejection on a replay doesn't determine whether the first write reached Work.
    if (
      !replay &&
      caught instanceof SupportClientError &&
      (caught.status === 400 || caught.status === 413)
    ) {
      pendingReport = undefined;
    }
    alertKey = supportErrorKey(
      caught,
      ShellM['product_kit.report_problem.could_not_send_your_report_try_again'],
    );
  } finally {
    sending = false;
  }
}

function startOver() {
  sent = null;
  description = '';
  screenshot = null;
  category = defaultCategory;
}
const translatedheading = $derived(
  heading ?? shellT(ShellM['product_kit.report_problem.report_a_problem']),
);
</script>

<section
  aria-label={translatedheading}
  class="smrt-support-report__root"
  data-smrt-component="ReportProblem"
>
  {#if showHeading}<h2>{translatedheading}</h2>{/if}
  {#if sent}
    <p role="status" data-smrt-part="confirmation">
      {shellT(ShellM['product_kit.report.confirmation'], {caseNumber: sent.caseNumber})}
    </p>
    <button type="button" onclick={startOver}>{shellT(ShellM["product_kit.report_problem.report_another_problem"])}</button>
  {:else}
    <form onsubmit={submit}>
      <label>
        {shellT(ShellM["product_kit.report_problem.what_is_this_about"])}
        <select bind:value={category}>
          {#each categories as value (value)}
            <option {value}>{shellT(supportCategoryKey(value))}</option>
          {/each}
        </select>
      </label>
      <label>
        {shellT(ShellM["product_kit.report_problem.what_happened"])}
        <textarea
          bind:value={description}
          rows="5"
          maxlength="8000"
        ></textarea>
      </label>
      <label>
        {shellT(ShellM["product_kit.report_problem.screenshot_optional"])}
        <span class="smrt-support-report__file">
          <span>{shellT(ShellM['product_kit.screenshot.choose'])}</span>
          <span>{screenshot?.name ?? shellT(ShellM['product_kit.screenshot.none'])}</span>
          <input type="file" aria-label={shellT(ShellM['product_kit.report_problem.screenshot_optional'])} accept={ACCEPTED_IMAGES.join(',')} onchange={pickScreenshot} />
        </span>
      </label>
      {#if supportsVoiceReports || voiceNote}
        <VoiceNoteInput
          bind:voiceNote
          bind:busy={recording}
          {active}
          canAttach={supportsVoiceReports}
          disabled={sending}
          canTranscribe={!description.trim()}
          transcribe={client.transcribe?.bind(client)}
          ontranscribed={(text) => (description = text)}
        />
      {/if}
      <label class="smrt-support-report__check">
        <input type="checkbox" bind:checked={includeDiagnostics} />
        {shellT(ShellM["product_kit.report_problem.include_diagnostics"])}
      </label>
      {#if includeDiagnostics}
        <details>
          <summary>{shellT(ShellM["product_kit.report_problem.what_would_be_sent"])}</summary>
          <pre data-smrt-part="diagnostics">{JSON.stringify(
              diagnostics,
              null,
              2,
            )}</pre>
        </details>
      {/if}
      {#if alertKey}<p role="alert">{shellT(alertKey)}</p>{/if}
      {#if voiceNote}
        <p id={voiceDisclosureId}>
          {shellT(voiceUnavailable ? ShellM['product_kit.voice.capability_lost'] : ShellM['product_kit.voice.report_transcription_disclosure'])}
        </p>
      {/if}
      <button type="submit" disabled={!active || sending || recording || voiceUnavailable}
        aria-describedby={voiceNote ? voiceDisclosureId : undefined}>
        {sending ? shellT(ShellM["product_kit.report_problem.sending"]) : shellT(ShellM["product_kit.report_problem.send_report"])}
      </button>
    </form>
  {/if}
</section>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
 .smrt-support-report__file { position:relative; display:flex; flex-wrap:wrap; gap:.5rem; padding:.5rem; }
 .smrt-support-report__file span { overflow-wrap:anywhere; min-inline-size:0; }
 .smrt-support-report__file input { position:absolute; inset:0; opacity:0; inline-size:100%; block-size:100%; cursor:pointer; }

  .smrt-support-report__root {
    display: grid;
    gap: 0.75rem;
    max-width: 36rem;
  }
  form {
    display: grid;
    gap: 0.75rem;
  }
  label {
    display: grid;
    gap: 0.25rem;
  }
  .smrt-support-report__check {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }
  pre {
    overflow: auto;
    max-height: 12rem;
  }
}
@layer smrt.theme {
  .smrt-support-report__file { border: var(--smrt-hairline); }
  .smrt-support-report__file:focus-within {
    outline: var(--smrt-focus-ring-width) solid var(--smrt-focus-ring-color);
    outline-offset: var(--smrt-focus-ring-offset);
  }
  pre {
    font-size: 0.8em;
  }
}
</style>
