<script lang="ts">
  import { IntakeReview } from '@happyvertical/smrt-ingestion/svelte';
  import { useI18n } from '@happyvertical/smrt-ui/i18n';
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
          : M['cookbook.intake.reason_failed'],
    ),
  );
</script>

<svelte:head><title>{t(M['cookbook.intake.document'])}</title></svelte:head>

<main class="cookbook-intake" data-testid="intake-item-page">
  <nav><a href="/intake">{t(M['cookbook.intake.back'])}</a></nav>

  {#if reason}
    <p class="cookbook-intake__warn" role="status" data-testid="intake-reason" data-reason={reason}>{reasonText}</p>
  {/if}

  <IntakeScope>
    <IntakeReview {host} itemId={data.id} pollMs={2000} />
  </IntakeScope>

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
