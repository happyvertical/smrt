<script lang="ts">
import {
  mountPhotoCutout,
  type PhotoCutoutHandle,
  type PhotoCutoutRig,
} from '@happyvertical/animation';
import { detectFaceLandmarks } from '@happyvertical/images/segmentation';
import { FilePicker, Textarea } from '@happyvertical/smrt-ui/forms';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button } from '@happyvertical/smrt-ui/ui';
import { onMount } from 'svelte';
import {
  assembleCanadianSplitRig,
  type FaceOutline,
} from '../../photo-cutout-setup.js';
import {
  errorFeedback,
  feedbackText,
  type ImageFeedback,
  ImageFeedbackError,
} from '../feedback.js';
import { isolatePhotoHead } from '../head-isolation.js';
import { M } from '../i18n.js';
import { L } from '../strings.js';

const i18n = useI18n();
const { t } = i18n;

interface PersistedSetup {
  pngDataUrl: string;
  rig: PhotoCutoutRig;
  savedAt: string;
}
interface Props {
  /** Time zone for saved/loaded display timestamps; defaults to UTC. */
  timeZone?: string;
  /** @deprecated Mouth landmarks now run locally; retained for caller compatibility. */
  endpoint?: string;
  segmentationAssets?: string;
  speechPreview?: (
    text: string,
    options: {
      onLevel: (level: number) => void;
      onStart?: () => void;
      signal: AbortSignal;
    },
  ) => Promise<void>;
  saveSetup?: (
    setup: Pick<PersistedSetup, 'pngDataUrl' | 'rig'>,
  ) => Promise<{ savedAt: string }>;
  loadSetup?: () => Promise<PersistedSetup | null>;
}
interface Head {
  file: File;
  url: string;
  width: number;
  height: number;
  outline: FaceOutline;
}
type Stage = 'outline' | 'mouth-landmarks';
let {
  timeZone = 'UTC',
  segmentationAssets = '/api/dev-image-segmentation',
  speechPreview,
  saveSetup,
  loadSetup,
}: Props = $props();
let target: HTMLDivElement;
let source = $state<{ file: File; url: string } | null>(null);
let head = $state<Head | null>(null);
let busy = $state<Stage | null>(null);
let failed = $state<Stage | null>(null);
let ready = $state(false);
let open = $state(false);
let elapsed = $state(0);
let message = $state<ImageFeedback>({
  kind: 'owned',
  key: L[
    'images.ui.choose_a_photo_then_isolate_its_head_on_a_transparent_background'
  ],
});
let messageVars = $state<{ error?: ImageFeedback; time?: string }>({});
function setMessage(
  key: keyof typeof L,
  vars: { error?: ImageFeedback; time?: string } = {},
) {
  message = { kind: 'owned', key };
  messageVars = vars;
}
const displayVars = $derived({
  error: messageVars.error ? feedbackText(t, messageVars.error) : '',
  time: messageVars.time
    ? new Date(messageVars.time).toLocaleTimeString(i18n.locale, {
        timeZone,
      })
    : '',
});
let request: AbortController | null = null;
let generation = 0;
let mounted: PhotoCutoutHandle | null = null;
let activeAsset = $state<File | null>(null);
let currentRig = $state<PhotoCutoutRig | null>(null);
let persisting = $state<'save' | 'load' | null>(null);
let timer: ReturnType<typeof setInterval> | null = null;
let editedSpeech = $state<string | undefined>(undefined);
const speechText = $derived(
  editedSpeech ?? t(M['images.photo_cutout_setup.speech_sample']),
);
let speaking = $state(false);
let speechStarted = $state(false);
let speechRequest: AbortController | null = null;

