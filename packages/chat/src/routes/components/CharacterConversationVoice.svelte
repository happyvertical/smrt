<script lang="ts">
/**
 * Opt-in microphone input for the local character conversation host.
 *
 * Dictation owns the only recognition subscription. The browser STT adapter
 * is imported and constructed only from the microphone button's user-gesture
 * path; typed input remains available if speech recognition is unavailable.
 */
import {
  Dictation,
  DictationButton,
  type DictationSourceProvider,
  type DictationSpeechSource,
  DictationStatus,
  Form,
  Input,
} from '@happyvertical/smrt-ui/forms';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button } from '@happyvertical/smrt-ui/ui';
import { onDestroy } from 'svelte';
import { createCaptionChannel } from '../../svelte/components/assistant/captions/caption-state.svelte.js';
import HeardCaptions from '../../svelte/components/assistant/captions/HeardCaptions.svelte';
import { M } from '../../svelte/i18n.js';
import { L } from '../../svelte/strings.js';

const i18n = useI18n();
const { t } = i18n;

export interface Props {
  /** Receives a completed spoken or typed turn. */
  onfinal: (text: string) => void | Promise<void>;
  /** Prevents starting speech or submitting text while the host is busy. */
  disabled?: boolean;
  /** Presentation preference; disabling captions never stops dictation. */
  heardSubtitles?: boolean;
}

let { onfinal, disabled = false, heardSubtitles = true }: Props = $props();
let typed = $state('');
const messageInputId = $props.id();
let sending = $state(false);
let deliveryError = $state<string | null>(null);
const heard = createCaptionChannel('heard', { ttlMs: 12_000 });
let sourceProvider: DictationSourceProvider | null = null;

// Dictation calls this only after the microphone button is clicked.
// createSttDictationSource itself memoizes the one recognizer, and
// `invalidate` forwards a retired recognizer so the next click gets a new one.
const source: DictationSourceProvider = Object.assign(
  async () => {
    if (!sourceProvider) {
      const { createSttDictationSource } = await import(
        '@happyvertical/smrt-svelte/browser-ai'
      );
      sourceProvider = createSttDictationSource();
    }
    return sourceProvider();
  },
  {
    invalidate: (retired: DictationSpeechSource) =>
      sourceProvider?.invalidate?.(retired),
  },
);

async function deliver(text: string) {
  const final = text.trim();
  if (!final || disabled || sending) return;
  deliveryError = null;
  sending = true;
  try {
    await onfinal(final);
  } catch {
    deliveryError = t(
      L[
        'chat.characterconversationvoice.your_message_could_not_be_sent_try_typing_it_again'
      ],
    );
  } finally {
    sending = false;
  }
}

const dictation = new Dictation({
  source,
  requestMicrophone: false,
  beep: false,
  onInterim: (text) => heard.setInterim(text),
  onText: (text) => {
    heard.addFinal(text);
    void deliver(text);
  },
});

function submitTyped() {
  const final = typed.trim();
  if (!final || disabled || sending) return;
  void deliver(final).then(() => {
    if (!deliveryError) typed = '';
  });
}

onDestroy(() => {
  dictation.dispose();
  heard.dispose();
});
</script>

<section class="smrt-character-conversation-voice__root" aria-label={t(M['chat.character_conversation.voice_input'])} data-smrt-component="CharacterConversationVoice">
  <div class="smrt-character-conversation-voice__actions" data-smrt-part="actions">
    <DictationButton
      {dictation}
      disabled={(sending || disabled) && dictation.state !== 'listening'}
      label={t(M['chat.character_conversation.speak'])}
      stopLabel={t(L['chat.characterconversationvoice.stop_listening'])}
      title={t(M['chat.character_conversation.speak'])}
    />
    <DictationStatus {dictation} />
  </div>

  {#if dictation.state === 'error'}
    <p class="smrt-character-conversation-voice__fallback" data-smrt-part="message" role="status">
      {t(M['chat.character_conversation.unavailable'])}
    </p>
  {/if}
  {#if deliveryError}
    <p role="alert">{deliveryError}</p>
  {/if}

  <Form onsubmit={submitTyped}>
    <label for={messageInputId}>
      {t(M['chat.character_conversation.message'])}
      <Input id={messageInputId} value={typed} oninput={(event) => (typed = event.currentTarget.value)} disabled={disabled || sending} maxlength={4000} />
    </label>
    <Button type="submit" disabled={disabled || sending || !typed.trim()} onclick={submitTyped}>{t(M['chat.character_conversation.send'])}</Button>
  </Form>

  <HeardCaptions
    enabled={heardSubtitles}
    lines={heard.lines}
    interim={heard.interim}
    placement="inline"
  />
</section>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-character-conversation-voice__root {
    display: grid;
    gap: .5rem;
  }
  .smrt-character-conversation-voice__actions {
    display: flex;
    align-items: center;
    gap: .5rem;
  }
  .smrt-character-conversation-voice__root :global([data-smrt-component="Form"]) {
    display: flex;
    inline-size: 100%;
    flex-wrap: wrap;
    align-items: end;
    gap: .5rem;
  }
  label {
    display: grid;
    gap: .25rem;
    flex: 1 1 16rem;
  }
  .smrt-character-conversation-voice__root :global([data-smrt-component="Input"]) {
    min-block-size: 2.5rem;
    padding-inline: .65rem;
  }
  .smrt-character-conversation-voice__fallback {
    margin: 0;
  }
}

</style>
