<script lang="ts">
import { Input, Textarea } from '@happyvertical/smrt-ui/forms';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button } from '@happyvertical/smrt-ui/ui';
import { onDestroy } from 'svelte';
import { M } from '../i18n.js';
import type {
  ImageEditorClient,
  ImageLike,
  ImagesGalleryClient,
} from '../image-clients';
import { L } from '../strings.js';
import AssetsGallery from './AssetsGallery.svelte';

const i18n = useI18n();
const { t } = i18n;

let {
  apiBaseUrl = '/api/v1',
  editorClient = undefined,
  galleryClient = undefined,
  onSelect,
  onCancel = undefined,
  allowedTabs = ['gallery', 'upload', 'camera', 'external'],
  enableDragToEditor = false,
}: {
  apiBaseUrl?: string;
  editorClient?: ImageEditorClient;
  galleryClient?: ImagesGalleryClient;
  /** @required Callback when an image is selected */
  onSelect: (image: ImageLike | File | string) => void;
  onCancel?: () => void;
  allowedTabs?: ('gallery' | 'upload' | 'camera' | 'external')[];
  enableDragToEditor?: boolean;
} = $props();

let activeTab = $state<string>();

// Ensure active tab defaults to the first allowed tab dynamically to fix the state-reference-locally lint
$effect(() => {
  if (!activeTab && allowedTabs.length > 0) {
    activeTab = allowedTabs[0];
  }
});

$effect(() => {
  if (!onSelect) {
    throw new Error('ImageUploader: `onSelect` prop is required.');
  }
});

// Upload state
let uploadInput: HTMLInputElement | undefined = $state();
let isDragging = $state(false);
let uploadError: string | null = $state(null);

// Camera state
let videoElement: HTMLVideoElement | undefined = $state();
let canvasElement: HTMLCanvasElement | undefined = $state();
let stream: MediaStream | null = $state(null);
let cameraError: string | null = $state(null);
let isCameraActive = $state(false);
// Set once the component tears down. `getUserMedia()` may still be resolving
// (permission prompt) after unmount; this lets startCamera() detect that and
// stop the just-granted tracks instead of leaking the camera (light stays on).
// Not reactive — it only gates an async cleanup decision.
let isDestroyed = false;

// External state
let externalUrl = $state('');

// Tab switching cleanup
$effect(() => {
  if (activeTab !== 'camera' && stream) {
    stopCamera();
  } else if (activeTab === 'camera' && !stream) {
    startCamera();
  }
});

// --- Upload Handlers ---

function handleDragOver(e: DragEvent) {
  e.preventDefault();
  isDragging = true;
}

function handleDragLeave() {
  isDragging = false;
}

function handleDrop(e: DragEvent) {
  e.preventDefault();
  isDragging = false;
  uploadError = null;

  if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
    const file = e.dataTransfer.files[0];
    if (!file.type.startsWith('image/')) {
      uploadError = L['images.ui.please_drop_an_image_file'];
      return;
    }
    onSelect(file);
  }
}

function handleFileSelect(e: Event) {
  uploadError = null;
  const target = e.target as HTMLInputElement;
  if (target.files && target.files.length > 0) {
    const file = target.files[0];
    if (!file.type.startsWith('image/')) {
      uploadError = L['images.ui.please_select_an_image_file'];
      return;
    }
    onSelect(file);
  }
}

// --- Camera Handlers ---

async function startCamera() {
  cameraError = null;
  isCameraActive = false;
  try {
    const acquired = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'environment' },
      audio: false,
    });

    // The permission prompt may have resolved after the user switched tabs or
    // the component unmounted. If the camera is no longer the intended target,
    // immediately stop the just-granted tracks so the camera light turns off,
    // and don't attach the (now orphaned) stream.
    if (isDestroyed || activeTab !== 'camera') {
      for (const track of acquired.getTracks()) {
        track.stop();
      }
      return;
    }

    stream = acquired;
    if (videoElement) {
      videoElement.srcObject = stream;
      // play() can reject if autoplay is blocked; swallow it so it doesn't
      // surface as an unhandled rejection (the user can still capture frames).
      videoElement.play().catch(() => {});
      isCameraActive = true;
    }
  } catch (err) {
    cameraError = L['images.ui.camera_unavailable'];
  }
}