function stopTimer() {
  if (timer) clearInterval(timer);
  timer = null;
}
function invalidate() {
  generation++;
  request?.abort();
  request = null;
  stopTimer();
  busy = null;
  return generation;
}
function neutralExpression() {
  mounted?.setExpression({ headTiltDegrees: 0, jawTiltDegrees: 0 });
}
function stopSpeech(announce = true) {
  const active = speechRequest;
  active?.abort();
  speechRequest = null;
  speaking = false;
  speechStarted = false;
  open = false;
  mounted?.setMouthOpen(0);
  neutralExpression();
  if (announce && active) setMessage(L['images.ui.speech_stopped']);
}
function destroyPreview() {
  stopSpeech(false);
  mounted?.destroy();
  mounted = null;
  activeAsset = null;
  currentRig = null;
  ready = false;
  open = false;
}
onMount(() => () => {
  invalidate();
  destroyPreview();
  if (source) URL.revokeObjectURL(source.url);
  if (head) URL.revokeObjectURL(head.url);
});
function select(files: File[]) {
  const file = files[0];
  if (!file) return;
  if (
    !['image/png', 'image/jpeg', 'image/webp'].includes(file.type) ||
    file.size > 8 * 1024 * 1024
  ) {
    setMessage(
      L[
        'images.ui.choose_a_png_jpeg_or_webp_below_8_mb_your_previous_photo_is_still_selected'
      ],
    );
    return;
  }
  invalidate();
  destroyPreview();
  if (source) URL.revokeObjectURL(source.url);
  if (head) URL.revokeObjectURL(head.url);
  source = { file, url: URL.createObjectURL(file) };
  head = null;
  failed = null;
  setMessage(
    L[
      'images.ui.photo_is_local_isolate_head_to_remove_its_background_on_this_device'
    ],
  );
}
const read = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () =>
      reject(
        reader.error ??
          new ImageFeedbackError(L['images.ui.could_not_read_photo']),
      );
    reader.readAsDataURL(file);
  });
