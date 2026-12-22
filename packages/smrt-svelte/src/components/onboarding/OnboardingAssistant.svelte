<!--
  OnboardingAssistant: the assistant dock for the first-run and settings
  surfaces. It wraps AssistantDock with an introduction that says what the
  assistant can do in this app; when no AI engine is set up it shows a notice
  in place of the dock. With `speakReplies` it can read replies aloud with a
  voice installed on this computer.
-->
<script lang="ts">
import {
  AiUnavailableNotice,
  AssistantDock,
  type AssistantDockController,
  type AssistantTransport,
} from '@happyvertical/smrt-chat/svelte';
import type { DataSurfaceRegistry } from '@happyvertical/smrt-ui/data-surface';
import type { DictationSourceProvider } from '@happyvertical/smrt-ui/forms';
import { Switch } from '@happyvertical/smrt-ui/forms';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button } from '@happyvertical/smrt-ui/ui';
import {
  createReplyPlayback,
  type ReplyPlayback,
} from '@happyvertical/smrt-ui/utils/reply-playback.js';
import { untrack } from 'svelte';
import { M as ConnectM } from '../../i18n/strings.connect-ai.js';
import { M } from '../../i18n/strings.onboarding.js';

let {
  transport,
  registry,
  visible = true,
  contextMode,
  messageFormat,
  toolPresentation,
  introduction,
  dictation = null,
  speakReplies = false,
}: {
  /** Thread and message backend for the assistant dock. */
  transport: AssistantTransport;
  /** The host shell's data-surface registry, passed to the dock. */
  registry: DataSurfaceRegistry;
  /** Whether the dock is currently visible; its polling pauses while false. Default true. */
  visible?: boolean;
  /** Where the assistant gets its working context; see `AssistantDock`. */
  contextMode?: 'server' | 'data-surfaces';
  /** How message text renders: plain `text` (default) or `markdown`. */
  messageFormat?: 'text' | 'markdown';
  /** `generic` shows a plain summary in place of a tool's own name and arguments. */
  toolPresentation?: 'generic';
  /**
   * What the assistant can do here, shown until the first message: the lists
   * it can see (the first three are named), the actions it may take (`read`,
   * `create`, `update`, `customize`) and whether an AI engine is configured;
   * `configured: false` shows a connect-AI notice in place of the dock, or,
   * with `unavailable: 'built-in'`, that the Mac's own AI the owner chose
   * cannot answer now. `textOnly` is an AI without the app's tools: a line
   * under the composer says so, with a way to choose another. Omit for no
   * introduction.
   */
  introduction?: {
    lists: string[];
    actions: string[];
    configured: boolean;
    unavailable?: 'built-in';
    textOnly?: boolean;
  };
  /** On-device speech source for the composer's microphone; none shows no microphone. */
  dictation?: DictationSourceProvider | null;
  /**
   * Offer "Speak replies": off until the person turns it on, remembered on
   * this device. It appears after they first use the assistant, and only when
   * this computer has its own voice for the page's language; a network voice
   * is never used.
   */
  speakReplies?: boolean;
} = $props();
const i18n = useI18n();
const { t } = i18n;

/** One choice per device, not per conversation. */
const SPEAK_REPLIES_KEY = 'smrt-assistant:speak-replies';
let root = $state<HTMLElement>();
let playback: ReplyPlayback | undefined;
let speakStatus = $state<ReplyPlayback['status']>('unavailable');
let speaking = $state(false);
let used = false;
let readReply: ((text: string) => void) | undefined;

/** The page's language, in the person's own region when it is the same one. */
function voiceLanguage(locale: string): string {
  try {
    const preferred = new Intl.Locale(navigator.language);
    const own = new Intl.Locale(locale);
    return !own.region && preferred.language === own.language
      ? preferred.baseName
      : own.baseName;
  } catch {
    return locale;
  }
}

function deviceStorage(): Storage | undefined {
  try {
    return window.localStorage;
  } catch {
    // Blocked storage: the choice lasts for this page.
    return undefined;
  }
}

const stopSpeaking = () => playback?.stop();

$effect(() => {
  if (!speakReplies) return;
  const language = voiceLanguage(i18n.locale);
  const current = createReplyPlayback({
    browser: window,
    language,
    storage: deviceStorage(),
    preference: SPEAK_REPLIES_KEY,
    onchange: () => {
      speakStatus = current.status;
      speaking = current.speaking;
    },
  });
  playback = current;
  // A new language after first use; otherwise the speech API waits for it.
  untrack(() => {
    if (used) current.connect();
  });
  window.addEventListener('pagehide', stopSpeaking);
  return () => {
    window.removeEventListener('pagehide', stopSpeaking);
    current.destroy();
    playback = undefined;
    readReply = undefined;
    speakStatus = 'unavailable';
    speaking = false;
  };
});

