<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { L } from '../../../svelte/strings.js';

const i18n = useI18n();
const { t } = i18n;

import type {
  STTAdapter,
  TTSAdapter,
} from '@happyvertical/smrt-svelte/browser-ai';
import {
  createDataSurfaceRegistry,
  type DataSurfaceIdentity,
} from '@happyvertical/smrt-ui/data-surface';
import {
  Checkbox,
  Dictation,
  DictationButton,
  DictationStatus,
  Input,
} from '@happyvertical/smrt-ui/forms';
import { ThemeProvider } from '@happyvertical/smrt-ui/themes';
import '@happyvertical/smrt-ui/themes/styles/all.css';
import { Button } from '@happyvertical/smrt-ui/ui';
import { onDestroy } from 'svelte';
import { createInMemoryAssistantTransport } from '../../../svelte/components/assistant/assistant-transport.js';
import CaptionOverlay from '../../../svelte/components/assistant/captions/CaptionOverlay.svelte';
import {
  createCaptionChannel,
  createHeardCaptionCallbacks,
  createSpokenCaptionSession,
} from '../../../svelte/components/assistant/captions/caption-state.svelte.js';
import HeardCaptions from '../../../svelte/components/assistant/captions/HeardCaptions.svelte';
import SpokenCaptions from '../../../svelte/components/assistant/captions/SpokenCaptions.svelte';
import type { AssistantDockController } from '../../../svelte/components/assistant/create-assistant-dock-controller.svelte.js';
import FloatingAssistant from '../../../svelte/components/assistant/FloatingAssistant.svelte';
import {
  createSyntheticPlayback,
  createSyntheticSpeechSource,
  MockAssistantActionClient,
} from './fixture.js';

const heard = createCaptionChannel('heard', { maxLines: 3 });
const spoken = createCaptionChannel('spoken', { maxLines: 2 });
const heardCallbacks = createHeardCaptionCallbacks(heard);
const speech = createSyntheticSpeechSource();
const playback = createSyntheticPlayback();
let speaking = createSpokenCaptionSession(playback.adapter, spoken);
let realMicrophone = $state(false);
let sourceLocked = $state(false);
let realSpeech: STTAdapter | undefined;
let realPlayback: TTSAdapter | undefined;
let heardEnabled = $state(true);
let spokenEnabled = $state(true);
let listeningMode = $state(true);
let ready = $state(false);
let sending = $state(false);
let notice = $state(
  t(L['chat.page.start_listening_to_use_the_synthetic_speech_controls']),
);
let projectStatus = $state('pending');
let revision = $state(1);
let sentTurns = $state(0);
let controller = $state<AssistantDockController>();
let disposed = false;
let requestSequence = 0;

const identity: DataSurfaceIdentity = {
  surfaceId: 'listening-project',
  kind: 'table',
  subject: { type: 'tenant', id: 'demo-tenant' },
};
const registry = createDataSurfaceRegistry();
const unregister = registry.register({
  descriptor: {
    version: 1,
    identity,
    schemaVersion: 1,
    label: t(L['chat.page.project_status']),
    rowKey: 'id',
    columns: [
      {
        id: 'id',
        label: 'Project',
        capabilities: ['read', 'project'],
        role: 'row-key',
      },
      {
        id: 'status',
        label: t(L['chat.page.status']),
        capabilities: ['read', 'project'],
      },
    ],
    query: {
      modes: ['rows'],
      projectableColumnIds: ['id', 'status'],
      searchableColumnIds: [],
      filterableColumnIds: [],
      sortableColumnIds: [],
    },
    actions: [
      {
        id: 'set-status',
        label: t(L['chat.page.mark_project_ready']),
        selectionScopes: ['explicit-ids'],
        requiresConfirmation: true,
      },
    ],
    controls: [
      {
        id: 'data-surface.action.set-status',
        label: t(L['chat.page.mark_project_ready']),
      },
    ],
    limits: { maxQueryRows: 1, maxQueryBytes: 1000, maxSelectionSize: 1 },
  },
  getSnapshot: () => ({
    revision,
    state: { rows: [{ id: 'project-1', status: projectStatus }] },
  }),
  execute: async (command) => {
    const payload = command.payload;
    if (
      !payload ||
      typeof payload !== 'object' ||
      Array.isArray(payload) ||
      payload.status !== 'ready' ||
      payload.rowId !== 'project-1'
    ) {
      return { ok: false, reason: 'not_found' };
    }
    projectStatus = 'ready';
    revision++;
  },
});
const actionClient = new MockAssistantActionClient(registry, () => revision);
const reply =
  'I can mark the project ready. Review the change before I apply it.';