async function imageAt(url: string) {
  const image = new Image();
  image.src = url;
  await image.decode();
  return image;
}
function dataUrlFile(dataUrl: string, name: string) {
  const invalidPng = L['images.ui.saved_character_cutout_is_not_a_png'];
  const match = /^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl);
  if (!match) throw new ImageFeedbackError(invalidPng);
  let binary: string;
  try {
    binary = atob(match[1]);
  } catch {
    throw new ImageFeedbackError(invalidPng);
  }
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++)
    bytes[index] = binary.charCodeAt(index);
  return new File([bytes], name, { type: 'image/png' });
}
function mountPreview(rig: PhotoCutoutRig, asset: File, token: number) {
  destroyPreview();
  activeAsset = asset;
  currentRig = rig;
  mounted = mountPhotoCutout(rig, {
    target,
    resolveAsset: async () => asset,
    onError: (error) => {
      if (generation !== token) return;
      ready = false;
      failed = 'mouth-landmarks';
      setMessage(L['images.ui.preview_failed'], {
        error: errorFeedback(error),
      });
    },
  });
  ready = true;
}
async function run(stage: Stage) {
  const selected = source;
  const isolated = head;
  if (!selected || (stage === 'mouth-landmarks' && !isolated)) return;
  stopSpeech(false);
  invalidate();
  const token = generation;
  const controller = new AbortController();
  request = controller;
  busy = stage;
  failed = null;
  elapsed = 0;
  const started = Date.now();
  timer = setInterval(() => {
    elapsed = Math.floor((Date.now() - started) / 1000);
  }, 1000);
  setMessage(
    stage === 'outline'
      ? L['images.ui.isolating_head_on_a_transparent_background']
      : L['images.ui.locating_mouth_and_chin_on_the_transparent_head'],
  );
  try {
    if (stage === 'outline') {
      const image = await imageAt(selected.url);
      controller.signal.throwIfAborted();
      const next = await isolatePhotoHead(image, {
        assetBaseUrl: segmentationAssets,
        signal: controller.signal,
        onProgress: (stage) => {
          if (generation === token)
            setMessage(
              stage === 'loading'
                ? L['images.ui.loading_local_head_isolation']
                : L['images.ui.isolating_original_photo_pixels_on_this_device'],
            );
        },
      });
      if (generation !== token) return;
      if (head) URL.revokeObjectURL(head.url);
      destroyPreview();
      head = { ...next, url: URL.createObjectURL(next.file) };
      setMessage(
        L[
          'images.ui.review_the_transparent_head_continue_when_the_silhouette_looks_right'
        ],
      );
    } else if (isolated) {
      const image = await imageAt(isolated.url);
      controller.signal.throwIfAborted();
      const landmarks = await detectFaceLandmarks(image, {
        assetBaseUrl: segmentationAssets,
        signal: controller.signal,
        onProgress: (progress) => {
          if (generation === token)
            setMessage(
              progress === 'loading'
                ? L['images.ui.loading_local_face_landmarks']
                : L['images.ui.locating_lips_and_chin_on_this_device'],
            );
        },
      });
      if (generation !== token) return;
      const rig = assembleCanadianSplitRig({
        outline: isolated.outline,
        landmarks,
        width: isolated.width,
        height: isolated.height,
        assetId: 'source',
      });
      mountPreview(rig, isolated.file, token);
      setMessage(
        L[
          'images.ui.character_ready_open_the_mouth_to_inspect_the_horizontal_split_and_vertical_gap'
        ],
      );
    }
  } catch (error) {
    if (generation !== token) return;
    failed = stage;
    setMessage(
      stage === 'outline'
        ? L['images.ui.head_failed']
        : L['images.ui.mouth_failed'],
      { error: errorFeedback(error) },
    );
  } finally {
    if (generation === token) {
      stopTimer();
      busy = null;
      request = null;
    }
  }
}
function cancel() {
  const stage = busy;
  invalidate();
  failed = null;
  setMessage(
    stage === 'mouth-landmarks'
      ? L[
          'images.ui.mouth_segmentation_cancelled_your_transparent_head_is_preserved'
        ]
      : L['images.ui.head_isolation_cancelled_your_photo_is_still_selected'],
  );
}
function toggleMouth() {
  open = !open;
  mounted?.setMouthOpen(open ? 1 : 0);
  mounted?.setExpression({
    headTiltDegrees: open ? 4 : 0,
    jawTiltDegrees: open ? 7 : 0,
  });
}
async function saveCharacter() {
  if (!saveSetup || !activeAsset || !currentRig || persisting) return;
  const token = generation;
  const asset = activeAsset;
  const rig = currentRig;
  persisting = 'save';
  try {
    const result = await saveSetup({ pngDataUrl: await read(asset), rig });
    if (generation === token)
      setMessage(L['images.ui.saved_at'], { time: result.savedAt });
  } catch (cause) {
    if (generation === token)
      setMessage(L['images.ui.save_failed'], {
        error: errorFeedback(cause),
      });
  } finally {
    persisting = null;
  }
}
async function loadCharacter() {
  if (!loadSetup || persisting) return;
  let token = generation;
  persisting = 'load';
  try {
    const saved = await loadSetup();
    if (generation !== token) return;
    if (!saved) {
      setMessage(L['images.ui.no_saved_character_setup_is_available_yet']);
      return;
    }
    const asset = dataUrlFile(saved.pngDataUrl, 'saved-character-cutout.png');
    token = invalidate();
    mountPreview(saved.rig, asset, token);
    setMessage(L['images.ui.loaded_at'], { time: saved.savedAt });
  } catch (cause) {
    if (generation === token)
      setMessage(L['images.ui.load_failed'], {
        error: errorFeedback(cause),
      });
  } finally {
    persisting = null;
  }
}
async function playSpeech() {
  if (!speechPreview || !ready || speaking || !speechText.trim()) return;
  const controller = new AbortController();
  const token = generation;
  speechRequest = controller;
  speaking = true;
  speechStarted = false;
  open = false;
  setMessage(L['images.ui.preparing_speech']);
  const current = () =>
    speechRequest === controller &&
    !controller.signal.aborted &&
    generation === token;
  try {
    await speechPreview(speechText, {
      signal: controller.signal,
      onStart: () => {
        if (current()) {
          speechStarted = true;
          setMessage(L['images.ui.speaking']);
        }
      },
      onLevel: (level) => {
        if (current()) {
          const reduced = matchMedia(
            '(prefers-reduced-motion: reduce)',
          ).matches;
          const gain = reduced
            ? 0
            : Math.min(1, Math.sqrt(Math.max(0, level)) * 1.25);
          mounted?.setMouthOpen(gain);
          mounted?.setExpression({
            headTiltDegrees: Math.sin(Date.now() / 220) * 5 * gain,
            jawTiltDegrees: gain * 7,
          });
        }
      },
    });
    if (current()) setMessage(L['images.ui.speech_complete']);
  } catch (cause) {
    if (current()) {
      message = errorFeedback(cause, L['images.ui.speech_preview_failed']);
      messageVars = {};
    }
  } finally {
    if (speechRequest === controller) {
      speechRequest = null;
      speaking = false;
      speechStarted = false;
      open = false;
      mounted?.setMouthOpen(0);
      neutralExpression();
    }
  }
}
</script>

