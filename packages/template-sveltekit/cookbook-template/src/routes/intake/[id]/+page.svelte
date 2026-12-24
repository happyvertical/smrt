<script lang="ts">
  import { IntakeReview } from '@happyvertical/smrt-ingestion/svelte';
  import { useI18n } from '@happyvertical/smrt-ui/i18n';
  import { Button } from '@happyvertical/smrt-ui/ui';
  import { enhance } from '$app/forms';
  import { invalidateAll } from '$app/navigation';
  import { M } from '../../../lib/i18n/cookbook.js';
  import IntakeScope from '../../../lib/IntakeScope.svelte';
  import { createIntakeClient, type IntakeReason } from '../../../lib/intake-client.js';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();
  const { t } = useI18n();

  // Why this document needs the owner, as the host last reported it.
  let reason = $state<IntakeReason | undefined>();

  const client = createIntakeClient({
    refusals: { tooLarge: '', unsupported: '', invalid: '' },
    onitem: (id, next) => {
      if (id === data.id) reason = next;
    },
  });
  // Closing a document changes the nav count, so the layout reads again.
  const host = {
    ...client,
    async resolve(...args: Parameters<NonNullable<typeof client.resolve>>) {
      await client.resolve?.(...args);
      await invalidateAll();
    },
  };

  const reasonText = $derived(
    t(
      reason === 'no_text'
        ? M['cookbook.intake.reason_no_text']
        : reason === 'some_pages_no_text'
          ? M['cookbook.intake.reason_some_pages']
          : reason === 'cut_short'
            ? M['cookbook.intake.reason_cut_short']
            : M['cookbook.intake.reason_failed'],
    ),
  );
</script>

<svelte:head><title>{t(M['cookbook.intake.document'])}</title></svelte:head>

