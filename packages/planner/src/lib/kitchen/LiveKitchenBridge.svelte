<script lang="ts">
import { M } from '../i18n/strings.js';
import { usePlannerI18n } from '../i18n/use-planner-i18n.js';

const i18n = usePlannerI18n();

import { onMount } from 'svelte';
import { createHostSession } from '../planner/host/session.svelte.ts';
import { callLiveKitchen, type LiveKitchenBinding } from './live.ts';

let {
  binding,
  onlock,
}: { binding: LiveKitchenBinding; onlock?: (locked: boolean) => void } =
  $props();
const session = createHostSession((name, args) =>
  callLiveKitchen(binding, name, args),
);

$effect(() => {
  onlock?.(session.locked);
  return () => onlock?.(false);
});

onMount(() => {
  const stop = session.mount();
  void session.connect(binding.planId);
  const timer = setInterval(() => {
    if (
      !session.busy &&
      !session.retryable &&
      document.visibilityState === 'visible'
    ) {
      void session.connect(binding.planId);
    }
  }, 1500);
  return () => {
    clearInterval(timer);
    stop();
  };
});
</script>

{#if session.error}
  <p role="alert" class="smrt-live-kitchen-bridge__error" data-smrt-component="LiveKitchenBridge">{i18n.t(M["planner.copy.kitchen_live_preview_c56db9"])} {session.errorFor(i18n.t, i18n.locale)}</p>
{/if}
{#if session.preservedDraft && !session.retryable}
  <details class="smrt-live-kitchen-bridge__preserved" data-smrt-component="LiveKitchenBridge">
    <summary>{i18n.t(M["planner.copy.preserved_edit_ed0aa9"])}</summary>
    <textarea readonly aria-label={i18n.t(M["planner.copy.preserved_cookbook_edit_49e8f3"])} value={JSON.stringify(session.preservedDraft, null, 2)}></textarea>
    <button type="button" onclick={() => session.dismissPreservedDraft()}>{i18n.t(M["planner.copy.dismiss_preserved_edit_b30db5"])}</button>
  </details>
{/if}
{#if session.retryable}
  <div class="smrt-live-kitchen-bridge__backdrop" aria-hidden="true" data-smrt-component="LiveKitchenBridge"></div>
  <div class="smrt-live-kitchen-bridge__recovery" role="dialog" aria-modal="true" aria-labelledby="bridge-recovery-title" data-smrt-component="LiveKitchenBridge">
    <h2 id="bridge-recovery-title">{i18n.t(M["planner.copy.kitchen_edit_needs_attention_43e6fd"])}</h2>
    <p>{i18n.t(M["planner.copy.the_app_is_paused_until_this_edit_is_retried_the_same_c_dde274"])}</p>
    {#if session.draft}
      <label for="bridge-draft">{i18n.t(M["planner.copy.preserved_cookbook_edit_49e8f3"])}</label>
      <textarea id="bridge-draft" readonly value={JSON.stringify(session.draft, null, 2)}></textarea>
    {/if}
    <button type="button" disabled={session.busy} onclick={() => session.retry()}>{i18n.t(M["planner.copy.retry_same_edit_855d05"])}</button>
  </div>
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-live-kitchen-bridge__error {
    margin: 0;
    padding: var(--smrt-spacing-2, .5rem) var(--smrt-spacing-4, 1rem);
  }
  .smrt-live-kitchen-bridge__backdrop {
    position: fixed;
    inset: 0;
    z-index: 9998;
  }
  .smrt-live-kitchen-bridge__recovery {
    position: fixed;
    z-index: 9999;
    inset-inline: max(1rem, calc((100vw - 32rem) / 2));
    top: 15vh;
    display: grid;
    gap: .75rem;
    padding: 1.5rem;
  }
  .smrt-live-kitchen-bridge__recovery h2, .smrt-live-kitchen-bridge__recovery p {
    margin: 0;
  }
  .smrt-live-kitchen-bridge__preserved {
    padding: var(--smrt-spacing-2, .5rem) var(--smrt-spacing-4, 1rem);
  }
  .smrt-live-kitchen-bridge__preserved textarea {
    width: 100%;
    min-height: 8rem;
  }
  .smrt-live-kitchen-bridge__recovery textarea {
    min-height: 10rem;
    max-height: 35vh;
    width: 100%;
  }
}

@layer smrt.theme {
  .smrt-live-kitchen-bridge__error {
    color: var(--smrt-color-on-error-container);
    background: var(--smrt-color-error-container);
  }
  .smrt-live-kitchen-bridge__backdrop {
    background: rgb(0 0 0 / .45);
  }
  .smrt-live-kitchen-bridge__recovery {
    border-radius: var(--smrt-radius-large, .75rem);
    background: var(--smrt-surface-raised, white);
    color: var(--smrt-color-on-surface, black);
    box-shadow: var(--smrt-elevation-4);
  }
  .smrt-live-kitchen-bridge__preserved {
    color: var(--smrt-color-on-error-container);
    background: var(--smrt-color-error-container);
  }
}

</style>