function stopCamera() {
  if (stream) {
    for (const track of stream.getTracks()) {
      track.stop();
    }
    stream = null;
    isCameraActive = false;
  }
}

function takePicture() {
  if (!videoElement || !canvasElement || !isCameraActive) return;

  const context = canvasElement.getContext('2d');
  if (!context) return;

  // Set canvas dimensions to match video
  canvasElement.width = videoElement.videoWidth;
  canvasElement.height = videoElement.videoHeight;

  // Draw current frame to canvas
  context.drawImage(
    videoElement,
    0,
    0,
    canvasElement.width,
    canvasElement.height,
  );

  // Convert to blob and return
  canvasElement.toBlob(
    (blob) => {
      if (blob) {
        const file = new File([blob], `camera-${Date.now()}.jpg`, {
          type: 'image/jpeg',
        });
        onSelect(file);
        stopCamera();
      }
    },
    'image/jpeg',
    0.9,
  );
}

// --- External Handlers ---

function handleExternalSubmit() {
  if (!externalUrl) return;
  onSelect(externalUrl);
}

// --- Gallery Confirmation + Variation ---

let selectedImage: ImageLike | null = $state(null);
let showVariation = $state(false);
let variationPrompt = $state('');
let isGenerating = $state(false);
let variationError: string | null = $state(null);

function handleGalleryPick(image: ImageLike) {
  selectedImage = image;
  showVariation = false;
  variationPrompt = '';
  variationError = null;
}

function handleConfirmOriginal() {
  if (!selectedImage) return;
  onSelect(selectedImage);
  selectedImage = null;
}

function handleBackToChooser() {
  selectedImage = null;
  showVariation = false;
  variationPrompt = '';
  variationError = null;
}

async function handleGenerateVariation() {
  if (!selectedImage || !variationPrompt.trim()) return;
  isGenerating = true;
  variationError = null;

  try {
    const data = editorClient
      ? await editorClient.edit(selectedImage.id, {
          prompt: variationPrompt,
        })
      : await (async () => {
          const res = await fetch(
            `${apiBaseUrl}/images/${selectedImage.id}/edit`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ prompt: variationPrompt }),
            },
          );

          if (!res.ok) {
            let errText = await res.text();
            if (errText.trim().startsWith('<'))
              errText = L['images.ui.server_error'];
            throw new Error(errText);
          }

          return (await res.json()) as { image: ImageLike };
        })();
    onSelect(data.image);
    selectedImage = null;
  } catch (e) {
    variationError =
      e instanceof Error
        ? e.message
        : L['images.ui.failed_to_generate_variation'];
  } finally {
    isGenerating = false;
  }
}

onDestroy(() => {
  isDestroyed = true;
  stopCamera();
});
</script>