const isProjectRequest = (text: string) =>
  /mark (?:the )?project ready/i.test(text);
const transport = createInMemoryAssistantTransport({
  respond: (threadId, message) => ({
    id: `reply-${++requestSequence}`,
    threadId,
    content: isProjectRequest(message.content)
      ? reply
      : t(L['chat.page.try_saying_mark_the_project_ready']),
    role: 'assistant',
    createdAt: new Date(),
  }),
});
const approvalPending = $derived(
  Boolean(
    controller &&
      (controller.toolRequests.some(
        (request) => request.status === 'waiting',
      ) ||
        [...controller.actions.values()].some(
          (action) =>
            action.status === 'previewing' ||
            action.status === 'previewed' ||
            action.status === 'applying' ||
            action.outcomeUnknown,
        )),
  ),
);

// This is the only Dictation. The button and both caption/draft callbacks use
// the same speech source; this fixture deliberately never acquires a mic.
const dictation = new Dictation({
  source: async () => {
    sourceLocked = true;
    if (!realMicrophone) return speech.source;
    const { createSttDictationSource, BrowserSynthesisTTSAdapter } =
      await import('@happyvertical/smrt-svelte/browser-ai');
    const source = await createSttDictationSource()();
    if (disposed) {
      await source.dispose();
      throw new Error(t(L['chat.page.listening_workbench_closed']));
    }
    realSpeech = source;
    realPlayback = new BrowserSynthesisTTSAdapter();
    speaking.dispose();
    speaking = createSpokenCaptionSession(realPlayback, spoken);
    return source;
  },
  requestMicrophone: false,
  beep: false,
  onInterim: heardCallbacks.onInterim,
  onText(text) {
    heardCallbacks.onText(text);
    void sendFinal(text);
  },
});

$effect(() => {
  if (dictation.state === 'idle' || dictation.state === 'error') {
    heard.setInterim('');
  }
});

async function connect(next: AssistantDockController) {
  controller = next;
  try {
    const thread = await next.createThread(t(L['chat.page.listening_demo']));
    if (disposed) return;
    await next.openThread(thread.id);
    if (!disposed) ready = true;
  } catch (error) {
    notice = error instanceof Error ? error.message : String(error);
  }
}

async function sendFinal(text: string) {
  if (!controller || !ready || sending || disposed) return;
  if (approvalPending || controller.draft.trim()) {
    notice = t(
      L[
        'chat.page.review_the_pending_action_or_finish_the_existing_draft_before_another_voice'
      ],
    );
    return;
  }
  sending = true;
  const current = controller;
  try {
    current.setDraft(text);
    await current.send(text);
    if (disposed) return;
    sentTurns++;
    if (!isProjectRequest(text)) {
      notice = t(L['chat.page.try_saying_mark_the_project_ready']);
      return;
    }
    await current.previewAction({
      version: 1,
      requestId: `proposal-${++requestSequence}`,
      identity,
      actionId: 'set-status',
      phase: 'preview',
      selection: { scope: 'explicit-ids', rowIds: ['project-1'] },
      payload: { rowId: 'project-1', status: 'ready' },
    });
    if (disposed) return;
    notice = t(
      L[
        'chat.page.the_project_stays_unchanged_until_you_confirm_speech_cannot_approve_it'
      ],
    );
    void speaking.speak(reply).catch((error) => {
      notice = error instanceof Error ? error.message : String(error);
    });
  } catch (error) {
    current.setError(error instanceof Error ? error.message : String(error));
  } finally {
    sending = false;
  }
}

onDestroy(() => {
  disposed = true;
  dictation.dispose();
  void realSpeech?.dispose();
  void realPlayback?.dispose();
  heard.dispose();
  speaking.dispose();
  unregister();
});
</script>

<svelte:head><title>{t(L['chat.page.listening_mode_fixture'])}</title></svelte:head>

