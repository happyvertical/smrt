<script lang="ts">
import { L } from '../../i18n/strings.localization.js';
import {
  captureFieldError,
  type FieldMessage,
  resolveFieldMessage,
} from './field-message.js';

const packageI18n = useI18n();
const { t } = packageI18n;

import { Icon, ripple } from '@happyvertical/smrt-ui';
import { FieldLabel } from '@happyvertical/smrt-ui/forms';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { formatText } from '@happyvertical/smrt-ui/utils/forms/formatters.js';
import { useAppState } from '../../hooks/useAppState.svelte.js';
import { useSTT } from '../../hooks/useSTT.svelte.js';
import { M } from '../../i18n/strings.forms.js';
import { logger } from '../../internal/logger.js';
import {
  type FieldDefinition,
  tryGetFormContext,
} from '../../state/form-context.js';
import { prepareTextFieldValue } from './prepare-field-value.js';

export interface Props {
  /** Field name */
  name: string;
  /** Field label */
  label?: string;
  /** Description for voice extraction */
  description?: string;
  /** Placeholder text */
  placeholder?: string;
  /** Current value (bindable) */
  value?: string;
  /** Number of rows */
  rows?: number;
  /** Disabled state */
  disabled?: boolean;
  /** Required field */
  required?: boolean;
  /** Append to existing value instead of overwriting */
  appendMode?: boolean;
  /** Called when value changes */
  onchange?: (value: string) => void;
}

let {
  name,
  label,
  description,
  placeholder = '',
  value = $bindable(''),
  rows = 4,
  disabled = false,
  required = false,
  appendMode = false,
  onchange,
}: Props = $props();

// Unique per instance: the control stays labelled even if `name` repeats on a page.
const uid = $props.id();
const labelId = `${uid}-label`;

const app = useAppState();
const stt = useSTT();
const formContext = tryGetFormContext();

let textareaEl: HTMLTextAreaElement | null = $state(null);
let isHolding = $state(false);
let isProcessing = $state(false);
let isFocused = $state(false);
let valueBeforeRecording = '';
let processError = $state<FieldMessage>(null);
const visibleError = $derived(resolveFieldMessage(processError));
let recordingStartTime = 0;

const MIN_HOLD_TIME = 500;
const MIN_TRANSCRIPT_LENGTH = 2;

const isSmrt = $derived(app.state.mode === 'smrt');
const isInitializing = $derived(stt.isInitializing);
const downloadProgress = $derived(stt.downloadProgress);

function updateValue(newValue: string) {
  value = newValue;
  onchange?.(value);
}

// Register with form context
$effect(() => {
  if (formContext) {
    const registeredName = name;
    const fieldDef: FieldDefinition = {
      name: registeredName,
      type: 'textarea',
      get label() {
        return label;
      },
      get description() {
        return description;
      },
      setValue: (v: unknown) => {
        updateValue(String(v ?? ''));
      },
      getValue: () => value,
      prepareValue: (candidate) => {
        const next = prepareTextFieldValue(candidate);
        return appendMode && value ? `${value}\n${next}` : next;
      },
      // The review editor contains the complete displayed text, not a new
      // append intent. Canonicalize its scalar shape without appending again.
      prepareReviewedValue: prepareTextFieldValue,
      getState: () => ({ disabled }),
      get constraints() {
        return { required };
      },
      validateValue: (candidate) =>
        !required || String(candidate ?? '').trim().length > 0,
      validate: () => !required || value.trim().length > 0,
    };
    return formContext.registerField(fieldDef);
  }
});

async function startHoldRecording() {
  if (!isSmrt || disabled || isProcessing) return;

  valueBeforeRecording = value;
  processError = null;
  recordingStartTime = Date.now();
  isHolding = true;

  // Guard STT init / mic acquisition so a rejection can't leave the field
  // wedged in a permanent "Recording..." state with no visible error (C2).
  try {
    if (!stt.isReady || stt.adapterType !== 'whisper-wasm') {
      await stt.initialize({ type: 'whisper-wasm' });
    }
    await stt.start({ continuous: true, interimResults: false });
  } catch (err) {
    isHolding = false;
    processError = captureFieldError(
      err,
      t,
      L['ui.localized.textarea_input.could_not_start_voice_input'],
    );
    logger.error('TextareaInput: failed to start voice recording', {
      field: name,
      error: err,
    });
  }
}

