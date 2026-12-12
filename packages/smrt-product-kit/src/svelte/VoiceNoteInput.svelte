<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { onMount } from 'svelte';
import { M } from '../i18n/messages.js';
import type { SupportApi } from './api.js';
import type { SupportAlertKey } from './localization.js';
import {
  RECORDING_LIMIT_MS,
  SUPPORT_AUDIO_TYPES,
  SUPPORT_VOICE_MAX_BYTES,
  voiceMedia,
} from './voice-media.js';

interface Props {
  voiceNote: Blob | null;
  busy: boolean;
  active?: boolean;
  disabled?: boolean;
  canAttach?: boolean;
  canTranscribe: boolean;
  transcribe?: SupportApi['transcribe'];
  ontranscribed: (transcript: string) => void;
}

let {
  voiceNote = $bindable(),
  busy = $bindable(),
  active = true,
  disabled = false,
  canAttach = true,
  canTranscribe,
  transcribe,
  ontranscribed,
}: Props = $props();
const { t } = useI18n();
let audioUrl = $state<string | undefined>();
let mediaType = $state<string | undefined>();
let phase = $state<'idle' | 'requesting' | 'recording' | 'stopping'>('idle');
let transcribing = $state(false);
let alert = $state<SupportAlertKey | null>(null);
let attempt = 0;
let recorder: MediaRecorder | null = null;
let stream: MediaStream | null = null;
let stopTimer: ReturnType<typeof setTimeout> | undefined;

onMount(() => {
  if (
    typeof navigator.mediaDevices?.getUserMedia === 'function' &&
    typeof MediaRecorder !== 'undefined'
  ) {
    mediaType = SUPPORT_AUDIO_TYPES.find((type) =>
      MediaRecorder.isTypeSupported(type),
    );
  }
  const stopIfHidden = () => {
    if (document.hidden && phase !== 'idle') cancelRecording();
  };
  document.addEventListener('visibilitychange', stopIfHidden);
  return () => document.removeEventListener('visibilitychange', stopIfHidden);
});

$effect(() => {
  if (active && canAttach) return cancelRecording;
});

$effect(() => {
  const clip = voiceNote;
  if (!active || !clip || typeof URL.createObjectURL !== 'function') return;
  const url = URL.createObjectURL(clip);
  audioUrl = url;
  return () => {
    URL.revokeObjectURL(url);
    audioUrl = undefined;
  };
});

function releaseMicrophone() {
  clearTimeout(stopTimer);
  for (const track of stream?.getTracks() ?? []) track.stop();
  stream = null;
}

function cancelRecording() {
  attempt += 1;
  if (recorder) {
    recorder.onstop = null;
    recorder.onerror = null;
    recorder.ondataavailable = null;
    if (recorder.state !== 'inactive') recorder.stop();
  }
  recorder = null;
  releaseMicrophone();
  phase = 'idle';
  busy = false;
}

function useClip(clip: Blob) {
  if (
    !SUPPORT_AUDIO_TYPES.some((type) => type === clip.type.split(';', 1)[0])
  ) {
    alert = M['product_kit.voice.unsupported_type'];
  } else if (clip.size === 0 || clip.size > SUPPORT_VOICE_MAX_BYTES) {
    alert = M['product_kit.voice.size_limit'];
  } else {
    voiceNote = clip;
    alert = null;
  }
}

function pickAudio(event: Event) {
  const input = event.currentTarget as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (active && canAttach && file) useClip(file);
}

async function startRecording() {
  if (!mediaType || phase !== 'idle' || !active || !canAttach) return;
  const recordingAttempt = ++attempt;
  phase = 'requesting';
  busy = true;
  alert = null;
  try {
    const microphone = await navigator.mediaDevices.getUserMedia({
      audio: true,
    });
    if (
      recordingAttempt !== attempt ||
      !active ||
      !canAttach ||
      document.hidden
    ) {
      for (const track of microphone.getTracks()) track.stop();
      if (recordingAttempt === attempt) cancelRecording();
      return;
    }
    stream = microphone;
    const capture = new MediaRecorder(microphone, {
      mimeType: mediaType,
      audioBitsPerSecond: 64_000,
    });
    recorder = capture;
    const chunks: Blob[] = [];
    capture.ondataavailable = (event) => {
      if (event.data.size) chunks.push(event.data);
    };
    capture.onerror = () => {
      cancelRecording();
      alert = M['product_kit.voice.recording_error'];
    };
    capture.onstop = () => {
      recorder = null;
      releaseMicrophone();
      phase = 'idle';
      busy = false;
      if (active && canAttach && !document.hidden) {
        useClip(new Blob(chunks, { type: capture.mimeType }));
      }
    };
    capture.start();
    phase = 'recording';
    stopTimer = setTimeout(stopRecording, RECORDING_LIMIT_MS);
  } catch {
    if (recordingAttempt !== attempt) return;
    cancelRecording();
    alert = M['product_kit.voice.recording_error'];
  }
}

