<script lang="ts">
/**
 * FileUpload - Attachment upload UI
 * Button with drag-and-drop zone. Shows file preview before upload.
 * Supports file type filtering and max size constraints.
 */
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button } from '@happyvertical/smrt-ui/ui';
import { M } from '../../i18n.js';
import { formatAttachmentSize, pluralKey } from '../../localization.js';
import { L } from '../../strings.js';

const i18n = useI18n();
const { t } = i18n;

export interface Props {
  /** Callback when files are selected */
  onupload: (files: FileList) => void;
  /** Accepted file types (e.g., "image/*,.pdf") */
  accept?: string;
  /** Maximum file size in bytes */
  maxSize?: number;
  /** Whether the upload is disabled */
  disabled?: boolean;
}

const {
  onupload,
  accept,
  maxSize = 25 * 1024 * 1024,
  disabled = false,
}: Props = $props();

let isDragOver = $state(false);
let pendingFiles = $state<File[]>([]);
let sizeError = $state<string[]>([]);

function validateAndStage(fileList: FileList | null) {
  if (!fileList || fileList.length === 0) return;
  sizeError = [];

  const valid: File[] = [];
  const oversized: string[] = [];

  for (const file of Array.from(fileList)) {
    if (file.size > maxSize) {
      oversized.push(file.name);
    } else {
      valid.push(file);
    }
  }

  if (oversized.length > 0) {
    sizeError = oversized;
  }

  pendingFiles = [...pendingFiles, ...valid];
}

function handleDrop(event: DragEvent) {
  event.preventDefault();
  isDragOver = false;
  if (disabled) return;
  validateAndStage(event.dataTransfer?.files ?? null);
}

function handleDragOver(event: DragEvent) {
  event.preventDefault();
  if (!disabled) isDragOver = true;
}

function handleDragLeave() {
  isDragOver = false;
}

function handleInputChange(event: Event) {
  const input = event.target as HTMLInputElement;
  validateAndStage(input.files);
  input.value = '';
}

function removePending(index: number) {
  pendingFiles = pendingFiles.filter((_, i) => i !== index);
  if (pendingFiles.length === 0) sizeError = [];
}

function confirmUpload() {
  if (pendingFiles.length === 0) return;
  const dt = new DataTransfer();
  for (const file of pendingFiles) {
    dt.items.add(file);
  }
  onupload(dt.files);
  pendingFiles = [];
  sizeError = [];
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024)
    return `${new Intl.NumberFormat(i18n.locale, { maximumFractionDigits: 1 }).format(bytes / 1024)} KB`;
  return `${new Intl.NumberFormat(i18n.locale, { maximumFractionDigits: 1 }).format(bytes / (1024 * 1024))} MB`;
}

function getFileTypeKey(type: string): string {
  if (type.startsWith('image/')) return L['chat.file_upload.type_image'];
  if (type.startsWith('video/')) return L['chat.file_upload.type_video'];
  if (type.startsWith('audio/')) return L['chat.file_upload.type_audio'];
  if (type === 'application/pdf') return L['chat.file_upload.type_pdf'];
  return L['chat.file_upload.type_other'];
}
</script>

<div class="smrt-file-upload__root" data-smrt-component="FileUpload"
  class:smrt-file-upload__disabled={disabled}