async function stopHoldRecording() {
  if (!isHolding) return;

  const holdDuration = Date.now() - recordingStartTime;
  isHolding = false;
  await stt.stop();

  if (holdDuration < MIN_HOLD_TIME) return;

  const maxWait = 3000;
  const startWait = Date.now();
  while (stt.isListening && Date.now() - startWait < maxWait) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  await new Promise((resolve) => setTimeout(resolve, 100));

  const finalTranscript = stt.lastResult?.trim() || '';

  if (!finalTranscript || finalTranscript.length < MIN_TRANSCRIPT_LENGTH) {
    processError = () =>
      t(
        L[
          'ui.localized.textarea_input.no_speech_detected_hold_longer_and_speak_clearly'
        ],
      );
    return;
  }

  isProcessing = true;
  processError = null;

  try {
    const formattedValue = formatText(finalTranscript);

    if (appendMode && valueBeforeRecording) {
      updateValue(`${valueBeforeRecording}\n${formattedValue}`);
    } else {
      updateValue(formattedValue);
    }
  } catch (err) {
    processError = captureFieldError(
      err,
      t,
      L['ui.localized.textarea_input.failed_to_process_speech'],
    );
  } finally {
    isProcessing = false;
  }
}

function handleMouseDown(e: MouseEvent) {
  if (e.button !== 0) return;
  startHoldRecording();
}

function handleMouseUp() {
  stopHoldRecording();
}

function handleMouseLeave() {
  stopHoldRecording();
}

function handleTouchStart(e: TouchEvent) {
  e.preventDefault();
  startHoldRecording();
}

function handleTouchEnd() {
  stopHoldRecording();
}

// Keyboard activation for the mic (WCAG 2.1.1): Enter/Space toggles recording.
function handleMicKeydown(e: KeyboardEvent) {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  e.preventDefault();
  if (isHolding) {
    stopHoldRecording();
  } else {
    startHoldRecording();
  }
}

function handleInput(e: Event) {
  const target = e.target as HTMLTextAreaElement;
  updateValue(target.value);
}
</script>

<div 
  class="smrt-textarea-input__root smrt-textarea-input__multiline" 
  class:smrt-textarea-input__mode={isSmrt} 
  class:smrt-textarea-input__focused={isFocused} 
  class:smrt-textarea-input__disabled={disabled}
  class:smrt-textarea-input__has-value={!!value}
  class:smrt-textarea-input__listening={isHolding} data-smrt-component="TextareaInput"