<main class="cookbook-intake" data-testid="intake-item-page" style:--intake-close-note={JSON.stringify(t(M['cookbook.intake.close_note']))}>
  <nav><a href="/intake">{t(M['cookbook.intake.back'])}</a></nav>

  {#if reason}
    <p class="cookbook-intake__warn" role="status" data-testid="intake-reason" data-reason={reason}>{reasonText}</p>
  {/if}

  <IntakeScope>
    <IntakeReview {host} itemId={data.id} pollMs={2000} />
  </IntakeScope>

  <form class="cookbook-intake__share" method="POST" action="?/share" use:enhance data-testid="intake-share">
    <p>{t(data.shared ? M['cookbook.intake.shared'] : M['cookbook.intake.not_shared'])}</p>
    <input type="hidden" name="on" value={String(!data.shared)} />
    <Button type="submit" variant="secondary">{t(data.shared ? M['cookbook.intake.stop_sharing'] : M['cookbook.intake.share'])}</Button>
  </form>

  <p class="cookbook-intake__muted" data-testid="intake-privacy">{t(M['cookbook.intake.privacy'])}</p>
</main>

<style>
  @layer smrt.reset, smrt.structure, smrt.theme;

  @layer smrt.structure {
    .cookbook-intake {
      display: grid;
      gap: var(--smrt-spacing-lg, 1.25rem);
      grid-template-columns: minmax(0, 1fr);
      max-inline-size: 64rem;
      padding: var(--smrt-spacing-xl, 1.5rem);
    }
    .cookbook-intake p {
      margin: 0;
    }
    .cookbook-intake__share {
      display: grid;
      gap: var(--smrt-spacing-sm, 0.75rem);
      justify-items: start;
    }
    /* The review brings its own margins; line it up with the page. */
    .cookbook-intake :global([data-testid='intake-review']) {
      max-width: none;
      margin: 0;
      padding: 0;
    }
    /* "No saved reviews" says nothing here, so its text is left out. */
    .cookbook-intake :global([data-testid='intake-review'] p:empty) {
      display: none;
    }
    /* The file name is the title: the generic heading stays for screen readers,
       and the name is not repeated over the preview. */
    .cookbook-intake :global([data-testid='intake-review'] > header:has(~ h2)) {
      position: absolute;
      inline-size: 1px;
      block-size: 1px;
      overflow: hidden;
      clip-path: inset(50%);
    }
    /* The page follows the document by itself; Refresh is for a failed read. */
    .cookbook-intake :global([data-testid='intake-review'] > header:has(~ h2) button),
    .cookbook-intake :global([data-testid='evidence-viewer'] h3) {
      display: none;
    }
    .cookbook-intake :global([data-testid='intake-review'] h2) {
      margin: 0;
    }
    .cookbook-intake :global([data-testid='intake-review'] > h2 + p) {
      margin-block: var(--smrt-spacing-1, 0.25rem) var(--smrt-spacing-6, 1.5rem);
    }
    .cookbook-intake :global([data-testid='intake-review'] article) {
      margin-block: 0;
      padding-block: var(--smrt-spacing-3, 0.75rem);
    }
    .cookbook-intake :global([data-testid='intake-review'] article > p),
    .cookbook-intake :global([data-testid='intake-review'] pre) {
      margin-block: 0 var(--smrt-spacing-3, 0.75rem);
    }
    .cookbook-intake :global([data-testid='intake-review'] fieldset) {
      justify-items: start;
      margin-block: var(--smrt-spacing-4, 1rem);
      padding: 0;
    }
    .cookbook-intake :global([data-testid='intake-review'] fieldset > legend) {
      margin-block-end: var(--smrt-spacing-2, 0.5rem);
      padding: 0;
    }
    /* The note is labelled for screen readers only; say it for everyone. */
    .cookbook-intake :global(.smrt-review-view__resolve)::after {
      content: var(--intake-close-note) / '';
      order: -1;
    }
    .cookbook-intake__warn {
      padding: var(--smrt-spacing-sm, 0.75rem) var(--smrt-spacing-md, 1rem);
    }
    @media (max-width: 30rem) {
      .cookbook-intake {
        padding: var(--smrt-spacing-md, 1rem);
      }
    }
  }

  @layer smrt.theme {
    .cookbook-intake a {
      color: var(--smrt-color-primary);
    }
    .cookbook-intake :global([data-testid='intake-review'] > h2) {
      font-size: var(--smrt-typography-headline-small-size, 1.5rem);
    }
    .cookbook-intake :global([data-testid='intake-review'] > h2 + p) {
      color: var(--smrt-color-on-surface-variant);
    }
    .cookbook-intake :global([data-testid='evidence-viewer'] > h2),
    .cookbook-intake :global(.smrt-review-view__details > h2),
    .cookbook-intake :global([data-testid='intake-review'] fieldset > legend) {
      font-size: var(--smrt-typography-title-medium-size, 1rem);
      font-weight: 600;
    }
    .cookbook-intake :global([data-testid='intake-review'] article) {
      border: 0;
    }
    .cookbook-intake :global([data-testid='intake-review'] pre) {
      font: inherit;
    }
    .cookbook-intake :global([data-testid='intake-review'] fieldset) {
      border: 0;
    }
    /* Reading is the point of this page; no button here leads. */
    .cookbook-intake :global([data-testid='intake-review'] .smrt-button__root) {
      border: 1px solid var(--smrt-color-outline);
      background: transparent;
      color: var(--smrt-color-on-surface);
    }
    .cookbook-intake :global(.smrt-review-view__resolve)::after {
      color: var(--smrt-color-on-surface-variant);
      font-size: var(--smrt-typography-body-small-size, 0.875rem);
    }
    .cookbook-intake__muted {
      color: var(--smrt-color-on-surface-variant);
      font-size: var(--smrt-typography-body-small-size, 0.875rem);
    }
    .cookbook-intake__warn {
      border: var(--smrt-hairline);
      border-color: var(--smrt-color-error);
      border-radius: var(--smrt-radius-md);
    }
  }
</style>
