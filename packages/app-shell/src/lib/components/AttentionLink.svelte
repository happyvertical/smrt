<script lang="ts">
import { AttentionCount } from '@happyvertical/smrt-attention/svelte';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import type { AttentionState } from '#lib/ui/types.js';
import { M as ShellM } from '../../i18n/messages.js';

/**
 * The header's "needs your attention" link with its count. Nothing at all
 * while nothing needs attention or the queue could not be read (the page
 * itself says "unavailable"; a count is never guessed).
 */
let {
  attention,
  current = false,
}: { attention: AttentionState | null | undefined; current?: boolean } =
  $props();
const i18n = useI18n();
const t = i18n.t;
</script>

{#if attention?.ok && attention.count > 0}
  <a
    class="smrt-attention-link__root"
    href="/attention"
    aria-label={t(ShellM['app_shell.attention.count_label'], { count: attention.count })}
    aria-current={current ? 'page' : undefined}
    data-testid="attention-link"
  >
    <span class="smrt-attention-link__n" aria-hidden="true"><AttentionCount count={attention.count} /></span>
    <span class="smrt-attention-link__text" aria-hidden="true">{t(ShellM['app_shell.attention.link'])}</span>
  </a>
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .smrt-attention-link__root {
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
    block-size: 2rem;
    padding-inline: 0.3rem 0.75rem;
    white-space: nowrap;
  }
  .smrt-attention-link__n {
    display: inline-grid;
    place-items: center;
    min-inline-size: 1.5rem;
    block-size: 1.5rem;
    padding-inline: 0.35rem;
  }
  @media (max-width: 30rem) {
    .smrt-attention-link__text {
      display: none;
    }
  }
}

@layer smrt.theme {
  .smrt-attention-link__root {
    border: var(--smrt-hairline);
    border-color: transparent;
    border-radius: var(--smrt-radius-full);
    color: inherit;
    font-size: var(--smrt-typography-body-medium-size);
    font-weight: var(--smrt-typography-weight-semibold);
    text-decoration: none;
  }
  .smrt-attention-link__root:hover {
    border-color: var(--smrt-color-outline-variant);
  }
  .smrt-attention-link__root:focus-visible {
    outline: var(--smrt-focus-ring-width) solid var(--smrt-focus-ring-color);
    outline-offset: var(--smrt-focus-ring-offset);
  }
  /* The count is the accent's place: the shell's button shade with its text. */
  .smrt-attention-link__n {
    background: var(--smrt-app-shell-action, var(--smrt-color-primary));
    color: var(--smrt-color-on-primary);
    border-radius: var(--smrt-radius-full);
    font-size: var(--smrt-typography-body-small-size);
    font-weight: var(--smrt-typography-weight-bold);
  }
}
</style>
