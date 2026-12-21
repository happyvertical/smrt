<script lang="ts">
  import { IntakeInbox, type InboxEntry } from '@happyvertical/smrt-ingestion/svelte';
  import { useI18n } from '@happyvertical/smrt-ui/i18n';
  import { goto, invalidateAll } from '$app/navigation';
  import { M } from '../../lib/i18n/cookbook.js';
  import IntakeScope from '../../lib/IntakeScope.svelte';
  import {
    createIntakeClient,
    INTAKE_MAX_UPLOAD_BYTES,
    type IntakeReason,
  } from '../../lib/intake-client.js';

  const { t } = useI18n();

  const size = INTAKE_MAX_UPLOAD_BYTES / (1024 * 1024);
  // Why each failed row failed, as the host last reported it.
  let reasons = $state<Record<string, IntakeReason>>({});

  const client = createIntakeClient({
    refusals: {
      tooLarge: t(M['cookbook.intake.refuse_too_large'], { size }),
      unsupported: t(M['cookbook.intake.refuse_unsupported']),
      invalid: t(M['cookbook.intake.refuse_invalid']),
    },
    onreasons: (next) => (reasons = next),
  });
  // A kept or closed document changes the nav count, so the layout reads again.
  const host = {
    ...client,
    async upload(...args: Parameters<typeof client.upload>) {
      const kept = await client.upload(...args);
      await invalidateAll();
      return kept;
    },
  };

  const reasonText = (reason: IntakeReason | undefined) =>
    t(
      reason === 'no_text'
        ? M['cookbook.intake.reason_no_text']
        : reason === 'some_pages_no_text'
          ? M['cookbook.intake.reason_some_pages']
          : M['cookbook.intake.reason_failed'],
    );
</script>

<svelte:head><title>{t(M['cookbook.intake.title'])}</title></svelte:head>

<main class="cookbook-intake" data-testid="intake-page">
  <header class="cookbook-intake__head">
    <p class="cookbook-intake__muted">{t(M['cookbook.intake.intro'])}</p>
    <p class="cookbook-intake__panel" data-testid="intake-privacy">{t(M['cookbook.intake.privacy'])}</p>
    <p class="cookbook-intake__muted" data-testid="intake-limits">{t(M['cookbook.intake.limits'], { size })}</p>
  </header>

  <IntakeScope>
  <IntakeInbox
    {host}
    accept="application/pdf,.pdf"
    listPollMs={3000}
    onselect={(id) => goto(`/intake/${encodeURIComponent(id)}`)}
  >
    {#snippet rowAside(entry: InboxEntry)}
      {#if entry.state === 'processing'}
        <p class="cookbook-intake__muted" role="status" data-testid="intake-processing">{t(M['cookbook.intake.processing'])}</p>
      {:else if entry.state === 'failed'}
        <p class="cookbook-intake__warn" role="status" data-testid="intake-reason">{reasonText(reasons[entry.item.id])}</p>
      {/if}
    {/snippet}
  </IntakeInbox>
  </IntakeScope>
</main>

<style>
  @layer smrt.reset, smrt.structure, smrt.theme;

  @layer smrt.structure {
    .cookbook-intake {
      display: grid;
      gap: var(--smrt-spacing-lg, 1.25rem);
      max-inline-size: 56rem;
      padding: var(--smrt-spacing-xl, 1.5rem);
    }
    .cookbook-intake__head {
      display: grid;
      gap: var(--smrt-spacing-sm, 0.75rem);
    }
    .cookbook-intake p {
      margin: 0;
    }
    .cookbook-intake__panel,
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
    .cookbook-intake__muted {
      color: var(--smrt-color-on-surface-variant);
    }
    .cookbook-intake__panel {
      border: var(--smrt-hairline);
      border-inline-start: 0.25rem solid var(--smrt-app-shell-action, var(--smrt-color-primary));
      border-radius: var(--smrt-radius-md);
      background: var(--smrt-color-surface-container-high);
    }
    .cookbook-intake__warn {
      border: var(--smrt-hairline);
      border-color: var(--smrt-color-error);
      border-radius: var(--smrt-radius-md);
    }
  }
</style>