function stopRecording() {
  if (recorder?.state !== 'recording') return;
  phase = 'stopping';
  recorder.stop();
  releaseMicrophone();
}

async function transcribeClip() {
  const clip = voiceNote;
  if (!active || !clip || !transcribe || transcribing) return;
  const transcriptionAttempt = attempt;
  transcribing = true;
  alert = null;
  try {
    const media = await voiceMedia(clip);
    if (!active || attempt !== transcriptionAttempt || voiceNote !== clip)
      return;
    const { transcript } = await transcribe(media);
    const text = transcript.trim();
    if (!text) throw new Error('Empty transcript');
    if (
      active &&
      attempt === transcriptionAttempt &&
      voiceNote === clip &&
      canTranscribe
    )
      ontranscribed(text.slice(0, 8000));
  } catch {
    if (active && attempt === transcriptionAttempt && voiceNote === clip)
      alert = M['product_kit.voice.transcription_error'];
  } finally {
    transcribing = false;
  }
}
</script>

<fieldset disabled={!active || disabled}>
  <legend>{t(M['product_kit.voice.label'])}</legend>
  <div class="smrt-voice-note__actions">
    {#if phase === 'recording'}
      <button type="button" onclick={stopRecording}>{t(M['product_kit.voice.stop'])}</button>
    {:else if phase === 'requesting'}
      <button type="button" onclick={cancelRecording}>{t(M['product_kit.voice.cancel'])}</button>
    {:else if canAttach && mediaType && !voiceNote}
      <button type="button" onclick={startRecording} disabled={busy}>{t(M['product_kit.voice.record'])}</button>
    {/if}
    {#if canAttach && !voiceNote && phase === 'idle'}
      <label class="smrt-voice-note__file">
        <span>{t(M['product_kit.voice.choose'])}</span>
        <input type="file" accept={SUPPORT_AUDIO_TYPES.join(',')} onchange={pickAudio} />
      </label>
    {/if}
    {#if voiceNote}
      <button type="button" onclick={() => { voiceNote = null; alert = null; }}>
        {t(M['product_kit.voice.remove'])}
      </button>
      {#if canAttach && transcribe && canTranscribe}
        <button type="button" onclick={transcribeClip} disabled={transcribing}>
          {t(transcribing ? M['product_kit.voice.transcribing'] : M['product_kit.voice.transcribe'])}
        </button>
      {/if}
    {/if}
  </div>
  {#if voiceNote && audioUrl}
    <!-- svelte-ignore a11y_media_has_caption (Local playback of the user's draft recording.) -->
    <audio src={audioUrl} controls preload="metadata" aria-label={t(M['product_kit.voice.preview'])}></audio>
  {/if}
  {#if alert}<p role="alert">{t(alert)}</p>{/if}
</fieldset>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  fieldset {
    display: grid;
    gap: 0.5rem;
    min-inline-size: 0;
  }
  .smrt-voice-note__actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }
  .smrt-voice-note__file {
    position: relative;
    display: inline-grid;
    place-items: center;
    min-block-size: 2.75rem;
    padding-inline: 0.75rem;
  }
  input[type='file'] {
    position: absolute;
    inset: 0;
    inline-size: 100%;
    opacity: 0;
    cursor: pointer;
  }
  audio {
    display: block;
    max-inline-size: 100%;
  }
}
@layer smrt.theme {
  .smrt-voice-note__file { border: var(--smrt-hairline); }
  .smrt-voice-note__file:focus-within {
    outline: var(--smrt-focus-ring-width) solid var(--smrt-focus-ring-color);
    outline-offset: var(--smrt-focus-ring-offset);
  }
}
</style>