<ThemeProvider preset="material" colorScheme="light">
<main>
  <h1>{t(L['chat.page.watch_the_app_talk_to_your_assistant'])}</h1>
  <p>{t(L['chat.page.starts_with_synthetic_voice_and_playback_events_to_talk_to_the_app_choose_r'])}</p>
  <section class="smrt-listening-mode__app" data-smrt-part="body" aria-label={t(L['chat.page.observed_application'])}>
    <h2>{t(L['chat.page.project_status'])}</h2>
    <Input aria-label={t(L['chat.page.project_name'])} value="Listening demo" readonly />
    <Input aria-label={t(L['chat.page.project_status'])} value={projectStatus} readonly />
    <p>{t(L['chat.page.application_revision'])} <output data-testid="revision">{revision}</output></p>
  </section>
  <section class="smrt-listening-mode__controls" data-smrt-part="actions" aria-label={t(L['chat.page.caption_controls'])}>
    <Checkbox bind:checked={heardEnabled} label={t(L['chat.page.show_what_i_said'])} />
    <Checkbox bind:checked={spokenEnabled} label={t(L['chat.page.show_assistant_speech'])} />
    <Checkbox bind:checked={listeningMode} label={t(L['chat.page.hide_conversation_history'])} />
  </section>
  <Checkbox bind:checked={realMicrophone} disabled={sourceLocked} label={t(L['chat.page.real_microphone_and_browser_speech_opt_in'])} />
  <p>{realMicrophone ? t(L['chat.listening.the_start_listening_button_requests_browser_speech_access_browser_speech_ma']) : t(L['chat.listening.synthetic_mode_no_microphone_provider_or_audio_device_reload_to_change_voic'])}</p>
  <section class="smrt-listening-mode__controls" data-smrt-part="actions" aria-label={t(L['chat.page.voice_controls'])}>
    <DictationButton {dictation} disabled={!ready} label={t(L['chat.page.start_listening'])} stopLabel={t(L['chat.page.stop_listening'])} title={realMicrophone ? t(L['chat.listening.start_browser_speech_recognition']) : t(L['chat.listening.start_the_synthetic_speech_source'])} />
    <DictationStatus {dictation} />
    <Button disabled={!ready || realMicrophone} onclick={() => speech.emit('Mark the project', false)}>{t(L['chat.page.synthetic_interim'])}</Button>
    <Button disabled={!ready || realMicrophone} onclick={() => speech.emit('Mark the project ready.', true)}>{t(L['chat.page.synthetic_final'])}</Button>
    <Button disabled={realMicrophone} onclick={() => playback.start()}>{t(L['chat.page.playback_started'])}</Button>
    <Button disabled={realMicrophone} onclick={() => playback.boundary()}>{t(L['chat.page.playback_boundary'])}</Button>
    <Button disabled={realMicrophone} onclick={() => playback.end()}>{t(L['chat.page.playback_ended'])}</Button>
    <Button onclick={() => speaking.stop()}>{t(L['chat.page.stop_playback'])}</Button>
  </section>
  <p role="status">{notice}</p>
  <p>{t(L['chat.page.sent_turns'])} <output data-testid="sent-turns">{sentTurns}</output></p>
  <CaptionOverlay>
    <HeardCaptions enabled={heardEnabled} lines={heard.lines} interim={heard.interim} placement="bottom" />
    <SpokenCaptions enabled={spokenEnabled} lines={spoken.lines} interim={spoken.interim} placement="bottom" />
  </CaptionOverlay>
  <FloatingAssistant {transport} {registry} {actionClient} presentation={listeningMode ? 'controls' : 'full'} oncontroller={connect} launcherLabel={t(L['chat.preview.listening_assistant_launcher'])} />
</main>
</ThemeProvider>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  main {
    max-inline-size: 60rem;
    margin: 2rem auto;
    padding: 1rem 1rem 6rem;
  }
  .smrt-listening-mode__controls {
    display: flex;
    gap: .75rem;
    flex-wrap: wrap;
    align-items: center;
    margin-block: 1rem;
  }
  .smrt-listening-mode__app {
    display: grid;
    gap: .75rem;
    padding: 1rem;
  }
  @media (min-width: 48rem) {
    main {
      padding-inline-end: 30rem;
    }
  }
}

@layer smrt.theme {
  main {
    font-family: var(--smrt-font-family, system-ui, sans-serif);
    color: var(--smrt-color-on-surface);
  }
  .smrt-listening-mode__app {
    border: var(--smrt-hairline-strong);
    border-radius: var(--smrt-radius-medium, .5rem);
  }
  h1 {
    font-size: clamp(1.5rem, 4vw, 2.5rem);
  }
}

</style>
