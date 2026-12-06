<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { L } from '../../../i18n/strings.localization.js';

const packageI18n = useI18n();
const { t } = packageI18n;

import { untrack } from 'svelte';
import { useSTT } from '../../../hooks/useSTT.svelte.js';
import { renderBrowserAIMessage } from '../error-presentation.js';
import DownloadProgress from './DownloadProgress.svelte';

export interface Props {
  /** Callback with transcribed text */
  onTranscription?: (text: string) => void;
  /** Language code (BCP-47) */
  language?: string;
  /** Enable continuous mode */
  continuous?: boolean;
  /** Size of the button */
  size?: 'sm' | 'md' | 'lg';
  /** Disabled state */
  disabled?: boolean;
}

const {
  onTranscription,
  language = 'en-US',
  continuous = false,
  size = 'md',
  disabled = false,
}: Props = $props();

const stt = useSTT();

// Track lastResult to call callback - use untrack to prevent infinite loops
let lastSeenResult = '';
$effect(() => {
  const result = stt.lastResult;
  if (result && result !== lastSeenResult) {
    lastSeenResult = result;
    untrack(() => {
      onTranscription?.(result);
    });
  }
});

async function handleToggle() {
  if (disabled) return;

  if (stt.isListening) {
    await stt.stop();
  } else {
    await stt.start({ language, continuous });
  }
}
</script>

<div class="smrt-voice-input__root" class:smrt-voice-input__sm={size === 'sm'} class:smrt-voice-input__lg={size === 'lg'} data-smrt-component="VoiceInput">
  {#if stt.isInitializing}
    <DownloadProgress
      progress={stt.downloadProgress ? {
        state: 'downloading',
        percent: stt.downloadProgress,
        bytesLoaded: 0,
        bytesTotal: 0
      } : null}
      label={t(L["ui.localized.voice_input.loading_speech_recognition"])}
    />
  {:else if stt.error}
    <div class="smrt-voice-input__error" data-smrt-part="error">
      <span class="smrt-voice-input__error-icon" data-smrt-part="icon">!</span>
      <span>{renderBrowserAIMessage(packageI18n, stt.error, stt.error.message)}</span>
    </div>
  {:else}
    <!-- raw-primitive-allow: bespoke circular mic toggle with a listening-state pulse animation, the core voice-input control; not a standard action button -->
    <button
      type="button"
      class="smrt-voice-input__mic-button"
      class:smrt-voice-input__listening={stt.isListening}
      onclick={handleToggle}
      {disabled}
      aria-label={stt.isListening ? t(L["ui.localized.voice_input.stop_listening"]) : t(L["ui.localized.voice_input.start_listening"])}
      data-smrt-part="trigger"
    >
      <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M12 14c1.66 0 3-1.34 3-3V5c0-1.66-1.34-3-3-3S9 3.34 9 5v6c0 1.66 1.34 3 3 3z" />
        <path d="M17 11c0 2.76-2.24 5-5 5s-5-2.24-5-5H5c0 3.53 2.61 6.43 6 6.92V21h2v-3.08c3.39-.49 6-3.39 6-6.92h-2z" />
      </svg>
    </button>
  {/if}
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-voice-input__root {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--smrt-spacing-sm);
  }
  .smrt-voice-input__mic-button {
    width: 3rem;
    height: 3rem;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .smrt-voice-input__mic-button:disabled {
    cursor: not-allowed;
  }
  .smrt-voice-input__mic-button svg {
    width: 1.5rem;
    height: 1.5rem;
  }
  /* Size variants */
  .smrt-voice-input__sm .smrt-voice-input__mic-button {
    width: 2.5rem;
    height: 2.5rem;
  }
  .smrt-voice-input__sm .smrt-voice-input__mic-button svg {
    width: 1.25rem;
    height: 1.25rem;
  }
  .smrt-voice-input__lg .smrt-voice-input__mic-button {
    width: 4rem;
    height: 4rem;
  }
  .smrt-voice-input__lg .smrt-voice-input__mic-button svg {
    width: 2rem;
    height: 2rem;
  }
  .smrt-voice-input__error {
    display: flex;
    align-items: center;
    gap: var(--smrt-spacing-sm);
    padding: var(--smrt-spacing-md) var(--smrt-spacing-md);
  }
  .smrt-voice-input__error-icon {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 20px;
    height: 20px;
  }
}

@layer smrt.theme {
  .smrt-voice-input__mic-button {
    border-radius: var(--smrt-radius-full, 50%);
    border: none;
    background: var(--smrt-color-primary);
    color: var(--smrt-color-on-primary);
    transition: all var(--smrt-duration-short3, 200ms) var(--smrt-easing-standard, ease);
    box-shadow: var(--smrt-elevation-1, 0 2px 4px rgba(0, 0, 0, 0.1));
  }
  .smrt-voice-input__mic-button:hover:not(:disabled) {
    background: var(--smrt-color-primary-container);
    opacity: 0.9;
    transform: scale(1.05);
  }
  .smrt-voice-input__mic-button:disabled {
    opacity: 0.5;
  }
  .smrt-voice-input__mic-button.smrt-voice-input__listening {
    background: var(--smrt-color-error);
    animation: pulse 1.5s ease-in-out infinite;
  }
  @keyframes pulse {
    0%, 100% {
      transform: scale(1);
      box-shadow: 0 0 0 0
        color-mix(in srgb, var(--smrt-color-error) 40%, transparent);
    }
    50% {
      transform: scale(1.05);
      box-shadow: 0 0 0 10px transparent;
    }
  }
  .smrt-voice-input__error {
    background: var(--smrt-color-error-container);
    border: 1px solid var(--smrt-color-error);
    border-radius: var(--smrt-radius-medium);
    color: var(--smrt-color-on-error-container);
    font: var(--smrt-typography-body-medium-font, 0.875rem / 1.25 sans-serif);
  }
  .smrt-voice-input__error-icon {
    background: var(--smrt-color-error);
    color: var(--smrt-color-on-error);
    border-radius: var(--smrt-radius-full, 50%);
    font-weight: var(--smrt-typography-weight-bold, 700);
    font: var(--smrt-typography-label-small-font, 0.75rem / 1 sans-serif);
  }
  @media (prefers-reduced-motion: reduce) {
    .smrt-voice-input__mic-button {
      transition: none;
    }
    .smrt-voice-input__mic-button:hover:not(:disabled) {
      transform: none;
    }
    .smrt-voice-input__mic-button.smrt-voice-input__listening {
      animation: none;
    }
  }
}

</style>
