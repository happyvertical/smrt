<script lang="ts">
import { Alert } from '@happyvertical/smrt-ui/feedback';
import { Field, FilePicker, Input } from '@happyvertical/smrt-ui/forms';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { EmptyState, PageHeader } from '@happyvertical/smrt-ui/layout';
import { Badge, Button, Card } from '@happyvertical/smrt-ui/ui';
import { onMount } from 'svelte';
import type { InboxEntry } from '../../review-dto.js';
import {
  createIntakeClient,
  INTAKE_MAX_UPLOAD_BYTES,
  type IntakeReason,
  type LocalIntakeText,
} from '../local-intake-client.js';
import { uploadRefusalMessage } from '../upload-refusal.js';

// The owner's documents: add a PDF, follow it while it is read, open one.
// The page of a host with local document intake (`../../local-intake`); the
// host words it (`text`) and says where a document opens.
export interface Props {
  /** Every string shown, from the host's own catalog. */
  text: LocalIntakeText;
  /** Where the host mounted the owner's routes; `/api/intake` when left out. */
  base?: string;
  /** The page of one document. */
  documentHref: (itemId: string) => string;
  /** A document was kept: the host refreshes what counts documents and opens `href`. */
  onadded: (href: string) => Promise<void>;
}
let { text, base, documentHref, onadded }: Props = $props();

const { t } = useI18n();

const POLL_MS = 3000;
const size = INTAKE_MAX_UPLOAD_BYTES / (1024 * 1024);
// Why each failed row failed, as the host last reported it.
let reasons = $state<Record<string, IntakeReason>>({});

const client = createIntakeClient({
  ...(base ? { base } : {}),
  refusals: {
    tooLarge: text('refuse_too_large', { size }),
    unsupported: text('refuse_unsupported'),
    invalid: text('refuse_invalid'),
  },
  // Each read reports its own page only.
  onreasons: (next) => (reasons = { ...reasons, ...next }),
});

let items = $state<InboxEntry[]>([]);
let cursor = $state<string>();
let loading = $state(true);
let failed = $state(false);
let extended = false;
let latest = 0;

/** Read the first page again, or add the next one. A newer read wins. */
async function load(more = false) {
  const mine = ++latest;
  loading = true;
  try {
    const read = await client.list(more ? { cursor } : {});
    if (mine !== latest) return;
    const shown = new Set(more ? items.map((entry) => entry.item.id) : []);
    const added = read.items.filter((entry) => !shown.has(entry.item.id));
    items = more ? [...items, ...added] : added;
    cursor = read.nextCursor;
    extended = more;
    failed = false;
  } catch {
    if (mine !== latest) return;
    // Whether this was a passing fault or access that ended is not known,
    // so nothing read earlier stays on screen.
    items = [];
    cursor = undefined;
    failed = true;
  }
  loading = false;
}
onMount(() => {
  void load();
  // Follow a document while it is read. Reading again would drop added pages.
  const timer = setInterval(() => {
    if (!loading && !adding && !extended && items.some(reading)) void load();
  }, POLL_MS);
  return () => {
    latest += 1;
    clearInterval(timer);
  };
});

let picker = $state<ReturnType<typeof FilePicker>>();
let adding = $state(false);
let problem = $state('');
let dropped = 0;

async function add(files: File[]) {
  // The picker takes one file, so a drop of several would lose the others.
  const several = dropped > 1;
  dropped = 0;
  if (adding || !files.length) return;
  problem = several ? text('refuse_invalid') : '';
  let kept: { itemId: string } | undefined;
  if (!several) {
    adding = true;
    try {
      kept = await client.upload(files, crypto.randomUUID());
    } catch (error) {
      problem = uploadRefusalMessage(error) ?? text('add_failed');
      // It may have arrived even without an answer: show what is there.
      if (!uploadRefusalMessage(error)) void load();
    }
  }
  picker?.clear();
  try {
    if (!kept) return;
    await onadded(documentHref(kept.itemId));
  } finally {
    adding = false;
  }
}

const reading = (entry: InboxEntry) => entry.state === 'processing';
const label = (entry: InboxEntry) =>
  entry.labelFallback?.kind === 'intake'
    ? text('unnamed', { id: entry.labelFallback.shortId })
    : entry.label;
const stateText = (entry: InboxEntry) =>
  entry.state === 'unresolved'
    ? text('state_unresolved')
    : entry.state === 'resolved'
      ? text('state_closed')
      : t(`ingestion.${entry.state}`);
const reasonText = (reason: IntakeReason | undefined) =>
  text(
    reason === 'no_text'
      ? 'reason_no_text'
      : reason === 'some_pages_no_text'
        ? 'reason_some_pages'
        : reason === 'cut_short'
          ? 'reason_cut_short'
          : 'reason_failed',
  );

let query = $state('');
const wanted = $derived(query.trim().toLocaleLowerCase());
const found = $derived(
  wanted
    ? items.filter((entry) => label(entry).toLocaleLowerCase().includes(wanted))
    : items,
);
</script>

<svelte:head><title>{text('title')}</title></svelte:head>