// The first use of the assistant, never page load, reaches the speech API.
// `click`, not `pointerdown`: the row it adds must not move what is pressed.
$effect(() => {
  const element = root;
  if (!element) return;
  const connect = () => {
    used = true;
    playback?.connect();
  };
  element.addEventListener('click', connect, true);
  element.addEventListener('keydown', connect, true);
  element.addEventListener('input', stopSpeaking);
  return () => {
    element.removeEventListener('click', connect, true);
    element.removeEventListener('keydown', connect, true);
    element.removeEventListener('input', stopSpeaking);
  };
});

$effect(() => {
  if (!visible) stopSpeaking();
});

function handleTurnStart() {
  stopSpeaking();
  readReply = playback?.beginReply();
}

function handleReply(text: string) {
  readReply?.(text);
  readReply = undefined;
}
let controller = $state<AssistantDockController>();
const help = $derived(
  introduction?.actions.includes('read')
    ? introduction.actions.includes('create')
      ? M['ui.onboarding.find_add']
      : M['ui.onboarding.find']
    : introduction?.actions.includes('create')
      ? M['ui.onboarding.add']
      : introduction?.actions.includes('update')
        ? M['ui.onboarding.change']
        : introduction?.actions.includes('customize')
          ? M['ui.onboarding.build']
          : undefined,
);
</script>
<div bind:this={root} class="smrt-onboarding-assistant__root" data-smrt-component="OnboardingAssistant">
{#if introduction?.configured === false && introduction.unavailable === 'built-in'}
  <div class="smrt-onboarding-assistant__introduction" role="status">
    <p>{t(ConnectM['ui.connect_ai.builtin_lost'])}</p>
    <Button variant="secondary" href="/settings">{t(M['ui.onboarding.ai'])}</Button>
  </div>
{:else if introduction?.configured === false}
  <AiUnavailableNotice status={{ reason: 'unconfigured' }} settingsHref="/settings" settingsLabel={t(M['ui.onboarding.connect_prompt'])} />
{:else}
{#if introduction && !controller?.messages.length}
  <div class="smrt-onboarding-assistant__introduction" aria-label={t(M['ui.onboarding.ai'])}>
    {#if introduction.lists.length}<p>{t(M['ui.onboarding.lists'], { lists: introduction.lists.slice(0, 3).join(', ') })}</p>{/if}
    {#if help}<p>{t(help)}</p>{/if}
  </div>
{/if}
{#if speakStatus !== 'unavailable'}
  <div class="smrt-onboarding-assistant__voice">
    <Switch
      size="sm"
      label={t(M['ui.onboarding.speak_replies'])}
      checked={speakStatus === 'on'}
      interaction={false}
      onchange={() => playback?.toggle()}
    />
    {#if speaking}
      <Button type="button" size="sm" variant="secondary" onclick={stopSpeaking}>{t(M['ui.onboarding.stop_speaking'])}</Button>
    {/if}
  </div>
{/if}
<div class="smrt-onboarding-assistant__dock"><AssistantDock {transport} {registry} {visible} {contextMode} {messageFormat} {toolPresentation} {dictation} ondictationstart={stopSpeaking} onthreadopen={stopSpeaking} onturnstart={handleTurnStart} onreply={handleReply} aiSettingsHref="/settings" oncontroller={next => { controller = next; }} /></div>
{#if introduction?.textOnly}
  <p class="smrt-onboarding-assistant__limit">{t(M['ui.onboarding.text_only'])} <a href="/settings#connect-ai">{t(M['ui.onboarding.choose_other_ai'])}</a></p>
{/if}
{/if}
</div>
<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .smrt-onboarding-assistant__root {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
  }
  .smrt-onboarding-assistant__dock {
    flex: 1;
    min-height: 0;
  }
  .smrt-onboarding-assistant__introduction {
    padding: var(--smrt-spacing-3);
  }
  .smrt-onboarding-assistant__limit {
    margin: 0;
    padding: var(--smrt-spacing-1) var(--smrt-spacing-3) var(--smrt-spacing-2);
  }
  .smrt-onboarding-assistant__voice {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--smrt-spacing-2);
    padding: var(--smrt-spacing-1) var(--smrt-spacing-3);
  }
}

@layer smrt.theme {
  .smrt-onboarding-assistant__introduction {
    color: var(--smrt-color-on-surface);
  }
}
</style>
