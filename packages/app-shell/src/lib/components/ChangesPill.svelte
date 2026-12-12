<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Badge } from '@happyvertical/smrt-ui/ui';
import { createLocalizedChanges } from '#lib/ui/changes.js';

const i18n = useI18n();
const helpers = $derived(createLocalizedChanges(i18n.t, i18n.locale));

import type { ChangesState } from '#lib/ui/types.js';

/** The header's one "N changes waiting" pill; nothing at all when none wait. */
let {
  changes,
  current = false,
}: { changes: ChangesState | null | undefined; current?: boolean } = $props();
const plan = $derived(helpers.planPill(changes));
</script>

{#if plan}
  <a
    class="smrt-changes-pill__root"
    class:smrt-changes-pill__bad={plan.state === 'blocked'}
    href="/changes"
    aria-label={plan.label}
    aria-current={current ? 'page' : undefined}
    data-state={plan.state}
    data-testid="changes-pill"
  >
    {#if plan.state === 'checking'}
      <span class="smrt-changes-pill__spin" aria-hidden="true"></span>
    {:else}
      <Badge
        variant={plan.state === 'blocked' ? 'error' : 'primary'}
        size="sm"
        aria-hidden="true"
        data-smrt-part="count"
      >{plan.state === 'blocked' ? '!' : plan.count}</Badge>
    {/if}
    <span class="smrt-changes-pill__long" aria-hidden="true">{plan.long}</span>
    <span class="smrt-changes-pill__short" aria-hidden="true">{plan.short}</span>
  </a>
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .smrt-changes-pill__root {
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
    block-size: 2rem;
    padding-inline: 0.3rem 0.75rem;
    white-space: nowrap;
  }
  .smrt-changes-pill__root :global([data-smrt-part='count']) {
    min-inline-size: 1.5rem;
  }
  .smrt-changes-pill__spin {
    inline-size: 0.9rem;
    block-size: 0.9rem;
    margin-inline-start: 0.35rem;
  }
  .smrt-changes-pill__short {
    display: none;
  }
  @media (max-width: 30rem) {
    .smrt-changes-pill__long {
      display: none;
    }
    .smrt-changes-pill__short {
      display: inline;
    }
  }
  @keyframes smrt-changes-spin {
    to {
      transform: rotate(360deg);
    }
  }
}

@layer smrt.theme {
  .smrt-changes-pill__root {
    background: var(--smrt-color-primary-container);
    color: var(--smrt-color-on-primary-container);
  }
  .smrt-changes-pill__root:hover {
    border-color: var(--smrt-color-on-primary-container);
  }
  .smrt-changes-pill__root:focus-visible {
    outline: 2px solid var(--smrt-color-primary);
    outline-offset: 2px;
  }
  .smrt-changes-pill__root :global([data-smrt-part='count']) {
    /* A filled count remains distinct inside the tonal link. */
    background: var(--smrt-app-shell-action, var(--smrt-color-primary));
    color: var(--smrt-color-on-primary);
  }
  .smrt-changes-pill__bad {
    background: var(--smrt-color-error-container);
    color: var(--smrt-color-on-error-container);
  }
  .smrt-changes-pill__bad :global([data-smrt-part='count']) {
    background: var(--smrt-color-error);
    color: var(--smrt-color-on-error);
  }
  .smrt-changes-pill__root {
    border: 1px solid transparent;
    border-radius: var(--smrt-radius-full);
    font-size: 0.875rem;
    font-weight: 600;
    text-decoration: none;
  }
  .smrt-changes-pill__spin {
    border: 2px solid currentColor;
    border-inline-end-color: transparent;
    border-radius: 50%;
    animation: smrt-changes-spin 0.8s linear infinite;
  }
  @media (prefers-reduced-motion: reduce) {
    .smrt-changes-pill__spin {
      animation: none;
    }
  }
}
</style>
