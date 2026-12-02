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
import {
  formatEmail,
  formatText,
} from '@happyvertical/smrt-ui/utils/forms/formatters.js';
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
  /** Description for LLM field extraction */
  description?: string;
  /** Input type */
  type?: 'text' | 'email';
  /** Placeholder text */
  placeholder?: string;
  /** Current value (bindable) */
  value?: string;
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
  type = 'text',
  placeholder = '',
  value = $bindable(''),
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

let inputEl: HTMLInputElement | null = $state(null);
let isHolding = $state(false);
let isProcessing = $state(false);
let isFocused = $state(false);
let valueBeforeRecording = '';
let processError = $state<FieldMessage>(null);
const visibleError = $derived(resolveFieldMessage(processError));
let recordingStartTime = 0;

// Minimum hold time in ms before processing (prevents accidental clicks)
const MIN_HOLD_TIME = 500;
// Minimum transcript length to process
const MIN_TRANSCRIPT_LENGTH = 2;

// Check if we're in smrt mode
const isSmrt = $derived(app.state.mode === 'smrt');

// Track STT initialization and download progress
const isInitializing = $derived(stt.isInitializing);
const downloadProgress = $derived(stt.downloadProgress);

// Validation
function emailValueIsValid(candidate: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(candidate);
}
const isValidEmail = $derived(
  type !== 'email' || !value || emailValueIsValid(value),
);
const showInvalid = $derived(type === 'email' && value && !isValidEmail);

// Helper to update value (works with $bindable)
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
      get type() {
        return type === 'email' ? 'email' : 'text';
      },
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
      prepareValue: prepareTextFieldValue,
      getState: () => ({ disabled }),
      get constraints() {
        return { required };
      },
      validateValue: (candidate) => {
        const next = String(candidate ?? '');
        return (
          (!required || next.trim().length > 0) &&
          (type !== 'email' || next.length === 0 || emailValueIsValid(next))
        );
      },
      validate: () =>
        (!required || value.trim().length > 0) &&
        (type !== 'email' || value.length === 0 || isValidEmail),
    };
    return formContext.registerField(fieldDef);
  }
});