>
  {#if pendingFiles.length > 0}
    <div class="smrt-file-upload__preview" data-smrt-part="panel" aria-label={t(M['chat.file_upload.preview'])}>
      {#each pendingFiles as file, i (file.name + i)}
        <div class="smrt-file-upload__file" data-smrt-part="row">
          <span class="smrt-file-upload__file-icon" data-smrt-part="icon">{t(getFileTypeKey(file.type))}</span>
          <div class="smrt-file-upload__file-info" data-smrt-part="body">
            <span class="smrt-file-upload__file-name" data-smrt-part="label">{file.name}</span>
            <span class="smrt-file-upload__file-size" data-smrt-part="meta">{formatAttachmentSize(file.size, i18n.locale)}</span>
          </div>
          <Button
            variant="ghost"
            size="sm"
            type="button"
            onclick={() => removePending(i)}
            aria-label={t(M['chat.file_upload.remove'], { name: file.name })}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z" />
            </svg>
          </Button>
        </div>
      {/each}

      <div class="smrt-file-upload__preview-actions" data-smrt-part="actions">
        <Button
          variant="primary"
          size="sm"
          type="button"
          onclick={confirmUpload}
        >
          {t(pluralKey('chat.file_upload.upload', pendingFiles.length, i18n.locale), { count: new Intl.NumberFormat(i18n.locale).format(pendingFiles.length) })}
        </Button>
        <Button
          variant="secondary"
          size="sm"
          type="button"
          onclick={() => { pendingFiles = []; sizeError = []; }}
        >
          {t(L['chat.fileupload.clear'])}
        </Button>
      </div>
    </div>
  {/if}

  {#if sizeError.length}
    <div class="smrt-file-upload__error" data-smrt-part="error" role="alert">
      {t(L['chat.file_upload.the_selected_files_exceed_the_limit'], { names: sizeError.join(', '), limit: formatSize(maxSize) })}
    </div>
  {/if}

  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="smrt-file-upload__dropzone"
    data-smrt-part="field"
    ondrop={handleDrop}
    ondragover={handleDragOver}
    ondragleave={handleDragLeave}
  
  class:smrt-file-upload__dropzone--active={isDragOver}
  class:smrt-file-upload__dropzone--disabled={disabled}
>
    <label class="smrt-file-upload__trigger" data-smrt-part="trigger">
      <!-- raw-primitive-allow: visually-hidden native file input that backs a custom drag-and-drop zone; the base Input primitive renders a visible bordered control and cannot be the hidden picker behind this drop zone -->
      <input
        type="file"
        class="smrt-file-upload__input"
        data-smrt-part="input"
        {accept}
        multiple
        {disabled}
        onchange={handleInputChange}
      />
      <svg class="smrt-file-upload__icon" data-smrt-part="icon" width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M9 16h6v-6h4l-7-7-7 7h4zm-4 2h14v2H5z" />
      </svg>
      <span class="smrt-file-upload__message" data-smrt-part="message">
        {#if disabled}
          {t(M['chat.file_upload.disabled'])}
        {:else}
          {t(M['chat.file_upload.drop_files'])}
        {/if}
      </span>
      <span class="smrt-file-upload__hint" data-smrt-part="description">{t(M['chat.file_upload.max_size'], { size: formatSize(maxSize) })}</span>
    </label>
  </div>
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-file-upload__root {
    display: flex;
    flex-direction: column;
    gap: var(--smrt-spacing-2);
  }
  .smrt-file-upload__disabled {
    pointer-events: none;
  }
  .smrt-file-upload__dropzone {
    padding: var(--smrt-spacing-5);
  }
  .smrt-file-upload__dropzone--disabled {
    cursor: not-allowed;
  }
  .smrt-file-upload__trigger {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--smrt-spacing-2);
    cursor: pointer;
  }
  .smrt-file-upload__dropzone--disabled .smrt-file-upload__trigger {
    cursor: not-allowed;
  }
  .smrt-file-upload__input {
    display: none;
  }
  .smrt-file-upload__preview {
    display: flex;
    flex-direction: column;
    gap: var(--smrt-spacing-1);
    padding: var(--smrt-spacing-2);
  }
  .smrt-file-upload__file {
    display: flex;
    align-items: center;
    gap: var(--smrt-spacing-2);
    padding: var(--smrt-spacing-2);
  }
  .smrt-file-upload__file-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 28px;
    padding-inline: var(--smrt-spacing-1);
    height: 28px;
    flex-shrink: 0;
  }
  .smrt-file-upload__file-info {
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: var(--smrt-spacing-1);
    min-width: 0;
  }
  .smrt-file-upload__file-name {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  /* :global() pierces into the Button child's rendered <button> (see #1589). */
  .smrt-file-upload__file :global([data-smrt-component="Button"]) {
    width: 24px;
    height: 24px;
    padding: 0;
    flex-shrink: 0;
  }
  .smrt-file-upload__preview-actions {
    display: flex;
    gap: var(--smrt-spacing-2);
    padding-top: var(--smrt-spacing-1);
  }
  .smrt-file-upload__error {
    padding: var(--smrt-spacing-2) var(--smrt-spacing-3);
  }
}

@layer smrt.theme {
  .smrt-file-upload__disabled {
    opacity: 0.5;
  }
  .smrt-file-upload__dropzone {
    border: 2px dashed var(--smrt-color-outline-variant);
    border-radius: var(--smrt-radius-large);
    text-align: center;
    transition:
      border-color var(--smrt-duration-short2, 150ms),
      background var(--smrt-duration-short2, 150ms);
  }
  .smrt-file-upload__dropzone--active {
    border-color: var(--smrt-color-primary);
    background: var(--smrt-color-primary-container);
  }
  .smrt-file-upload__icon {
    color: var(--smrt-color-outline);
  }
  .smrt-file-upload__message {
    font: var(--smrt-typography-body-medium-font, 0.875rem/1.4 sans-serif);
    color: var(--smrt-color-on-surface);
  }
  .smrt-file-upload__hint {
    font: var(--smrt-typography-label-small-font, 500 0.6875rem/1 sans-serif);
    color: var(--smrt-color-outline);
  }
  .smrt-file-upload__preview {
    background: var(--smrt-color-surface-container-low);
    border-radius: var(--smrt-radius-medium);
    border: var(--smrt-hairline);
  }
  .smrt-file-upload__file {
    border-radius: var(--smrt-radius-small);
    background: var(--smrt-color-surface);
  }
  .smrt-file-upload__file-icon {
    border-radius: var(--smrt-radius-small);
    background: var(--smrt-color-surface-variant);
    font: var(--smrt-typography-label-small-font, 500 0.6875rem/1 sans-serif);
    color: var(--smrt-color-on-surface-variant);
    text-transform: uppercase;
  }
  .smrt-file-upload__file-name {
    font: var(--smrt-typography-body-small-font, 0.8125rem/1.4 sans-serif);
    color: var(--smrt-color-on-surface);
  }
  .smrt-file-upload__file-size {
    font: var(--smrt-typography-label-small-font, 500 0.6875rem/1 sans-serif);
    color: var(--smrt-color-outline);
  }
  /* :global() pierces into the Button child's rendered <button> (see #1589). */
  .smrt-file-upload__file :global([data-smrt-component="Button"]) {
    background: none;
    color: var(--smrt-color-on-surface-variant);
    border-radius: var(--smrt-radius-full);
    transition: background var(--smrt-duration-short2, 150ms);
  }
  .smrt-file-upload__file :global([data-smrt-component="Button"]:hover) {
    background: var(--smrt-color-error-container);
    color: var(--smrt-color-error);
  }
  .smrt-file-upload__error {
    border-radius: var(--smrt-radius-small);
    background: var(--smrt-color-error-container);
    color: var(--smrt-color-on-error-container);
    font: var(--smrt-typography-body-small-font, 0.8125rem/1.4 sans-serif);
  }
  @media (prefers-reduced-motion: reduce) {
    .smrt-file-upload__dropzone {
      transition: none;
    }
    .smrt-file-upload__file :global([data-smrt-component="Button"]) {
      transition: none;
    }
  }
}

</style>