<main class="smrt-local-intake-list__root" data-testid="intake-page" data-smrt-component="LocalIntakeList">
  <PageHeader title={text('title')} subtitle={text('intro')}>
    {#snippet actions()}
      <Button loading={adding} onclick={() => picker?.open()}>{text('add')}</Button>
    {/snippet}
  </PageHeader>

  <section class="smrt-local-intake-list__add" aria-label={text('add')} aria-busy={adding} ondropcapture={(event) => { dropped = event.dataTransfer?.files.length ?? 0; }}>
    <FilePicker
      bind:this={picker}
      dropzone
      accept="application/pdf,.pdf"
      label={text('pick_help')}
      description={text('drop_help')}
      disabled={adding}
      onchangefiles={add}
    />
    {#if adding}<p role="status">{text('adding')}</p>{/if}
    {#if problem}<div data-testid="upload-refused"><Alert variant="error">{problem}</Alert></div>{/if}
    <p class="smrt-local-intake-list__help" data-testid="intake-limits">{text('limits', { size })}</p>
    <p class="smrt-local-intake-list__help" data-testid="intake-privacy">{text('privacy')}</p>
  </section>

  <section class="smrt-local-intake-list__documents" aria-label={text('list')} aria-busy={loading}>
    {#if failed}
      <Alert variant="error">
        {text('load_failed')}
        {#snippet action()}<Button variant="secondary" size="sm" {loading} onclick={() => load()}>{text('retry')}</Button>{/snippet}
      </Alert>
    {:else if items.length}
      <Field label={text('search')} hint={wanted && cursor ? text('search_partial') : undefined}>
        <Input type="search" name="q" autocomplete="off" bind:value={query} />
      </Field>
      {#if found.length}
        <Card padding="none">
          <ul class="smrt-local-intake-list__list">
            {#each found as entry (entry.item.id)}
              <li data-item-id={entry.item.id}>
                <div class="smrt-local-intake-list__row">
                  <h2 id="document-{entry.item.id}">{label(entry)}</h2>
                  {#if reading(entry)}
                    <p class="smrt-local-intake-list__muted" role="status" data-testid="intake-processing">{text('processing')}</p>
                  {:else if entry.state === 'failed'}
                    <p class="smrt-local-intake-list__warn" data-testid="intake-reason">{reasonText(reasons[entry.item.id])}</p>
                  {:else}
                    <Badge size="sm" variant="neutral">{stateText(entry)}</Badge>
                  {/if}
                </div>
                <Button href={documentHref(entry.item.id)} variant="secondary" size="sm" aria-describedby="document-{entry.item.id}">{text('open')}</Button>
              </li>
            {/each}
          </ul>
        </Card>
      {:else}
        <p role="status">{text('search_none', { query: query.trim() })}</p>
      {/if}
      {#if cursor}<div><Button variant="secondary" {loading} onclick={() => load(true)}>{text('more')}</Button></div>{/if}
    {:else if loading}
      <p role="status">{text('loading')}</p>
    {:else}
      <Card padding="none">
        <EmptyState size="sm" icon="document" title={text('empty')} description={text('empty_help')} />
      </Card>
    {/if}
  </section>
</main>

<style>
  @layer smrt.reset, smrt.structure, smrt.theme;

  @layer smrt.structure {
    .smrt-local-intake-list__root,
    .smrt-local-intake-list__add,
    .smrt-local-intake-list__documents {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      gap: var(--smrt-spacing-md, 1rem);
    }
    .smrt-local-intake-list__root {
      gap: var(--smrt-spacing-lg, 1.25rem);
      max-inline-size: 64rem;
      padding: var(--smrt-spacing-xl, 1.5rem);
    }
    .smrt-local-intake-list__add {
      gap: var(--smrt-spacing-xs, 0.25rem);
    }
    .smrt-local-intake-list__add :global([data-smrt-component='FilePicker']) {
      box-sizing: border-box;
    }
    .smrt-local-intake-list__root p,
    .smrt-local-intake-list__root h2 {
      margin: 0;
    }
    .smrt-local-intake-list__list {
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .smrt-local-intake-list__list li {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: var(--smrt-spacing-sm, 0.75rem) var(--smrt-spacing-md, 1rem);
      padding: var(--smrt-spacing-md, 1rem);
    }
    .smrt-local-intake-list__row {
      display: grid;
      flex: 1 1 14rem;
      justify-items: start;
      gap: var(--smrt-spacing-xs, 0.25rem);
      min-inline-size: 0;
      overflow-wrap: anywhere;
    }
    @media (max-width: 30rem) {
      .smrt-local-intake-list__root {
        padding: var(--smrt-spacing-md, 1rem);
      }
    }
  }

  @layer smrt.theme {
    .smrt-local-intake-list__root h2 {
      font-size: var(--smrt-typography-title-small-size, 1rem);
      font-weight: 600;
    }
    .smrt-local-intake-list__muted,
    .smrt-local-intake-list__help {
      color: var(--smrt-color-on-surface-variant);
    }
    .smrt-local-intake-list__help {
      font-size: var(--smrt-typography-body-small-size, 0.875rem);
    }
    .smrt-local-intake-list__warn {
      color: var(--smrt-color-error);
    }
    .smrt-local-intake-list__list li + li {
      border-block-start: var(--smrt-hairline);
    }
  }
</style>
