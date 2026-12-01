<script lang="ts">
import type {
  SupportCategory,
  SupportSubmitResponse,
} from '@happyvertical/smrt-support-contract';
import { untrack } from 'svelte';
import {
  createSupportApi,
  SUPPORT_CATEGORY_LABELS,
  SUPPORT_CATEGORY_VALUES,
  type SupportApi,
  type SupportMedia,
} from './api.js';
import { blobToBase64, gatherDiagnostics } from './diagnostics.js';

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
  heading = 'Report a problem',
  clientInfo,
  diagnosticsExtra,
  onsubmitted,
}: Props = $props();

const client: SupportApi = $derived(
  api ?? createSupportApi({ basePath, fetch: fetchImpl }),
);

let category = $state<SupportCategory>(untrack(() => defaultCategory));
let description = $state('');
let includeDiagnostics = $state(true);
let screenshot = $state<File | null>(null);
let diagnostics = $state<Record<string, unknown>>({});
let sending = $state(false);
let error = $state('');
let sent = $state<SupportSubmitResponse | null>(null);

function refreshDiagnostics() {
  diagnostics = gatherDiagnostics({ extra: diagnosticsExtra?.() });
}

$effect(() => {
  refreshDiagnostics();
});

function pickScreenshot(event: Event) {
  const input = event.currentTarget as HTMLInputElement;
  const file = input.files?.[0] ?? null;
  error = '';
  if (file && !ACCEPTED_IMAGES.includes(file.type)) {
    error = 'The screenshot must be a PNG, JPEG or WebP image.';
    input.value = '';
    screenshot = null;
    return;
  }
  if (file && file.size > MAX_SCREENSHOT_BYTES) {
    error = 'The screenshot is larger than 8 MiB.';
    input.value = '';
    screenshot = null;
    return;
  }
  screenshot = file;
}

async function submit(event: SubmitEvent) {
  event.preventDefault();
  if (sending) return;
  const text = description.trim();
  if (!text) {
    error = 'Tell us what happened.';
    return;
  }
  sending = true;
  error = '';
  try {
    let media: SupportMedia | undefined;
    if (screenshot) {
      media = {
        mimeType: screenshot.type,
        base64: await blobToBase64(screenshot),
      };
    }
    refreshDiagnostics();
    const result = await client.submit({
      category,
      description: text,
      ...(clientInfo ? { clientInfo } : {}),
      ...(includeDiagnostics ? { diagnostics } : {}),
      ...(media ? { screenshot: media } : {}),
    });
    sent = result;
    onsubmitted?.(result);
  } catch (caught) {
    error =
      caught instanceof Error && caught.message
        ? caught.message
        : 'Could not send your report. Try again.';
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
</script>

<section
  aria-label={heading}
  class="smrt-support-report__root"
  data-smrt-component="ReportProblem"
>
  <h2>{heading}</h2>
  {#if sent}
    <p role="status" data-smrt-part="confirmation">
      Thanks. Your report is {sent.caseNumber}. You can follow it under My
      requests.
    </p>
    <button type="button" onclick={startOver}>Report another problem</button>
  {:else}
    <form onsubmit={submit}>
      <label>
        What is this about?
        <select bind:value={category}>
          {#each categories as value (value)}
            <option {value}>{SUPPORT_CATEGORY_LABELS[value]}</option>
          {/each}
        </select>
      </label>
      <label>
        What happened?
        <textarea
          bind:value={description}
          rows="5"
          maxlength="8000"
          required
        ></textarea>
      </label>
      <label>
        Screenshot (optional)
        <input
          type="file"
          accept={ACCEPTED_IMAGES.join(',')}
          onchange={pickScreenshot}
        />
      </label>
      <label class="smrt-support-report__check">
        <input type="checkbox" bind:checked={includeDiagnostics} />
        Include diagnostics
      </label>
      {#if includeDiagnostics}
        <details>
          <summary>What would be sent</summary>
          <pre data-smrt-part="diagnostics">{JSON.stringify(
              diagnostics,
              null,
              2,
            )}</pre>
        </details>
      {/if}
      {#if error}<p role="alert">{error}</p>{/if}
      <button type="submit" disabled={sending}>
        {sending ? 'Sending...' : 'Send report'}
      </button>
    </form>
  {/if}
</section>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-support-report__root {
    display: grid;
    gap: var(--smrt-report-problem-gap, 0.75rem);
    max-width: 36rem;
  }
  form {
    display: grid;
    gap: var(--smrt-report-problem-gap, 0.75rem);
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
  pre {
    font-size: 0.8em;
  }
}
</style>
