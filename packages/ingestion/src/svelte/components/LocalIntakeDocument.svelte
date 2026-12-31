<script lang="ts">
import {
  I18nStore,
  setI18nContext,
  useI18n,
} from '@happyvertical/smrt-ui/i18n';
import { Button } from '@happyvertical/smrt-ui/ui';
import {
  createIntakeClient,
  type IntakeReason,
  type LocalIntakeText,
  type LocalIntakeTextKey,
} from '../local-intake-client.js';
import IntakeReview from './IntakeReview.svelte';

// One document, for the owner: its original, the text read from it, the
// "close as handled" control, and the choice to let online AI read it. The
// page of a host with local document intake (`../../local-intake`).
export interface Props {
  itemId: string;
  /** Every string shown, from the host's own catalog. */
  text: LocalIntakeText;
  /** Where the host mounted the owner's routes; `/api/intake` when left out. */
  base?: string;
  /** The list of documents. */
  backHref: string;
  /** Whether online AI may read this document, as the host last read it. */
  shared: boolean;
  /** The owner's choice; the host saves it and reads `shared` again. Rejects when not saved. */
  onshare: (on: boolean) => Promise<void>;
  /** The document was closed: the host refreshes what counts documents. */
  onchanged: () => Promise<void>;
}
let { itemId, text, base, backHref, shared, onshare, onchanged }: Props =
  $props();

// The published review is worded for a team's intake queue. Here it is one
// owner reading a file, so inside this page its labels are plain; every
// other string resolves through the app's catalog.
const parent = useI18n();
const plain: Record<string, LocalIntakeTextKey> = {
  'ingestion.review': 'document',
  'ingestion.unresolved': 'state_unresolved',
  'ingestion.failed': 'state_failed',
  'ingestion.resolved': 'state_closed',
  'ingestion.evidence': 'original',
  'ingestion.extracted': 'text',
  'ingestion.resolveNoAction': 'close',
  'ingestion.resolveReason': 'close_note',
};
const scoped = new I18nStore(undefined, parent);
// There are never saved reviews here, so that line has nothing to say.
scoped.t = (key, vars) =>
  key === 'ingestion.noReviews'
    ? ''
    : plain[key]
      ? text(plain[key], vars as Record<string, string | number> | undefined)
      : parent.t(key, vars);
setI18nContext(scoped);

// Why this document needs the owner, as the host last reported it.
let reason = $state<IntakeReason | undefined>();

const client = createIntakeClient({
  ...(base ? { base } : {}),
  refusals: { tooLarge: '', unsupported: '', invalid: '' },
  onitem: (id, next) => {
    if (id === itemId) reason = next;
  },
});
// Closing a document changes what counts documents, so the host reads again.
const host = {
  ...client,
  async resolve(...args: Parameters<NonNullable<typeof client.resolve>>) {
    await client.resolve?.(...args);
    await onchanged();
  },
};

const reasonText = $derived(
  text(
    reason === 'no_text'
      ? 'reason_no_text'
      : reason === 'some_pages_no_text'
        ? 'reason_some_pages'
        : reason === 'cut_short'
          ? 'reason_cut_short'
          : 'reason_failed',
  ),
);

let sharing = $state(false);
let shareFailed = $state(false);
async function share() {
  if (sharing) return;
  sharing = true;
  shareFailed = false;
  try {
    await onshare(!shared);
  } catch {
    shareFailed = true;
  }
  sharing = false;
}
</script>

<svelte:head><title>{text('document')}</title></svelte:head>

