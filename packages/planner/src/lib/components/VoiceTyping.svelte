<script lang="ts">
import { formatPercent } from '../data/format.ts';
import { M } from '../i18n/strings.js';
import { usePlannerI18n } from '../i18n/use-planner-i18n.js';

const i18n = usePlannerI18n();

import { formatSize } from '../assistant/models.ts';
import type { VoiceSession } from '../assistant/voice.svelte.ts';

interface VoiceTypingProps {
  voice: VoiceSession;
}

let { voice }: VoiceTypingProps = $props();

const megabytes = $derived(Math.round(voice.size / 1_000_000));
const percent = $derived(Math.round(voice.progress * 100));
const percentText = $derived(formatPercent(percent / 100, i18n.locale));
const visible = $derived(
  voice.status === 'offer' ||
    voice.status === 'downloading' ||
    voice.status === 'error',
);
</script>

{#if visible}
  <div class="smrt-voice-typing__root" role="group" aria-label={i18n.t(M["planner.copy.voice_typing_5081d1"])} data-smrt-component="VoiceTyping">
    <svg class="smrt-voice-typing__icon" viewBox="0 0 24 24" aria-hidden="true" data-smrt-part="icon">
      <path
        d="M12 15a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3Zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V22h2v-3.08A7 7 0 0 0 19 12h-2Z"
      />
    </svg>
    <div class="smrt-voice-typing__text" data-smrt-part="body">
      {#if voice.status === 'downloading'}
        <span role="status" aria-live="polite">
          {voice.cached ? i18n.t(M["planner.copy.turning_on_voice_typing_f67e98"]) : i18n.t(M["planner.copy.downloading_speech_model_73d17d"])}
          {percentText}
        </span>
        <progress max="100" value={percent} aria-label={i18n.t(M["planner.copy.speech_model_download_65e575"])}
          >{percentText}</progress
        >
      {:else if voice.status === 'error'}
        <span class="smrt-voice-typing__error" role="alert" data-smrt-part="error"
          >{i18n.t(M["planner.copy.voice_typing_could_not_start_69c183"])} {i18n.message(voice.error)}</span
        >
      {:else if voice.cached}
        <span>
          {i18n.t(M["planner.copy.the_speech_model_is_already_on_this_device_turn_on_voic_c86a19"])}
        </span>
      {:else}
        <span>
          {i18n.t(M["planner.copy.your_browser_can_t_do_voice_typing_on_its_own_download__716909"])} {formatSize(
            megabytes, i18n.locale, i18n.t,
          )} {i18n.t(M["planner.copy.speech_model_to_talk_to_the_assistant_b4e65c"])}
        </span>
      {/if}
    </div>
    <div class="smrt-voice-typing__actions" data-smrt-part="actions">
      {#if voice.status === 'downloading'}
        <button type="button" onclick={() => voice.cancel()}>{i18n.t(M["planner.copy.cancel_19766e"])}</button>
      {:else}
        <button type="button" onclick={() => void voice.enable()}>
          {voice.status === 'error'
            ? i18n.t(M["planner.copy.try_again_d8b839"])
            : voice.cached
              ? i18n.t(M["planner.copy.turn_on_5a1f09"])
              : i18n.t(M["planner.copy.download_d6eafe"])}
        </button>
        <button type="button" onclick={() => voice.dismiss()}>{i18n.t(M["planner.copy.not_now_a0e63d"])}</button>
      {/if}
    </div>
  </div>
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-voice-typing__root {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--smrt-spacing-2);
    padding: var(--smrt-spacing-2) var(--smrt-spacing-4);
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .smrt-voice-typing__icon {
    flex: none;
    width: 1.25rem;
    height: 1.25rem;
  }
  .smrt-voice-typing__text {
    flex: 1 1 14rem;
    display: grid;
    gap: var(--smrt-spacing-1);
    min-width: 0;
  }
  .smrt-voice-typing__actions {
    display: flex;
    gap: var(--smrt-spacing-2);
  }
  progress {
    width: 100%;
  }
}

@layer smrt.theme {
  .smrt-voice-typing__root {
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-voice-typing__icon {
    fill: currentColor;
  }
  .smrt-voice-typing__error {
    color: var(--smrt-color-error);
  }
}

</style>