>
  {#if label}
    <FieldLabel id={labelId} for={name} {label} {required} />
  {/if}
  <div class="smrt-textarea-input__container" data-smrt-part="field">
    <div class="smrt-textarea-input__content" data-smrt-part="body">
      <textarea
        bind:this={textareaEl}
        id={name}
        aria-labelledby={label ? labelId : undefined}
        {name}
        placeholder={isFocused ? placeholder : ''}
        {value}
        {rows}
        disabled={disabled || isProcessing}
        {required}
        class="smrt-textarea-input__input"
        data-smrt-part="input"
        aria-invalid={processError ? 'true' : undefined}
        aria-describedby={`${name}-supporting`}
        oninput={handleInput}
        onfocus={() => isFocused = true}
        onblur={() => isFocused = false}
        onmousedown={isSmrt ? handleMouseDown : undefined}
        onmouseup={isSmrt ? handleMouseUp : undefined}
        onmouseleave={isSmrt ? handleMouseLeave : undefined}
        ontouchstart={isSmrt ? handleTouchStart : undefined}
        ontouchend={isSmrt ? handleTouchEnd : undefined}
      ></textarea>
    </div>

    {#if isSmrt}
      <button
        type="button"
        class="smrt-textarea-input__mic-btn"
        class:smrt-textarea-input__active={isHolding}
        data-smrt-part="trigger"
        {disabled}
        use:ripple
        onkeydown={handleMicKeydown}
        onmousedown={(e) => { e.stopPropagation(); if (e.button === 0) startHoldRecording(); }}
        onmouseup={handleMouseUp}
        onmouseleave={handleMouseLeave}
        ontouchstart={(e) => { e.stopPropagation(); e.preventDefault(); startHoldRecording(); }}
        ontouchend={handleTouchEnd}
        aria-label={t(M['ui.textarea_input.mic_aria_label'])}
      >
        <Icon name="mic" size={20} />
      </button>
    {/if}

    <div class="smrt-textarea-input__active-indicator" data-smrt-part="indicator"></div>
  </div>

  <div id={`${name}-supporting`} class="smrt-textarea-input__supporting-text" data-smrt-part="description" aria-live="polite">
    {#if isInitializing}
      <span class="smrt-textarea-input__info" data-smrt-part="description">{t(M['ui.textarea_input.downloading_model'], { progress: downloadProgress })}</span>
    {:else if isHolding}
      <span class="smrt-textarea-input__success" data-smrt-part="status">{t(L["ui.localized.textarea_input.recording"])}</span>
    {:else if isProcessing}
      <span class="smrt-textarea-input__info" data-smrt-part="description">{t(L["ui.localized.textarea_input.processing"])}</span>
    {:else if processError}
      <span class="smrt-textarea-input__error" data-smrt-part="error">{visibleError}</span>
    {:else if description && isFocused}
      <span class="smrt-textarea-input__info" data-smrt-part="description">{description}</span>
    {/if}
  </div>
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-textarea-input__root {
    display: flex;
    flex-direction: column;
    width: 100%;
    min-width: 0;
  }
  .smrt-textarea-input__container {
    position: relative;
    display: flex;
    align-items: flex-start;
    min-height: 40px;
    padding: 0 var(--smrt-spacing-3);
  }
  .smrt-textarea-input__content {
    flex: 1;
    display: flex;
    flex-direction: column;
    padding-top: var(--smrt-spacing-2);
    padding-bottom: var(--smrt-spacing-2);
  }
  .smrt-textarea-input__input {
    width: 100%;
    padding: 0;
    margin: 0;
    resize: vertical;
  }
  .smrt-textarea-input__active-indicator {
    display: none;
  }
  .smrt-textarea-input__mic-btn {
    width: 40px;
    height: 40px;
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    margin-right: -8px;
    margin-top: var(--smrt-spacing-2);
  }
  .smrt-textarea-input__supporting-text {
    padding: var(--smrt-spacing-1) 0 0;
    min-height: 16px;
  }
  .smrt-textarea-input__disabled {
    pointer-events: none;
  }
}

@layer smrt.theme {
  .smrt-textarea-input__root {
    --smrt-textarea-input-field-color: var(--smrt-color-on-surface-variant);
    --smrt-textarea-input-field-bg: var(--smrt-color-surface-container-highest);
    --smrt-textarea-input-field-active: var(--smrt-color-primary);
  }
  .smrt-textarea-input__container {
    background-color: var(--smrt-color-surface);
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-small);
    transition: background-color var(--smrt-duration-short3, 200ms) var(--smrt-easing-standard, cubic-bezier(0.2, 0, 0, 1));
  }
  .smrt-textarea-input__container:hover {
    background-color: var(--smrt-color-surface-container-high);
  }
  .smrt-textarea-input__input {
    border: none;
    background: transparent;
    font-size: var(--smrt-typography-body-large-size, 1rem);
    line-height: var(--smrt-typography-body-large-line-height, 1.5);
    letter-spacing: var(--smrt-typography-body-large-tracking);
    color: var(--smrt-color-on-surface);
    font-family: inherit;
  }
  .smrt-textarea-input__input:focus {
    outline: none;
  }
  .smrt-textarea-input__focused .smrt-textarea-input__container {
    border-color: var(--smrt-textarea-input-field-active);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--smrt-textarea-input-field-active) 10%, transparent);
  }
  .smrt-textarea-input__mic-btn {
    border: none;
    background: transparent;
    color: var(--smrt-textarea-input-field-color);
    border-radius: var(--smrt-radius-full);
    transition: all 200ms;
  }
  .smrt-textarea-input__mic-btn.smrt-textarea-input__active {
    color: var(--smrt-color-primary);
    background-color: var(--smrt-color-primary-container);
  }
  .smrt-textarea-input__supporting-text {
    font-size: var(--smrt-typography-body-small-size, 0.75rem);
  }
  .smrt-textarea-input__info {
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-textarea-input__error {
    color: var(--smrt-color-error);
  }
  .smrt-textarea-input__success {
    color: var(--smrt-color-primary);
  }
  .smrt-textarea-input__listening {
    background-color: var(--smrt-color-primary-container);
  }
  .smrt-textarea-input__disabled {
    opacity: 0.38;
  }
  .smrt-textarea-input__mode {
    --smrt-textarea-input-field-active: var(--smrt-color-tertiary);
  }
}

</style>