<main class="smrt-local-intake-document__root" data-testid="intake-item-page" data-smrt-component="LocalIntakeDocument" style:--smrt-local-intake-document-close-note={JSON.stringify(text('close_note'))}>
  <nav><a href={backHref}>{text('back')}</a></nav>

  {#if reason}
    <p class="smrt-local-intake-document__warn" role="status" data-testid="intake-reason" data-reason={reason}>{reasonText}</p>
  {/if}

  <IntakeReview {host} {itemId} pollMs={2000} />

  <div class="smrt-local-intake-document__share" data-testid="intake-share" data-shared={shared}>
    <p>{text(shared ? 'shared' : 'not_shared')}</p>
    <Button variant="secondary" loading={sharing} onclick={share}>{text(shared ? 'stop_sharing' : 'share')}</Button>
    {#if shareFailed}<p class="smrt-local-intake-document__warn" role="alert" data-testid="intake-share-failed">{text('share_failed')}</p>{/if}
  </div>

  <p class="smrt-local-intake-document__muted" data-testid="intake-privacy">{text('privacy')}</p>
</main>

<style>
  @layer smrt.reset, smrt.structure, smrt.theme;

  @layer smrt.structure {
    .smrt-local-intake-document__root {
      display: grid;
      gap: var(--smrt-spacing-lg, 1.25rem);
      grid-template-columns: minmax(0, 1fr);
      max-inline-size: 64rem;
      padding: var(--smrt-spacing-xl, 1.5rem);
    }
    .smrt-local-intake-document__root p {
      margin: 0;
    }
    .smrt-local-intake-document__share {
      display: grid;
      gap: var(--smrt-spacing-sm, 0.75rem);
      justify-items: start;
    }
    /* The review brings its own margins; line it up with the page. */
    .smrt-local-intake-document__root :global([data-testid='intake-review']) {
      max-width: none;
      margin: 0;
      padding: 0;
    }
    /* "No saved reviews" says nothing here, so its text is left out. */
    .smrt-local-intake-document__root :global([data-testid='intake-review'] p:empty) {
      display: none;
    }
    /* The file name is the title: the generic heading stays for screen readers,
       and the name is not repeated over the preview. */
    .smrt-local-intake-document__root :global([data-testid='intake-review'] > header:has(~ h2)) {
      position: absolute;
      inline-size: 1px;
      block-size: 1px;
      overflow: hidden;
      clip-path: inset(50%);
    }
    /* The page follows the document by itself; Refresh is for a failed read. */
    .smrt-local-intake-document__root :global([data-testid='intake-review'] > header:has(~ h2) button),
    .smrt-local-intake-document__root :global([data-testid='evidence-viewer'] h3) {
      display: none;
    }
    .smrt-local-intake-document__root :global([data-testid='intake-review'] h2) {
      margin: 0;
    }
    .smrt-local-intake-document__root :global([data-testid='intake-review'] > h2 + p) {
      margin-block: var(--smrt-spacing-1, 0.25rem) var(--smrt-spacing-6, 1.5rem);
    }
    .smrt-local-intake-document__root :global([data-testid='intake-review'] article) {
      margin-block: 0;
      padding-block: var(--smrt-spacing-3, 0.75rem);
    }
    .smrt-local-intake-document__root :global([data-testid='intake-review'] article > p),
    .smrt-local-intake-document__root :global([data-testid='intake-review'] pre) {
      margin-block: 0 var(--smrt-spacing-3, 0.75rem);
    }
    .smrt-local-intake-document__root :global([data-testid='intake-review'] fieldset) {
      justify-items: start;
      margin-block: var(--smrt-spacing-4, 1rem);
      padding: 0;
    }
    .smrt-local-intake-document__root :global([data-testid='intake-review'] fieldset > legend) {
      margin-block-end: var(--smrt-spacing-2, 0.5rem);
      padding: 0;
    }
    /* The note is labelled for screen readers only; say it for everyone. */
    .smrt-local-intake-document__root :global(.smrt-review-view__resolve)::after {
      content: var(--smrt-local-intake-document-close-note) / '';
      order: -1;
    }
    .smrt-local-intake-document__warn {
      padding: var(--smrt-spacing-sm, 0.75rem) var(--smrt-spacing-md, 1rem);
    }
    @media (max-width: 30rem) {
      .smrt-local-intake-document__root {
        padding: var(--smrt-spacing-md, 1rem);
      }
    }
  }

  @layer smrt.theme {
    .smrt-local-intake-document__root a {
      color: var(--smrt-color-primary);
    }
    .smrt-local-intake-document__root :global([data-testid='intake-review'] > h2) {
      font-size: var(--smrt-typography-headline-small-size, 1.5rem);
    }
    .smrt-local-intake-document__root :global([data-testid='intake-review'] > h2 + p) {
      color: var(--smrt-color-on-surface-variant);
    }
    .smrt-local-intake-document__root :global([data-testid='evidence-viewer'] > h2),
    .smrt-local-intake-document__root :global(.smrt-review-view__details > h2),
    .smrt-local-intake-document__root :global([data-testid='intake-review'] fieldset > legend) {
      font-size: var(--smrt-typography-title-medium-size, 1rem);
      font-weight: 600;
    }
    .smrt-local-intake-document__root :global([data-testid='intake-review'] article) {
      border: 0;
    }
    .smrt-local-intake-document__root :global([data-testid='intake-review'] pre) {
      font: inherit;
    }
    .smrt-local-intake-document__root :global([data-testid='intake-review'] fieldset) {
      border: 0;
    }
    /* Reading is the point of this page; no button here leads. */
    .smrt-local-intake-document__root :global([data-testid='intake-review'] .smrt-button__root) {
      border: var(--smrt-hairline);
      border-color: var(--smrt-color-outline);
      background: transparent;
      color: var(--smrt-color-on-surface);
    }
    .smrt-local-intake-document__root :global(.smrt-review-view__resolve)::after {
      color: var(--smrt-color-on-surface-variant);
      font-size: var(--smrt-typography-body-small-size, 0.875rem);
    }
    .smrt-local-intake-document__muted {
      color: var(--smrt-color-on-surface-variant);
      font-size: var(--smrt-typography-body-small-size, 0.875rem);
    }
    .smrt-local-intake-document__warn {
      border: var(--smrt-hairline);
      border-color: var(--smrt-color-error);
      border-radius: var(--smrt-radius-md);
    }
  }
</style>