<div class="smrt-image-uploader__root" data-smrt-component="ImageUploader">
  {#if selectedImage}
    <!-- Gallery Confirmation Step -->
    <div class="smrt-image-uploader__header" data-smrt-part="header">
      <Button variant="ghost" size="sm" class="smrt-image-uploader__back" onclick={handleBackToChooser}>
        <svg viewBox="0 0 24 24" width="20" height="20" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round">
          <polyline points="15 18 9 12 15 6"></polyline>
        </svg>
        {t(L["images.ui.back"])}
      </Button>
      {#if onCancel}
        <Button variant="ghost" size="sm" class="smrt-image-uploader__close" onclick={onCancel}>×</Button>
      {/if}
    </div>

    <div class="smrt-image-uploader__confirm" data-smrt-part="panel">
      <div class="smrt-image-uploader__preview" data-smrt-part="panel">
        <img class="smrt-image-uploader__preview-image" data-smrt-part="media" src={selectedImage.sourceUri || selectedImage.url} alt={selectedImage.name} />
      </div>
      
      <div class="smrt-image-uploader__details" data-smrt-part="body">
        <span class="smrt-image-uploader__name" data-smrt-part="title">{selectedImage.name}</span>
        <span class="smrt-image-uploader__meta" data-smrt-part="meta">{selectedImage.width} × {selectedImage.height}</span>
      </div>

      <div class="smrt-image-uploader__confirm-actions" data-smrt-part="actions">
        <Button variant="primary" class="smrt-image-uploader__primary-button" onclick={handleConfirmOriginal}>
          {t(M['images.image_uploader.select_image'])}
        </Button>
        <Button
          variant="ghost"
          class={showVariation
            ? 'smrt-image-uploader__variation-button smrt-image-uploader__variation-active'
            : 'smrt-image-uploader__variation-button'}
          onclick={() => (showVariation = !showVariation)}
        >
          <svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round">
            <path d="M12 20h9"></path>
            <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path>
          </svg>
          {t(M['images.image_uploader.create_variation'])}
        </Button>
      </div>

      {#if showVariation}
        <div class="smrt-image-uploader__variation" data-smrt-part="field">
          <p class="smrt-image-uploader__variation-hint" data-smrt-part="description">{t(M['images.image_uploader.variation_hint'])}</p>
          <Textarea
            bind:value={variationPrompt}
            placeholder={t(M['images.image_uploader.variation_prompt_placeholder'])}
            rows={3}
            disabled={isGenerating}
          />
          {#if variationError}
            <div class="smrt-image-uploader__variation-error" data-smrt-part="error">{t(variationError)}</div>
          {/if}
          <Button
            variant="primary"
            class="smrt-image-uploader__generate-button"
            disabled={isGenerating || !variationPrompt.trim()}
            onclick={handleGenerateVariation}
          >
            {#if isGenerating}
              <span class="smrt-image-uploader__spinner" data-smrt-part="spinner"></span>
              {t(M['images.image_uploader.generating'])}
            {:else}
              {t(M['images.image_uploader.generate_variation'])}
            {/if}
          </Button>
        </div>
      {/if}
    </div>

  {:else}
    <!-- Normal Chooser -->
    <div class="smrt-image-uploader__header" data-smrt-part="header">
      <h3>{t(M['images.image_uploader.choose_image'])}</h3>
      {#if onCancel}
        <Button variant="ghost" size="sm" class="smrt-image-uploader__close" onclick={onCancel}>×</Button>
      {/if}
    </div>
    
    <div class="smrt-image-uploader__tabs" data-smrt-part="nav">
      {#if allowedTabs.includes('gallery')}
        <Button
          variant="ghost"
          class={activeTab === 'gallery' ? 'smrt-image-uploader__tab smrt-image-uploader__tab-active' : 'smrt-image-uploader__tab'}
          onclick={() => (activeTab = 'gallery')}
        >{t(L["images.ui.pictures"])}</Button>
      {/if}
      {#if allowedTabs.includes('upload')}
        <Button
          variant="ghost"
          class={activeTab === 'upload' ? 'smrt-image-uploader__tab smrt-image-uploader__tab-active' : 'smrt-image-uploader__tab'}
          onclick={() => (activeTab = 'upload')}
        >{t(L["images.ui.upload"])}</Button>
      {/if}
      {#if allowedTabs.includes('camera')}
        <Button
          variant="ghost"
          class={activeTab === 'camera' ? 'smrt-image-uploader__tab smrt-image-uploader__tab-active' : 'smrt-image-uploader__tab'}
          onclick={() => (activeTab = 'camera')}
        >{t(L["images.ui.camera"])}</Button>
      {/if}
      {#if allowedTabs.includes('external')}
        <Button
          variant="ghost"
          class={activeTab === 'external' ? 'smrt-image-uploader__tab smrt-image-uploader__tab-active' : 'smrt-image-uploader__tab'}
          onclick={() => (activeTab = 'external')}
        >{t(M['images.image_uploader.external_url'])}</Button>
      {/if}
    </div>
    
    <div class="smrt-image-uploader__tab-content" data-smrt-part="body">
      
      {#if activeTab === 'gallery'}
        <div class="smrt-image-uploader__gallery" data-smrt-part="body">
          <AssetsGallery
            {apiBaseUrl}
            client={galleryClient}
            {enableDragToEditor}
            onSelect={handleGalleryPick}
          />
        </div>
        
      {:else if activeTab === 'upload'}
        <div 
          class="smrt-image-uploader__dropzone" 
          class:smrt-image-uploader__dragging={isDragging}
          ondragover={handleDragOver}
          ondragleave={handleDragLeave}
          ondrop={handleDrop}
          onclick={() => uploadInput?.click()}
          onkeydown={(e) => e.key === 'Enter' && uploadInput?.click()}
          tabindex="0"
          role="button"
          data-smrt-part="panel"
        >
          <div class="smrt-image-uploader__upload-icon" data-smrt-part="icon">
            <svg viewBox="0 0 24 24" width="48" height="48" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
              <polyline points="17 8 12 3 7 8"></polyline>
              <line x1="12" y1="3" x2="12" y2="15"></line>
            </svg>
          </div>
          <p>{t(M['images.image_uploader.drag_and_drop'])}</p>
          <span class="smrt-image-uploader__divider" data-smrt-part="marker">{t(L["images.ui.or"])}</span>
          <Button variant="primary" class="smrt-image-uploader__browse-button">{t(M['images.image_uploader.browse_files'])}</Button>
          <!-- raw-primitive-allow: hidden file input driven imperatively via a DOM ref (bind:this gives uploadInput so the parent can call .click() and onchange reads target.files); the Input primitive exposes a component instance, not the underlying HTMLInputElement -->
          <input
            type="file"
            accept="image/*"
            bind:this={uploadInput}
            onchange={handleFileSelect}
            style="display: none;"
          />
          {#if uploadError}
            <p class="smrt-image-uploader__error" data-smrt-part="error">{t(uploadError)}</p>
          {/if}
        </div>
        
      {:else if activeTab === 'camera'}
        <div class="smrt-image-uploader__camera" data-smrt-part="panel">
          {#if cameraError}
            <div class="smrt-image-uploader__camera-error" data-smrt-part="status">
              <p>{t(cameraError)}</p>
              <Button variant="secondary" class="smrt-image-uploader__retry-button" onclick={startCamera}>{t(M['images.image_uploader.try_again'])}</Button>
            </div>
          {:else}
            <div class="smrt-image-uploader__video" data-smrt-part="panel">
              <!-- svelte-ignore a11y_media_has_caption -->
              <video bind:this={videoElement} autoplay playsinline></video>
              {#if !isCameraActive}
                <div class="smrt-image-uploader__loading" data-smrt-part="backdrop">{t(M['images.image_uploader.starting_camera'])}</div>
              {/if}
            </div>
            <Button variant="primary" class="smrt-image-uploader__capture-button" disabled={!isCameraActive} onclick={takePicture}>
              {t(M['images.image_uploader.take_picture'])}
            </Button>
            <canvas bind:this={canvasElement} style="display: none;"></canvas>
          {/if}
        </div>
        
      {:else if activeTab === 'external'}
        <div class="smrt-image-uploader__external" data-smrt-part="panel">
          <p class="smrt-image-uploader__hint" data-smrt-part="description">{t(M['images.image_uploader.external_hint'])}</p>
          <div class="smrt-image-uploader__input-group" data-smrt-part="group">
            <Input
              type="url"
              class="smrt-image-uploader__url-input"
              bind:value={externalUrl}
              placeholder={t(M['images.image_uploader.external_url_placeholder'])}
              onkeydown={(e) => e.key === 'Enter' && handleExternalSubmit()}
            />
            <Button
              variant="primary"
              class="smrt-image-uploader__submit-button"
              disabled={!externalUrl.trim()}
              onclick={handleExternalSubmit}
            >
              {t(L["images.ui.add"])}
            </Button>
          </div>
        </div>
      {/if}
      
    </div>
  {/if}
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-image-uploader__root {
    display: flex;
    flex-direction: column;
    overflow: hidden;
    height: 100%;
    min-height: 500px;
  }
  .smrt-image-uploader__header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 1rem 1.5rem;
  }
  .smrt-image-uploader__header h3 {
    margin: 0;
  }
  .smrt-image-uploader__tabs {
    display: flex;
  }
  /* The tab strip is migrated to ghost Buttons; the active state is the bottom
  underline rather than a filled variant. :global() pierces into each
  Button's rendered <button> (see #1589 scoping rule). */
  .smrt-image-uploader__tabs :global(.smrt-image-uploader__tab) {
    flex: 1;
    padding: 1rem;
  }
  .smrt-image-uploader__tab-content {
    flex: 1;
    display: flex;
    flex-direction: column;
    position: relative;
    overflow: hidden;
  }
  /* Gallery Tab */
  .smrt-image-uploader__gallery {
    flex: 1;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  /* Upload Tab */
  .smrt-image-uploader__dropzone {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: 3rem;
    margin: 1.5rem;
    cursor: pointer;
  }
  .smrt-image-uploader__upload-icon {
    margin-bottom: 1rem;
  }
  .smrt-image-uploader__dropzone p {
    margin: 0 0 0.5rem 0;
  }
  .smrt-image-uploader__divider {
    margin-bottom: 1rem;
  }
  /* Decorative label inside the click-catching upload area; the parent handles
  clicks, so this migrated Button stays inert. :global() pierces into the
  Button child's rendered <button> (see #1589 scoping rule). */
  .smrt-image-uploader__dropzone :global(.smrt-image-uploader__browse-button) {
    padding: 0.5rem 1.5rem;
    pointer-events: none;
    /* Let parent handle clicks */
  }
  .smrt-image-uploader__error {
    margin-top: 1rem;
  }
  /* Camera Tab */
  .smrt-image-uploader__camera {
    flex: 1;
    display: flex;
    flex-direction: column;
    padding: 1.5rem;
    gap: 1.5rem;
    align-items: center;
    justify-content: center;
  }
  .smrt-image-uploader__video {
    position: relative;
    width: 100%;
    max-width: 600px;
    aspect-ratio: 4/3;
    overflow: hidden;
  }
  video {
    width: 100%;
    height: 100%;
    object-fit: contain;
  }
  .smrt-image-uploader__loading {
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    bottom: 0;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  /* Large primary capture action; keeps its oversized pill sizing over the
  primary variant. :global() pierces into the Button child (see #1589). */
  .smrt-image-uploader__camera :global(.smrt-image-uploader__capture-button) {
    padding: 1rem 3rem;
  }
  .smrt-image-uploader__camera-error {
    padding: 2rem;
  }
  .smrt-image-uploader__camera-error p {
    margin-bottom: 1rem;
  }
  /* Migrated "try again" Button keeps its surface-tinted look over the
  secondary variant. :global() pierces into the Button child (see #1589). */
  .smrt-image-uploader__camera-error :global(.smrt-image-uploader__retry-button) {
    padding: 0.5rem 1rem;
  }
  /* External Tab */
  .smrt-image-uploader__external {
    flex: 1;
    display: flex;
    flex-direction: column;
    padding: 3rem 2rem;
    align-items: center;
  }
  .smrt-image-uploader__hint {
    margin-bottom: 2rem;
  }
  .smrt-image-uploader__input-group {
    display: flex;
    width: 100%;
    max-width: 500px;
    gap: 0.5rem;
  }
  /* Layout-only override: let the migrated URL Input flex-grow to fill the row
  beside the Add button. The Input primitive owns the visual styling; this
  :global() rule only pierces its rendered <input> (see #1589 scoping rule). */
  .smrt-image-uploader__input-group :global(.smrt-image-uploader__url-input) {
    flex: 1;
  }
  /* Migrated Add Button sits in the URL input group; keeps square-ish radius
  and zero vertical padding. :global() pierces into the Button child
  (see #1589 scoping rule). */
  .smrt-image-uploader__input-group :global(.smrt-image-uploader__submit-button) {
    padding: 0 1.5rem;
  }
  /* --- Back Button --- */
  /* Migrated ghost Button keeps the icon+label inline layout and tinted hover.
  :global() pierces into the Button child (see #1589 scoping rule). */
  .smrt-image-uploader__header :global(.smrt-image-uploader__back) {
    display: flex;
    align-items: center;
    gap: 0.35rem;
    padding: 0.25rem 0.5rem;
  }
  .smrt-image-uploader__confirm {
    flex: 1;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .smrt-image-uploader__preview {
    flex: 1;
    min-height: 0;
    padding: 1.5rem 1.5rem 0;
    display: flex;
    justify-content: center;
    align-items: center;
  }
  .smrt-image-uploader__preview-image {
    width: 100%;
    height: 100%;
    min-height: 200px;
    max-width: 100%;
    max-height: 400px;
    object-fit: contain;
  }
  .smrt-image-uploader__details {
    padding: 1rem 1.5rem 0.5rem;
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
  }
  .smrt-image-uploader__confirm-actions {
    padding: 1rem 1.5rem 1.5rem;
    display: flex;
    gap: 0.75rem;
    flex-wrap: wrap;
    margin-top: 0.5rem;
  }
  /* Migrated confirm-action Buttons keep their pill / chip looks. :global()
  pierces into each Button's rendered <button> (see #1589 scoping rule). */
  .smrt-image-uploader__confirm-actions :global(.smrt-image-uploader__primary-button) {
    padding: 0.65rem 1.5rem;
  }
  .smrt-image-uploader__confirm-actions :global(.smrt-image-uploader__variation-button) {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    padding: 0.65rem 1.25rem;
  }
  /* --- Variation Form --- */
  .smrt-image-uploader__variation {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    padding: 1.25rem;
    margin: 0 1.5rem 1.5rem;
  }
  .smrt-image-uploader__variation-hint {
    margin: 0;
  }
  .smrt-image-uploader__variation-error {
    padding: 0.5rem 0.75rem;
  }
  /* Migrated generate Button keeps its left-aligned pill look and inline
  spinner. :global() pierces into the Button child (see #1589 scoping rule). */
  .smrt-image-uploader__variation :global(.smrt-image-uploader__generate-button) {
    align-self: flex-start;
    padding: 0.65rem 1.5rem;
  }
  .smrt-image-uploader__spinner {
    display: inline-block;
    width: 14px;
    height: 14px;
  }
}

@layer smrt.theme {
  .smrt-image-uploader__root {
    background: var(--smrt-color-surface-container);
    color: var(--smrt-color-on-surface);
    border-radius: var(--smrt-radius-lg);
    border: var(--smrt-hairline);
  }
  .smrt-image-uploader__header {
    border-bottom: var(--smrt-hairline);
  }
  .smrt-image-uploader__header h3 {
    font-size: var(--smrt-typography-title-medium-size, 1.15rem);
  }
  /* Migrated close Button keeps its muted ghost look; only the × glyph sizing
  is custom. :global() pierces into the Button child's rendered <button>
  (see #1589 scoping rule). */
  .smrt-image-uploader__header :global(.smrt-image-uploader__close) {
    color: var(--smrt-color-outline);
    font-size: var(--smrt-typography-headline-small-size, 1.5rem);
    line-height: 1;
  }
  .smrt-image-uploader__header :global(.smrt-image-uploader__close:hover) {
    color: var(--smrt-color-on-surface);
  }
  .smrt-image-uploader__tabs {
    background: var(--smrt-color-surface-container-high);
    border-bottom: var(--smrt-hairline);
  }
  /* The tab strip is migrated to ghost Buttons; the active state is the bottom
  underline rather than a filled variant. :global() pierces into each
  Button's rendered <button> (see #1589 scoping rule). */
  .smrt-image-uploader__tabs :global(.smrt-image-uploader__tab) {
    border: none;
    border-bottom: 2px solid var(--smrt-color-outline-variant);
    color: var(--smrt-color-outline);
    font-weight: var(--smrt-typography-weight-medium, 500);
    border-radius: 0;
    transition: all 0.2s;
    text-transform: uppercase;
    font-size: var(--smrt-typography-label-large-size, 0.85rem);
    letter-spacing: var(--smrt-typography-label-large-tracking);
  }
  .smrt-image-uploader__tabs :global(.smrt-image-uploader__tab:hover) {
    color: var(--smrt-color-on-surface-variant);
    background: color-mix(in srgb, var(--smrt-color-on-surface) 2%, transparent);
  }
  .smrt-image-uploader__tabs :global(.smrt-image-uploader__tab-active) {
    color: var(--smrt-color-primary);
    border-bottom: 2px solid var(--smrt-color-primary);
    background: transparent;
  }
  /* Gallery Tab */
  .smrt-image-uploader__gallery {
    /* Gallery internal scroll handles the rest */
  }
  /* Upload Tab */
  .smrt-image-uploader__dropzone {
    border: 2px dashed var(--smrt-color-outline-variant);
    border-radius: var(--smrt-radius-lg);
    background: var(--smrt-color-surface-container-high);
    transition: all 0.2s;
  }
  .smrt-image-uploader__dropzone:hover, .smrt-image-uploader__dropzone:focus {
    border-color: var(--smrt-hairline-strong-color);
    background: var(--smrt-color-surface-container-highest);
    outline: none;
  }
  .smrt-image-uploader__dropzone.smrt-image-uploader__dragging {
    border-color: var(--smrt-color-primary);
    background: color-mix(in srgb, var(--smrt-color-primary) 5%, transparent);
    /* Drag-over emphasis: decorative scale, no layout effect. */
    transform: scale(1.02);
  }
  .smrt-image-uploader__upload-icon {
    color: var(--smrt-color-primary);
  }
  .smrt-image-uploader__dropzone p {
    font-size: var(--smrt-typography-body-large-size, 1.1rem);
  }
  .smrt-image-uploader__divider {
    font-size: var(--smrt-typography-label-large-size, 0.85rem);
    color: var(--smrt-color-outline);
  }
  /* Decorative label inside the click-catching upload area; the parent handles
  clicks, so this migrated Button stays inert. :global() pierces into the
  Button child's rendered <button> (see #1589 scoping rule). */
  .smrt-image-uploader__dropzone :global(.smrt-image-uploader__browse-button) {
    border-radius: var(--smrt-radius-full);
    font-weight: var(--smrt-typography-weight-medium, 500);
  }
  .smrt-image-uploader__error {
    color: var(--smrt-color-error);
    font-size: var(--smrt-typography-body-medium-size, 0.9rem);
  }
  /* Camera Tab */
  .smrt-image-uploader__camera {
    background: var(--smrt-color-surface-dim);
  }
  .smrt-image-uploader__video {
    background: var(--smrt-color-surface-container-lowest);
    border-radius: var(--smrt-radius-md);
  }
  .smrt-image-uploader__loading {
    background: var(--smrt-color-scrim, rgba(0, 0, 0, 0.7));
    color: white;
  }
  /* Large primary capture action; keeps its oversized pill sizing over the
  primary variant. :global() pierces into the Button child (see #1589). */
  .smrt-image-uploader__camera :global(.smrt-image-uploader__capture-button) {
    border-radius: var(--smrt-radius-full);
    font-size: var(--smrt-typography-body-large-size, 1.1rem);
    font-weight: var(--smrt-typography-weight-semibold, 600);
  }
  .smrt-image-uploader__camera :global(.smrt-image-uploader__capture-button:disabled) {
    background: var(--smrt-color-outline-variant);
    color: var(--smrt-color-outline);
  }
  .smrt-image-uploader__camera-error {
    text-align: center;
    background: var(--smrt-color-surface-container);
    border-radius: var(--smrt-radius-md);
  }
  .smrt-image-uploader__camera-error p {
    color: var(--smrt-color-error);
  }
  /* Migrated "try again" Button keeps its surface-tinted look over the
  secondary variant. :global() pierces into the Button child (see #1589). */
  .smrt-image-uploader__camera-error :global(.smrt-image-uploader__retry-button) {
    background: var(--smrt-color-surface-container-high);
    color: white;
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-sm);
  }
  .smrt-image-uploader__hint {
    color: var(--smrt-color-outline);
    text-align: center;
  }
  /* Migrated Add Button sits in the URL input group; keeps square-ish radius
  and zero vertical padding. :global() pierces into the Button child
  (see #1589 scoping rule). */
  .smrt-image-uploader__input-group :global(.smrt-image-uploader__submit-button) {
    border-radius: var(--smrt-radius-md);
    font-weight: var(--smrt-typography-weight-medium, 500);
  }
  .smrt-image-uploader__input-group :global(.smrt-image-uploader__submit-button:disabled) {
    background: var(--smrt-color-surface-container-highest);
    color: var(--smrt-color-outline);
  }
  /* --- Back Button --- */
  /* Migrated ghost Button keeps the icon+label inline layout and tinted hover.
  :global() pierces into the Button child (see #1589 scoping rule). */
  .smrt-image-uploader__header :global(.smrt-image-uploader__back) {
    color: var(--smrt-color-primary);
    font-weight: var(--smrt-typography-weight-medium, 500);
    border-radius: var(--smrt-radius-sm);
    transition: background 0.15s;
  }
  .smrt-image-uploader__header :global(.smrt-image-uploader__back:hover) {
    background: color-mix(in srgb, var(--smrt-color-primary) 8%, transparent);
  }
  .smrt-image-uploader__confirm {
    /* Prevent body scroll, let preview wrapper handle it */
  }
  .smrt-image-uploader__preview-image {
    border-radius: var(--smrt-radius-md);
    border: var(--smrt-hairline);
    background-color: var(--smrt-color-surface-container-high);
  }
  .smrt-image-uploader__name {
    font-weight: var(--smrt-typography-weight-medium, 500);
    font-size: var(--smrt-typography-title-medium-size, 1.05rem);
  }
  .smrt-image-uploader__meta {
    font-size: var(--smrt-typography-label-large-size, 0.85rem);
    color: var(--smrt-color-outline);
  }
  .smrt-image-uploader__confirm-actions {
    border-top: var(--smrt-hairline);
  }
  /* Migrated confirm-action Buttons keep their pill / chip looks. :global()
  pierces into each Button's rendered <button> (see #1589 scoping rule). */
  .smrt-image-uploader__confirm-actions :global(.smrt-image-uploader__primary-button) {
    border-radius: var(--smrt-radius-full);
    font-weight: var(--smrt-typography-weight-medium, 500);
    transition: filter 0.15s;
  }
  .smrt-image-uploader__confirm-actions :global(.smrt-image-uploader__primary-button:hover) {
    filter: brightness(1.1);
  }
  .smrt-image-uploader__confirm-actions :global(.smrt-image-uploader__variation-button) {
    background: var(--smrt-color-surface-container-highest);
    color: var(--smrt-color-on-surface-variant);
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-full);
    font-weight: var(--smrt-typography-weight-medium, 500);
    transition: all 0.2s;
  }
  .smrt-image-uploader__confirm-actions :global(.smrt-image-uploader__variation-button:hover) {
    background: var(--smrt-color-surface-container-high);
  }
  .smrt-image-uploader__confirm-actions :global(.smrt-image-uploader__variation-active) {
    color: var(--smrt-color-primary);
    border-color: var(--smrt-color-primary);
    background: color-mix(in srgb, var(--smrt-color-primary) 8%, transparent);
  }
  /* --- Variation Form --- */
  .smrt-image-uploader__variation {
    background: var(--smrt-color-surface-container-high);
    border-radius: var(--smrt-radius-md);
    border: var(--smrt-hairline);
  }
  .smrt-image-uploader__variation-hint {
    font-size: var(--smrt-typography-body-medium-size, 0.85rem);
    color: var(--smrt-color-outline);
  }
  .smrt-image-uploader__variation-error {
    color: var(--smrt-color-error);
    background: color-mix(in srgb, var(--smrt-color-error) 10%, transparent);
    border-radius: var(--smrt-radius-sm);
    font-size: var(--smrt-typography-body-medium-size, 0.85rem);
  }
  /* Migrated generate Button keeps its left-aligned pill look and inline
  spinner. :global() pierces into the Button child (see #1589 scoping rule). */
  .smrt-image-uploader__variation :global(.smrt-image-uploader__generate-button) {
    border-radius: var(--smrt-radius-full);
    font-weight: var(--smrt-typography-weight-medium, 500);
    transition: filter 0.15s, opacity 0.15s;
  }
  .smrt-image-uploader__variation :global(.smrt-image-uploader__generate-button:hover:not(:disabled)) {
    filter: brightness(1.1);
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
  .smrt-image-uploader__spinner {
    border: 2px solid color-mix(in srgb, var(--smrt-color-on-primary) 30%, transparent);
    border-top-color: white;
    border-radius: var(--smrt-radius-full);
    animation: spin 0.6s linear infinite;
  }
}

</style>
