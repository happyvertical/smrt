<script lang="ts">
import { useI18n as useShellI18n } from '@happyvertical/smrt-ui/i18n';
import { M as ShellM } from '../i18n/messages.js';
import { localizeStoredMessage } from '../i18n/stored.js';
import { supportCategoryKey, supportError } from './localization.js';

const shellI18n = useShellI18n();
const shellT = shellI18n.t;

import type {
  SupportCategory,
  SupportSubmitResponse,
} from '@happyvertical/smrt-support-contract';
import { untrack } from 'svelte';
import {
  createSupportApi,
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
  heading,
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
    error =
      ShellM[
        'product_kit.report_problem.the_screenshot_must_be_a_png_jpeg_or_webp_image'
      ];
    input.value = '';
    screenshot = null;
    return;
  }
  if (file && file.size > MAX_SCREENSHOT_BYTES) {
    error =
      ShellM['product_kit.report_problem.the_screenshot_is_larger_than_8_mib'];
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
    error = ShellM['product_kit.report_problem.tell_us_what_happened'];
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
    error = supportError(
      caught,
      shellT,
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
  <h2>{translatedheading}</h2>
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
          required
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
      {#if error}<p role="alert">{localizeStoredMessage(error,shellT)}</p>{/if}
      <button type="submit" disabled={sending}>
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
