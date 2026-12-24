<script lang="ts">
  import { type InboxEntry, uploadRefusalMessage } from '@happyvertical/smrt-ingestion/svelte';
  import { Alert } from '@happyvertical/smrt-ui/feedback';
  import { Field, FilePicker, Input } from '@happyvertical/smrt-ui/forms';
  import { useI18n } from '@happyvertical/smrt-ui/i18n';
  import { EmptyState, PageHeader } from '@happyvertical/smrt-ui/layout';
  import { Badge, Button, Card } from '@happyvertical/smrt-ui/ui';
  import { onMount } from 'svelte';
  import { goto, invalidateAll } from '$app/navigation';
  import { M } from '../../lib/i18n/cookbook.js';
  import {
    createIntakeClient,
    INTAKE_MAX_UPLOAD_BYTES,
    type IntakeReason,
  } from '../../lib/intake-client.js';

  const { t } = useI18n();

  const POLL_MS = 3000;
  const size = INTAKE_MAX_UPLOAD_BYTES / (1024 * 1024);
  // Why each failed row failed, as the host last reported it.
  let reasons = $state<Record<string, IntakeReason>>({});

  const client = createIntakeClient({
    refusals: {
      tooLarge: t(M['cookbook.intake.refuse_too_large'], { size }),
      unsupported: t(M['cookbook.intake.refuse_unsupported']),
      invalid: t(M['cookbook.intake.refuse_invalid']),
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
    problem = several ? t(M['cookbook.intake.refuse_invalid']) : '';
    let kept: { itemId: string } | undefined;
    if (!several) {
      adding = true;
      try {
        kept = await client.upload(files, crypto.randomUUID());
      } catch (error) {
        problem = uploadRefusalMessage(error) ?? t(M['cookbook.intake.add_failed']);
        // It may have arrived even without an answer: show what is there.
        if (!uploadRefusalMessage(error)) void load();
      }
    }
    picker?.clear();
    try {
      if (!kept) return;
      // A kept document changes the nav count, so the layout reads again.
      await invalidateAll().catch(() => undefined);
      await goto(`/intake/${encodeURIComponent(kept.itemId)}`);
    } finally {
      adding = false;
    }
  }

  const reading = (entry: InboxEntry) => entry.state === 'processing';
  const label = (entry: InboxEntry) =>
    entry.labelFallback?.kind === 'intake'
      ? t(M['cookbook.intake.unnamed'], { id: entry.labelFallback.shortId })
      : entry.label;
  const stateText = (entry: InboxEntry) =>
    t(
      entry.state === 'unresolved'
        ? M['cookbook.intake.state_unresolved']
        : entry.state === 'resolved'
          ? M['cookbook.intake.state_closed']
          : `ingestion.${entry.state}`,
    );
  const reasonText = (reason: IntakeReason | undefined) =>
    t(
      reason === 'no_text'
        ? M['cookbook.intake.reason_no_text']
        : reason === 'some_pages_no_text'
          ? M['cookbook.intake.reason_some_pages']
          : reason === 'cut_short'
            ? M['cookbook.intake.reason_cut_short']
            : M['cookbook.intake.reason_failed'],
    );

  let query = $state('');
  const wanted = $derived(query.trim().toLocaleLowerCase());
  const found = $derived(
    wanted ? items.filter((entry) => label(entry).toLocaleLowerCase().includes(wanted)) : items,
  );
</script>

<svelte:head><title>{t(M['cookbook.intake.title'])}</title></svelte:head>

<main class="cookbook-intake" data-testid="intake-page">
  <PageHeader title={t(M['cookbook.intake.title'])} subtitle={t(M['cookbook.intake.intro'])}>
    {#snippet actions()}
      <Button loading={adding} onclick={() => picker?.open()}>{t(M['cookbook.intake.add'])}</Button>
    {/snippet}
  </PageHeader>

  <section class="cookbook-intake__add" aria-label={t(M['cookbook.intake.add'])} aria-busy={adding} ondropcapture={(event) => { dropped = event.dataTransfer?.files.length ?? 0; }}>
    <FilePicker
      bind:this={picker}
      dropzone
      accept="application/pdf,.pdf"
      label={t(M['cookbook.intake.pick_help'])}
      description={t(M['cookbook.intake.drop_help'])}
      disabled={adding}
      onchangefiles={add}
    />
    {#if adding}<p role="status">{t(M['cookbook.intake.adding'])}</p>{/if}
    {#if problem}<div data-testid="upload-refused"><Alert variant="error">{problem}</Alert></div>{/if}
    <p class="cookbook-intake__help" data-testid="intake-limits">{t(M['cookbook.intake.limits'], { size })}</p>
    <p class="cookbook-intake__help" data-testid="intake-privacy">{t(M['cookbook.intake.privacy'])}</p>
  </section>

  <section class="cookbook-intake__documents" aria-label={t(M['cookbook.intake.list'])} aria-busy={loading}>
    {#if failed}
      <Alert variant="error">
        {t(M['cookbook.intake.load_failed'])}
        {#snippet action()}<Button variant="secondary" size="sm" {loading} onclick={() => load()}>{t(M['cookbook.intake.retry'])}</Button>{/snippet}
      </Alert>
    {:else if items.length}
      <Field label={t(M['cookbook.intake.search'])} hint={wanted && cursor ? t(M['cookbook.intake.search_partial']) : undefined}>
        <Input type="search" name="q" autocomplete="off" bind:value={query} />
      </Field>
      {#if found.length}
        <Card padding="none">
          <ul class="cookbook-intake__list">
            {#each found as entry (entry.item.id)}
              <li data-item-id={entry.item.id}>
                <div class="cookbook-intake__row">
                  <h2 id="document-{entry.item.id}">{label(entry)}</h2>
                  {#if reading(entry)}
                    <p class="cookbook-intake__muted" role="status" data-testid="intake-processing">{t(M['cookbook.intake.processing'])}</p>
                  {:else if entry.state === 'failed'}
                    <p class="cookbook-intake__warn" data-testid="intake-reason">{reasonText(reasons[entry.item.id])}</p>
                  {:else}
                    <Badge size="sm" variant="neutral">{stateText(entry)}</Badge>
                  {/if}
                </div>
                <Button href="/intake/{encodeURIComponent(entry.item.id)}" variant="secondary" size="sm" aria-describedby="document-{entry.item.id}">{t(M['cookbook.intake.open'])}</Button>
              </li>
            {/each}
          </ul>
        </Card>
      {:else}
        <p role="status">{t(M['cookbook.intake.search_none'], { query: query.trim() })}</p>
      {/if}
      {#if cursor}<div><Button variant="secondary" {loading} onclick={() => load(true)}>{t(M['cookbook.intake.more'])}</Button></div>{/if}
    {:else if loading}
      <p role="status">{t(M['cookbook.intake.loading'])}</p>
    {:else}
      <Card padding="none">
        <EmptyState size="sm" icon="document" title={t(M['cookbook.intake.empty'])} description={t(M['cookbook.intake.empty_help'])} />
      </Card>
    {/if}
  </section>
</main>

<style>
  @layer smrt.reset, smrt.structure, smrt.theme;

  @layer smrt.structure {
    .cookbook-intake,
    .cookbook-intake__add,
    .cookbook-intake__documents {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      gap: var(--smrt-spacing-md, 1rem);
    }
    .cookbook-intake {
      gap: var(--smrt-spacing-lg, 1.25rem);
      max-inline-size: 64rem;
      padding: var(--smrt-spacing-xl, 1.5rem);
    }
    .cookbook-intake__add {
      gap: var(--smrt-spacing-xs, 0.25rem);
    }
    .cookbook-intake__add :global([data-smrt-component='FilePicker']) {
      box-sizing: border-box;
    }
    .cookbook-intake p,
    .cookbook-intake h2 {
      margin: 0;
    }
    .cookbook-intake__list {
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .cookbook-intake__list li {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: var(--smrt-spacing-sm, 0.75rem) var(--smrt-spacing-md, 1rem);
      padding: var(--smrt-spacing-md, 1rem);
    }
    .cookbook-intake__row {
      display: grid;
      flex: 1 1 14rem;
      justify-items: start;
      gap: var(--smrt-spacing-xs, 0.25rem);
      min-inline-size: 0;
      overflow-wrap: anywhere;
    }
    @media (max-width: 30rem) {
      .cookbook-intake {
        padding: var(--smrt-spacing-md, 1rem);
      }
    }
  }

  @layer smrt.theme {
    .cookbook-intake h2 {
      font-size: var(--smrt-typography-title-small-size, 1rem);
      font-weight: 600;
    }
    .cookbook-intake__muted,
    .cookbook-intake__help {
      color: var(--smrt-color-on-surface-variant);
    }
    .cookbook-intake__help {
      font-size: var(--smrt-typography-body-small-size, 0.875rem);
    }
    .cookbook-intake__warn {
      color: var(--smrt-color-error);
    }
    .cookbook-intake__list li + li {
      border-block-start: var(--smrt-hairline);
    }
  }
</style>
