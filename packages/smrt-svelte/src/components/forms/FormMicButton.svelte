<script lang="ts">
import { L } from '../../i18n/strings.localization.js';

const packageI18n = useI18n();
const { t } = packageI18n;

import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { useAppState } from '../../hooks/useAppState.svelte.js';
import { M } from '../../i18n/strings.forms.js';
import { tryGetFormContext } from '../../state/form-context.js';

export interface Props {
  /** Size of the mic icon */
  size?: number;
  /** Additional CSS class */
  class?: string;
}

let { size = 16, class: className = '' }: Props = $props();

const app = useAppState();
const formContext = tryGetFormContext();

const isSmrt = $derived(app.state.mode === 'smrt');

// Use $state + $effect to track context values since getters don't propagate reactivity
let isListening = $state(false);
let isExtracting = $state(false);

// Poll the context state - this will update when the form state changes
// Using a fast polling interval (50ms) to reduce UI lag
$effect(() => {
  const checkState = () => {
    if (formContext) {
      isListening = formContext.isFormListening;
      isExtracting = formContext.isExtracting;
    }
  };

  // Check immediately
  checkState();

  // Set up fast polling interval for state changes
  const interval = setInterval(checkState, 50);

  return () => clearInterval(interval);
});

function handleClick() {
  formContext?.toggleListening();
}

// Keyboard activation for the role="button" span. A native <button> activates
// on both Enter and Space; this custom control must replicate both (CS2).
function handleKeydown(e: KeyboardEvent) {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  e.preventDefault();
  handleClick();
}
</script>

{#if isSmrt && formContext}
  <span
    class="smrt-form-mic-button__root {className}"
    class:smrt-form-mic-button__listening={isListening}
    class:smrt-form-mic-button__extracting={isExtracting}
    onclick={handleClick}
    onkeydown={handleKeydown}
    role="button"
    tabindex="0"
    aria-label={isListening ? t(L["ui.localized.form_mic_button.stop_listening"]) : t(L["ui.localized.form_mic_button.click_to_speak"])} data-smrt-component="FormMicButton"
  >
    {#if isExtracting}
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        class="smrt-form-mic-button__spinner"
        data-smrt-part="spinner"
      >
        <circle cx="12" cy="12" r="10" stroke-dasharray="32" stroke-dashoffset="12"/>
      </svg>
    {:else}
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
      >
        <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/>
        <path d="M19 10v2a7 7 0 0 1-14 0v-2"/>
        <line x1="12" x2="12" y1="19" y2="22"/>
      </svg>
    {/if}
    {#if isListening}
      <span class="smrt-form-mic-button__tooltip" data-smrt-part="description">{t(M['ui.form_mic_button.tooltip'])}</span>
    {/if}
  </span>
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-form-mic-button__root {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    position: relative;
    cursor: pointer;
    margin-left: 0.5rem;
  }
  .smrt-form-mic-button__tooltip {
    position: absolute;
    top: 100%;
    left: 50%;
    margin-top: 0.5rem;
    padding: 0.5rem 0.75rem;
    white-space: nowrap;
    z-index: var(--smrt-z-index-tooltip, 1600);
    transform: translateX(-50%);
  }
  .smrt-form-mic-button__tooltip::before {
    position: absolute;
    bottom: 100%;
    left: 50%;
    content: '';
    transform: translateX(-50%);
  }
}

@layer smrt.theme {
  .smrt-form-mic-button__root {
    color: var(--smrt-color-on-surface-variant);
    transition: color var(--smrt-duration-short2, 150ms) var(--smrt-easing-standard, ease);
    vertical-align: middle;
  }
  .smrt-form-mic-button__root:hover {
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-form-mic-button__root.smrt-form-mic-button__listening {
    color: var(--smrt-color-primary);
    animation: pulse 1.5s ease-in-out infinite;
  }
  .smrt-form-mic-button__root.smrt-form-mic-button__extracting {
    color: var(--smrt-color-primary);
  }
  .smrt-form-mic-button__tooltip {
    background: var(--smrt-color-inverse-surface, var(--smrt-color-on-surface));
    color: var(--smrt-color-inverse-on-surface);
    font-size: var(--smrt-typography-label-medium-size, 0.75rem);
    font-weight: var(--smrt-typography-weight-normal, 400);
    border-radius: 0.375rem;
    box-shadow: var(--smrt-elevation-2, 0 4px 6px -1px color-mix(in srgb, var(--smrt-color-shadow) 10%, transparent));
  }
  .smrt-form-mic-button__tooltip::before {
    border: 6px solid transparent;
    border-bottom-color: var(--smrt-color-inverse-surface, var(--smrt-color-on-surface));
  }
  @keyframes pulse {
    0%, 100% {
      opacity: 1;
    }
    50% {
      opacity: 0.6;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .smrt-form-mic-button__root.smrt-form-mic-button__listening {
      animation: none;
    }
  }
  .smrt-form-mic-button__spinner {
    animation: spin 1s linear infinite;
  }
  @keyframes spin {
    from {
      transform: rotate(0deg);
    }
    to {
      transform: rotate(360deg);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .smrt-form-mic-button__spinner {
      animation: none;
    }
  }
}

</style>