<section class="smrt-photo-cutout-setup__root" aria-busy={busy !== null} aria-labelledby="cutout-title" data-smrt-component="PhotoCutoutSetup">
  <h2 id="cutout-title">{t(M['images.photo_cutout_setup.title'])}</h2>
  <ol class="smrt-photo-cutout-setup__steps" data-smrt-part="nav" aria-label={t(M['images.photo_cutout_setup.steps_label'])}>
    <li class:smrt-photo-cutout-setup__current={!source && !ready} class:smrt-photo-cutout-setup__complete={source !== null || ready} aria-current={!source && !ready ? 'step' : undefined} data-smrt-part="item">{t(M['images.photo_cutout_setup.step_choose'])}</li>
    <li class:smrt-photo-cutout-setup__current={source !== null && !head && !ready} class:smrt-photo-cutout-setup__complete={head !== null || ready} aria-current={source !== null && !head && !ready ? 'step' : undefined} data-smrt-part="item">{t(M['images.photo_cutout_setup.step_isolate'])}</li>
    <li class:smrt-photo-cutout-setup__current={head !== null && !ready} class:smrt-photo-cutout-setup__complete={ready} aria-current={head !== null && !ready ? 'step' : undefined} data-smrt-part="item">{t(M['images.photo_cutout_setup.step_mouth'])}</li>
    <li class:smrt-photo-cutout-setup__current={ready} aria-current={ready ? 'step' : undefined} data-smrt-part="item">{t(M['images.photo_cutout_setup.step_save'])}</li>
  </ol>
  <p class:smrt-photo-cutout-setup__error={failed !== null} class:smrt-photo-cutout-setup__success={ready} role={failed ? 'alert' : undefined} aria-live={failed ? 'assertive' : 'polite'} data-smrt-part="status">{feedbackText(t, message, displayVars)}{#if busy} ({new Intl.NumberFormat(i18n.locale, { style: 'unit', unit: 'second' }).format(elapsed)}){/if}</p>
  <FilePicker accept="image/png,image/jpeg,image/webp" label={t(M['images.photo_cutout_setup.choose_photo'])} description={t(M['images.photo_cutout_setup.photo_formats'])} aria-label={t(M['images.photo_cutout_setup.choose_photo'])} onchangefiles={select} disabled={persisting !== null} />
  <div class="smrt-photo-cutout-setup__actions" data-smrt-part="actions">
    <div class="smrt-photo-cutout-setup__primary" data-smrt-part="group">
      {#if ready && saveSetup}<Button onclick={saveCharacter} disabled={persisting !== null}>{persisting === 'save' ? t(L["images.ui.saving"]) : t(L["images.ui.save_character"])}</Button>
      {:else if ready}<Button onclick={toggleMouth}>{open ? t(L["images.ui.close_mouth"]) : t(L["images.ui.open_mouth"])}</Button>
      {:else if !head}<Button onclick={() => run('outline')} disabled={!source || busy !== null}>{failed === 'outline' ? t(L["images.ui.retry_head_isolation"]) : t(L["images.ui.isolate_head"])}</Button>
      {:else if !ready}<Button onclick={() => run('mouth-landmarks')} disabled={busy !== null}>{failed === 'mouth-landmarks' ? t(L["images.ui.retry_mouth_segmentation"]) : t(L["images.ui.continue_segment_mouth"])}</Button>
      {/if}
      {#if busy}<span class="smrt-photo-cutout-setup__spinner" data-smrt-part="spinner" aria-label={busy === 'outline' ? t(L["images.ui.isolating_head"]) : t(L["images.ui.segmenting_mouth"])}></span><Button variant="secondary" onclick={cancel}>{t(L["images.ui.cancel"])}</Button>{/if}
    </div>
    {#if ready && saveSetup}<p class="smrt-photo-cutout-setup__save-hint" data-smrt-part="description">{t(M['images.photo_cutout_setup.save_hint'])}</p>{/if}
    <div class="smrt-photo-cutout-setup__secondary" data-smrt-part="nav" aria-label={t(M['images.photo_cutout_setup.options_label'])}>
      {#if head}<Button variant="secondary" onclick={() => run('outline')} disabled={busy !== null || persisting !== null}>{t(M['images.photo_cutout_setup.redo_head'])}</Button>{/if}
      {#if head && ready}<Button variant="secondary" onclick={() => run('mouth-landmarks')} disabled={busy !== null || persisting !== null}>{t(M['images.photo_cutout_setup.redo_mouth'])}</Button>{/if}
      {#if ready && saveSetup}<Button variant="secondary" onclick={toggleMouth}>{open ? t(L["images.ui.close_mouth"]) : t(L["images.ui.open_mouth"])}</Button>{/if}
      {#if loadSetup}<Button variant="secondary" onclick={loadCharacter} disabled={busy !== null || persisting !== null}>{persisting === 'load' ? t(L["images.ui.loading_41"]) : t(L["images.ui.load_saved_character"])}</Button>{/if}
    </div>
  </div>
  {#if ready && speechPreview}<div class="smrt-photo-cutout-setup__speech" data-smrt-part="panel"><label>{t(M['images.photo_cutout_setup.preview_speech'])} <Textarea value={speechText} oninput={(event) => (editedSpeech = event.currentTarget.value)} maxlength={500} disabled={speaking} /></label><Button onclick={playSpeech} disabled={speaking || !speechText.trim()}>{speaking ? speechStarted ? t(L["images.ui.speaking"]) : t(L["images.ui.preparing"]) : t(L["images.ui.play_speech"])}</Button>{#if speaking}<Button onclick={() => stopSpeech()}>{t(M['images.photo_cutout_setup.stop_speech'])}</Button>{/if}</div>{/if}
  <div class="smrt-photo-cutout-setup__previews" data-smrt-part="list">
    {#if head}<figure><figcaption>{t(M['images.photo_cutout_setup.transparent_head'])}</figcaption><img class="smrt-photo-cutout-setup__checkerboard" data-smrt-part="media" src={head.url} alt={t(M['images.photo_cutout_setup.isolated_head_alt'])} /></figure>
    {:else if source}<figure><figcaption>{t(M['images.photo_cutout_setup.step_choose'])}</figcaption><img src={source.url} alt={t(M['images.photo_cutout_setup.source_alt'])} /></figure>{/if}
    <div role="img" bind:this={target} class="smrt-photo-cutout-setup__preview-target" data-smrt-part="panel" class:smrt-photo-cutout-setup__preview={ready} class:smrt-photo-cutout-setup__checkerboard={ready} aria-label={ready ? t(M['images.photo_cutout_setup.preview_label']) : undefined} aria-hidden={!ready}></div>
  </div>
</section>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-photo-cutout-setup__root {
    max-width: 42rem;
    margin: var(--smrt-spacing-6, 1.5rem) auto;
    padding: var(--smrt-spacing-5, 1.25rem);
  }
  .smrt-photo-cutout-setup__steps {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: var(--smrt-spacing-2, .5rem);
    padding: 0;
    margin: var(--smrt-spacing-4, 1rem) 0;
    list-style: none;
  }
  .smrt-photo-cutout-setup__steps li {
    padding-bottom: var(--smrt-spacing-1, .25rem);
  }
  .smrt-photo-cutout-setup__actions {
    margin: var(--smrt-spacing-4, 1rem) 0;
  }
  .smrt-photo-cutout-setup__primary, .smrt-photo-cutout-setup__secondary, .smrt-photo-cutout-setup__speech {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--smrt-spacing-3, .75rem);
  }
  .smrt-photo-cutout-setup__secondary {
    margin-top: var(--smrt-spacing-3, .75rem);
  }
  .smrt-photo-cutout-setup__save-hint {
    margin: var(--smrt-spacing-2, .5rem) 0 0;
  }
  .smrt-photo-cutout-setup__speech {
    margin-top: var(--smrt-spacing-4, 1rem);
  }
  .smrt-photo-cutout-setup__previews {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--smrt-spacing-4, 1rem);
    align-items: start;
  }
  figure {
    margin: 0;
  }
  figure figcaption {
    margin-bottom: var(--smrt-spacing-2, .5rem);
  }
  .smrt-photo-cutout-setup__root img, .smrt-photo-cutout-setup__preview :global(svg) {
    display: block;
    width: 100%;
    height: auto;
    max-height: 18rem;
    object-fit: contain;
  }
  .smrt-photo-cutout-setup__preview, .smrt-photo-cutout-setup__preview-target {
    min-width: 0;
  }
  .smrt-photo-cutout-setup__preview-target:not(.smrt-photo-cutout-setup__preview) {
    display: none;
  }
  .smrt-photo-cutout-setup__spinner {
    width: 1rem;
    height: 1rem;
  }
  @media (max-width: 40rem) {
    .smrt-photo-cutout-setup__steps {
      grid-template-columns: repeat(2, 1fr);
    }
    .smrt-photo-cutout-setup__previews {
      grid-template-columns: 1fr;
    }
  }
}

@layer smrt.theme {
  .smrt-photo-cutout-setup__root {
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-xl);
  }
  .smrt-photo-cutout-setup__steps {
    color: var(--smrt-color-on-surface-variant);
    font-size: var(--smrt-typography-body-small-size, .875rem);
  }
  .smrt-photo-cutout-setup__steps li {
    border-bottom: 2px solid var(--smrt-color-outline-variant);
  }
  .smrt-photo-cutout-setup__steps .smrt-photo-cutout-setup__current {
    color: var(--smrt-color-primary);
    border-color: var(--smrt-color-primary);
    font-weight: var(--smrt-typography-weight-semibold, 600);
  }
  .smrt-photo-cutout-setup__steps .smrt-photo-cutout-setup__complete {
    color: var(--smrt-color-success);
  }
  .smrt-photo-cutout-setup__save-hint {
    color: var(--smrt-color-on-surface-variant);
    font-size: var(--smrt-typography-body-small-size, .875rem);
  }
  figure figcaption {
    font-size: var(--smrt-typography-body-small-size, .875rem);
  }
  .smrt-photo-cutout-setup__checkerboard {
    background-color: var(--smrt-color-surface);
    background-image: linear-gradient(45deg, var(--smrt-color-surface-container-highest) 25%, transparent 25%), linear-gradient(-45deg, var(--smrt-color-surface-container-highest) 25%, transparent 25%), linear-gradient(45deg, transparent 75%, var(--smrt-color-surface-container-highest) 75%), linear-gradient(-45deg, transparent 75%, var(--smrt-color-surface-container-highest) 75%);
    background-size: 16px 16px;
    background-position: 0 0, 0 8px, 8px -8px, -8px 0;
  }
  .smrt-photo-cutout-setup__error {
    color: var(--smrt-color-error);
    font-weight: var(--smrt-typography-weight-semibold, 600);
  }
  .smrt-photo-cutout-setup__success {
    color: var(--smrt-color-success);
  }
  .smrt-photo-cutout-setup__spinner {
    border: 2px solid currentColor;
    border-right-color: transparent;
    border-radius: var(--smrt-radius-full);
    animation: spin .7s linear infinite;
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .smrt-photo-cutout-setup__spinner {
      animation: none;
      border-right-color: currentColor;
    }
  }
}

</style>
