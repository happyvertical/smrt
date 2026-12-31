<script lang="ts">
import '../../i18n/strings.foundation.js';
import { onDestroy } from 'svelte';
import { useI18n } from '../../i18n/use-i18n.js';
import ConfirmDialog from './ConfirmDialog.svelte';
import {
  type ConfirmGateRequest,
  holdConfirmScreen,
  isPersonsClick,
} from './confirm-gate.js';

/**
 * ConfirmGate - the person's yes or no before a browser agent acts.
 *
 * Mount one per page, keep it with `bind:this`, and call `ask()` from the tool.
 * Only the person's own click or key press allows. Cancel, Escape, the
 * backdrop, an abort and leaving the page all refuse.
 */

const { t } = useI18n();

let request = $state.raw<Omit<ConfirmGateRequest, 'signal'> | null>(null);
let settle: ((allowed: boolean) => void) | null = null;
let destroyed = false;

/**
 * Show one request. Resolves `false` at once when a request is already on
 * screen, so nobody can change what the person is reading.
 */
export async function ask(next: ConfirmGateRequest): Promise<boolean> {
  const { signal } = next;
  // A copy: the caller cannot edit the request while the person reads it.
  const shown = {
    action: next.action,
    target: next.target,
    details: next.details?.map(({ label, value }) => ({ label, value })),
    confirmLabel: next.confirmLabel,
    destructive: next.destructive,
  };
  if (destroyed || typeof document === 'undefined' || signal?.aborted) {
    return false;
  }
  const release = holdConfirmScreen();
  if (!release) return false;
  return new Promise((resolve) => {
    const abort = () => answer(false);
    settle = (allowed) => {
      signal?.removeEventListener('abort', abort);
      release();
      resolve(allowed);
    };
    signal?.addEventListener('abort', abort);
    request = shown;
  });
}

function answer(allowed: boolean): void {
  const done = settle;
  settle = null;
  request = null;
  done?.(allowed);
}

onDestroy(() => {
  destroyed = true;
  answer(false);
});
</script>

{#if request}
  <ConfirmDialog
    open
    initialFocus="cancel"
    title={t('ui.confirm_gate.title', { action: request.action })}
    confirmLabel={request.confirmLabel}
    destructive={request.destructive}
    onconfirm={(event) => {
      if (isPersonsClick(event)) answer(true);
    }}
    oncancel={() => answer(false)}
  >
    {#snippet message()}
      <!-- Focusable, so a request longer than the dialog scrolls by keyboard. -->
      <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
      <div
        class="smrt-confirm-gate__root"
        role="group"
        tabindex="0"
        aria-label={t('ui.confirm_gate.request_label')}
        data-smrt-part="body"
      >
        <p>{t('ui.confirm_gate.lead')}</p>
        <p class="smrt-confirm-gate__target" data-smrt-part="title">{request?.target}</p>
        {#if request?.details?.length}
          <dl data-smrt-part="list">
            {#each request.details as detail, index (index)}
              <div data-smrt-part="item">
                <dt>{detail.label}</dt>
                <dd>{detail.value}</dd>
              </div>
            {/each}
          </dl>
        {/if}
      </div>
    {/snippet}
  </ConfirmDialog>
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-confirm-gate__root {
    display: grid;
    gap: var(--smrt-spacing-3);
    overflow-wrap: anywhere;
  }
  p, dl, dd {
    margin: 0;
  }
  dl {
    display: grid;
    gap: var(--smrt-spacing-2);
  }
  /* The agent may have written this text: its line breaks stay inside its own
  indented block, and its text direction cannot reorder the words around it. */
  .smrt-confirm-gate__target, dt, dd {
    unicode-bidi: isolate;
    white-space: pre-line;
  }
  dd {
    padding-inline-start: var(--smrt-spacing-3);
  }
}

@layer smrt.theme {
  .smrt-confirm-gate__target, dd {
    color: var(--smrt-color-on-surface);
  }
  .smrt-confirm-gate__target {
    font-weight: var(--smrt-typography-weight-medium, 500);
  }
  dd {
    border-inline-start: var(--smrt-hairline);
  }
  .smrt-confirm-gate__root:focus-visible {
    outline: var(--smrt-focus-ring-width) solid var(--smrt-focus-ring-color);
    outline-offset: var(--smrt-focus-ring-offset);
  }
}
</style>