async function startHoldRecording() {
  if (!isSmrt || disabled || isProcessing) return;

  // Store current value for append mode
  valueBeforeRecording = value;
  processError = null;
  recordingStartTime = Date.now();
  isHolding = true;

  // STT init / mic acquisition can reject (model fetch failure, mic-permission
  // denial). Without this guard `isHolding` would stay true and no error would
  // surface, wedging the field in a permanent "Recording..." state (C2).
  try {
    // Initialize STT with Whisper v2 for speed + accuracy
    if (!stt.isReady || stt.adapterType !== 'whisper-wasm') {
      await stt.initialize({ type: 'whisper-wasm' });
    }
    // Use continuous mode to capture all speech while holding
    await stt.start({ continuous: true, interimResults: false });
  } catch (err) {
    isHolding = false;
    processError = captureFieldError(
      err,
      t,
      L['ui.localized.text_input.could_not_start_voice_input'],
    );
    logger.error('TextInput: failed to start voice recording', {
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
          'ui.localized.text_input.no_speech_detected_hold_longer_and_speak_clearly'
        ],
      );
    return;
  }

  isProcessing = true;
  processError = null;

  try {
    const validatedValue =
      type === 'email'
        ? formatEmail(finalTranscript)
        : formatText(finalTranscript);

    if (appendMode && valueBeforeRecording) {
      updateValue(`${valueBeforeRecording} ${validatedValue}`);
    } else {
      updateValue(validatedValue);
    }
  } catch (err) {
    processError = captureFieldError(
      err,
      t,
      L['ui.localized.text_input.failed_to_process_speech'],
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

function handleMicClick(e: MouseEvent) {
  e.preventDefault();
  e.stopPropagation();
}

// Keyboard activation for the mic (WCAG 2.1.1). The pointer flow is
// hold-to-record; keyboard maps to a toggle — Enter/Space starts recording,
// pressing again stops. preventDefault stops Space from also firing the
// button's synthetic click and from scrolling the page.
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
  const target = e.target as HTMLInputElement;
  updateValue(target.value);
}
</script>

<div 
  class="smrt-text-input__root" 
  class:smrt-text-input__mode={isSmrt} 
  class:smrt-text-input__focused={isFocused} 
  class:smrt-text-input__invalid={showInvalid}
  class:smrt-text-input__disabled={disabled}
  class:smrt-text-input__has-value={!!value}
  class:smrt-text-input__listening={isHolding} data-smrt-component="TextInput"
>
  {#if label}
    <FieldLabel id={labelId} for={name} {label} {required} />
  {/if}
  <div class="smrt-text-input__container" data-smrt-part="field">
    <div class="smrt-text-input__content" data-smrt-part="body">
      <input
        bind:this={inputEl}
        id={name}
        aria-labelledby={label ? labelId : undefined}
        {name}
        type={type}
        placeholder={isFocused ? placeholder : ''}
        {value}
        disabled={disabled || isProcessing}
        {required}
        class="smrt-text-input__input"
        data-smrt-part="input"
        aria-invalid={showInvalid ? 'true' : undefined}
        aria-describedby={`${name}-supporting`}
        oninput={handleInput}
        onfocus={() => isFocused = true}
        onblur={() => isFocused = false}
        onmousedown={isSmrt ? handleMouseDown : undefined}
        onmouseup={isSmrt ? handleMouseUp : undefined}
        onmouseleave={isSmrt ? handleMouseLeave : undefined}
        ontouchstart={isSmrt ? handleTouchStart : undefined}
        ontouchend={isSmrt ? handleTouchEnd : undefined}
      />
    </div>

    {#if isSmrt}
      <button
        type="button"
        class="smrt-text-input__mic-btn"
        class:smrt-text-input__active={isHolding}
        data-smrt-part="trigger"
        {disabled}
        use:ripple
        onclick={handleMicClick}
        onkeydown={handleMicKeydown}
        onmousedown={(e) => { e.stopPropagation(); if (e.button === 0) startHoldRecording(); }}
        onmouseup={handleMouseUp}
        onmouseleave={handleMouseLeave}
        ontouchstart={(e) => { e.stopPropagation(); e.preventDefault(); startHoldRecording(); }}
        ontouchend={handleTouchEnd}
        aria-label={t(M['ui.text_input.mic_aria_label'])}
      >
        <Icon name="mic" size={20} />
      </button>
    {/if}

    <div class="smrt-text-input__active-indicator" data-smrt-part="indicator"></div>
  </div>

  <div id={`${name}-supporting`} class="smrt-text-input__supporting-text" data-smrt-part="description" aria-live="polite">
    {#if isInitializing}
      <span class="smrt-text-input__info" data-smrt-part="description">{t(M['ui.text_input.downloading_model'], { progress: downloadProgress })}</span>
    {:else if isHolding}
      <span class="smrt-text-input__success" data-smrt-part="status">{t(L["ui.localized.text_input.recording"])}</span>
    {:else if isProcessing}
      <span class="smrt-text-input__info" data-smrt-part="description">{t(L["ui.localized.text_input.processing"])}</span>
    {:else if processError}
      <span class="smrt-text-input__error" data-smrt-part="error">{visibleError}</span>
    {:else if showInvalid}
      <span class="smrt-text-input__error" data-smrt-part="error">{t(M['ui.text_input.invalid_email'])}</span>
    {:else if description && isFocused}
      <span class="smrt-text-input__info" data-smrt-part="description">{description}</span>
    {/if}
  </div>
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-text-input__root {
    display: flex;
    flex-direction: column;
    width: 100%;
    min-width: 0;
  }
  .smrt-text-input__container {
    position: relative;
    display: flex;
    align-items: center;
    min-height: 40px;
    padding: 0 var(--smrt-spacing-3);
  }
  .smrt-text-input__content {
    flex: 1;
    display: flex;
    flex-direction: column;
    justify-content: center;
    height: 100%;
  }
  .smrt-text-input__input {
    width: 100%;
    padding: 0;
    margin: 0;
    height: 24px;
  }
  .smrt-text-input__active-indicator {
    display: none;
  }
  .smrt-text-input__mic-btn {
    width: 40px;
    height: 40px;
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    margin-right: -8px;
  }
  .smrt-text-input__supporting-text {
    padding: var(--smrt-spacing-1) 0 0;
    min-height: 16px;
  }
  .smrt-text-input__disabled {
    pointer-events: none;
  }
}

@layer smrt.theme {
  .smrt-text-input__root {
    --smrt-text-input-field-color: var(--smrt-color-on-surface-variant);
    --smrt-text-input-field-bg: var(--smrt-color-surface-container-highest);
    --smrt-text-input-field-active: var(--smrt-color-primary);
  }
  .smrt-text-input__container {
    background-color: var(--smrt-color-surface);
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-small);
    transition: background-color var(--smrt-duration-short3, 200ms) var(--smrt-easing-standard, cubic-bezier(0.2, 0, 0, 1));
  }
  .smrt-text-input__container:hover {
    background-color: var(--smrt-color-surface-container-high);
  }
  .smrt-text-input__input {
    border: none;
    background: transparent;
    font-size: var(--smrt-typography-body-large-size, 1rem);
    line-height: var(--smrt-typography-body-large-line-height, 1.5);
    letter-spacing: var(--smrt-typography-body-large-tracking);
    color: var(--smrt-color-on-surface);
  }
  .smrt-text-input__input:focus {
    outline: none;
  }
  .smrt-text-input__focused .smrt-text-input__container {
    border-color: var(--smrt-text-input-field-active);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--smrt-text-input-field-active) 10%, transparent);
  }
  .smrt-text-input__mic-btn {
    border: none;
    background: transparent;
    color: var(--smrt-text-input-field-color);
    border-radius: var(--smrt-radius-full);
    transition: all 200ms;
  }
  .smrt-text-input__mic-btn.smrt-text-input__active {
    color: var(--smrt-color-primary);
    background-color: var(--smrt-color-primary-container);
  }
  .smrt-text-input__supporting-text {
    font-size: var(--smrt-typography-body-small-size, 0.75rem);
  }
  .smrt-text-input__info {
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-text-input__error {
    color: var(--smrt-color-error);
  }
  .smrt-text-input__success {
    color: var(--smrt-color-primary);
  }
  /* States */
  .smrt-text-input__invalid {
    --smrt-text-input-field-active: var(--smrt-color-error);
    --smrt-text-input-field-color: var(--smrt-color-error);
  }
  .smrt-text-input__listening {
    background-color: var(--smrt-color-primary-container);
  }
  .smrt-text-input__disabled {
    opacity: 0.38;
  }
}

</style>
