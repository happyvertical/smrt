<script lang="ts">
import { L } from '../../i18n/strings.localization.js';
import {
  captureFieldError,
  type FieldMessage,
  resolveFieldMessage,
} from './field-message.js';

const packageI18n = useI18n();
const { t } = packageI18n;

import { FieldLabel } from '@happyvertical/smrt-ui/forms';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { useAppState } from '../../hooks/useAppState.svelte.js';
import { useSTT } from '../../hooks/useSTT.svelte.js';
import { M } from '../../i18n/strings.forms.js';
import { logger } from '../../internal/logger.js';
import {
  type FieldDefinition,
  tryGetFormContext,
} from '../../state/form-context.js';
import {
  invalidStagedValue,
  prepareTextFieldValue,
} from './prepare-field-value.js';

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
  /** Disabled state */
  disabled?: boolean;
  /** Required field */
  required?: boolean;
  /** Called when value changes */
  onchange?: (value: string) => void;
}

let {
  name,
  label,
  description,
  placeholder = '(555) 555-5555',
  value = $bindable(''),
  disabled = false,
  required = false,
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
let processError = $state<FieldMessage>(null);
const visibleError = $derived(resolveFieldMessage(processError));
let recordingStartTime = 0;

const MIN_HOLD_TIME = 500;
const MIN_TRANSCRIPT_LENGTH = 2;

const isSmrt = $derived(app.state.mode === 'smrt');
const isInitializing = $derived(stt.isInitializing);
const downloadProgress = $derived(stt.downloadProgress);

// Phone validation (basic North American format)
function isValidPhoneValue(candidate: unknown): boolean {
  if (typeof candidate !== 'string') return false;
  if (!candidate) return !required;
  const digits = candidate.replace(/\D/g, '');
  return digits.length === 10 || (digits.length === 11 && digits[0] === '1');
}
const isValidPhone = $derived.by(() => isValidPhoneValue(value));
const showInvalid = $derived(value && !isValidPhone);

function updateValue(newValue: string) {
  value = newValue;
  onchange?.(value);
}

// Format phone number as user types
function formatPhoneNumber(input: string): string {
  const digits = input.replace(/\D/g, '');

  if (digits.length === 0) return '';
  if (digits.length <= 3) return `(${digits}`;
  if (digits.length <= 6) return `(${digits.slice(0, 3)}) ${digits.slice(3)}`;
  if (digits.length <= 10)
    return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;

  // Handle 11-digit numbers (with country code)
  if (digits.length === 11 && digits[0] === '1') {
    return `+1 (${digits.slice(1, 4)}) ${digits.slice(4, 7)}-${digits.slice(7)}`;
  }

  return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6, 10)}`;
}

// Parse spoken phone number
function extractSpokenPhoneDigits(text: string): string {
  const wordNumbers: Record<string, string> = {
    zero: '0',
    oh: '0',
    one: '1',
    two: '2',
    to: '2',
    too: '2',
    three: '3',
    four: '4',
    for: '4',
    five: '5',
    six: '6',
    seven: '7',
    eight: '8',
    nine: '9',
    niner: '9',
  };

  let result = text
    .toLowerCase()
    // Remove filler words
    .replace(
      /^(my phone number is|my number is|phone number|number is|call me at)\s*/i,
      '',
    )
    .replace(/\b(area code|extension|ext)\b/gi, '')
    .trim();

  // Replace word numbers with digits
  for (const [word, digit] of Object.entries(wordNumbers)) {
    result = result.replace(new RegExp(`\\b${word}\\b`, 'gi'), digit);
  }

  // Handle "double" and "triple"
  result = result.replace(/\bdouble\s*(\d)/gi, '$1$1');
  result = result.replace(/\btriple\s*(\d)/gi, '$1$1$1');

  // Extract just digits
  return result.replace(/\D/g, '');
}

function parseSpokenPhone(text: string): string {
  return formatPhoneNumber(extractSpokenPhoneDigits(text));
}

// Register with form context
$effect(() => {
  if (formContext) {
    const registeredName = name;
    const fieldDef: FieldDefinition = {
      name: registeredName,
      type: 'phone',
      get label() {
        return label;
      },
      get description() {
        return description || t(L['ui.localized.phone_input.phone_number']);
      },
      setValue: (v: unknown) => {
        const strVal = String(v ?? '');
        const formatted = parseSpokenPhone(strVal);
        updateValue(formatted);
      },
      getValue: () => value,
      prepareValue: (candidate) => {
        const prepared = prepareTextFieldValue(candidate);
        if (prepared === '') return '';
        const digits = extractSpokenPhoneDigits(prepared);
        if (
          digits.length !== 10 &&
          !(digits.length === 11 && digits[0] === '1')
        ) {
          return prepared;
        }
        return formatPhoneNumber(digits) || invalidStagedValue();
      },
      getState: () => ({ disabled }),
      get constraints() {
        return { required };
      },
      validateValue: (candidate) => {
        if (typeof candidate !== 'string') return false;
        if (candidate === '') return !required;
        const digits = extractSpokenPhoneDigits(candidate);
        return (
          digits.length === 10 || (digits.length === 11 && digits[0] === '1')
        );
      },
      validate: () => isValidPhoneValue(value),
    };
    return formContext.registerField(fieldDef);
  }
});

async function startHoldRecording() {
  if (!isSmrt || disabled || isProcessing) return;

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
      L['ui.localized.phone_input.could_not_start_voice_input'],
    );
    logger.error('PhoneInput: failed to start voice recording', {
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
          'ui.localized.phone_input.no_speech_detected_hold_longer_and_speak_clearly'
        ],
      );
    return;
  }

  isProcessing = true;
  processError = null;

  try {
    const formatted = parseSpokenPhone(finalTranscript);
    updateValue(formatted);
  } catch (err) {
    processError = captureFieldError(
      err,
      t,
      L['ui.localized.phone_input.failed_to_process_speech'],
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
  const target = e.target as HTMLInputElement;
  const formatted = formatPhoneNumber(target.value);
  updateValue(formatted);
}
</script>

<div class="smrt-phone-input__root" class:smrt-phone-input__listening={isHolding} data-smrt-component="PhoneInput">
  {#if label}
    <FieldLabel id={labelId} for={name} {label} {required} />
  {/if}

  <div class="smrt-phone-input__input-wrapper" data-smrt-part="field">
    <input
      bind:this={inputEl}
      id={name}
      aria-labelledby={label ? labelId : undefined}
      {name}
      type="tel"
      {placeholder}
      {value}
      disabled={disabled || isProcessing}
      {required}
      class="smrt-phone-input__input"
      data-smrt-part="input"
      class:smrt-phone-input__mode={isSmrt}
      class:smrt-phone-input__invalid={showInvalid}
      class:smrt-phone-input__processing={isProcessing}
      aria-invalid={showInvalid ? 'true' : undefined}
      aria-describedby={showInvalid
        ? `${name}-error`
        : processError
          ? `${name}-stt-error`
          : undefined}
      oninput={handleInput}
      onmousedown={isSmrt ? handleMouseDown : undefined}
      onmouseup={isSmrt ? handleMouseUp : undefined}
      onmouseleave={isSmrt ? handleMouseLeave : undefined}
      ontouchstart={isSmrt ? handleTouchStart : undefined}
      ontouchend={isSmrt ? handleTouchEnd : undefined}
    />

    {#if isSmrt}
      <button
        type="button"
        class="smrt-phone-input__mic-btn"
        class:smrt-phone-input__active={isHolding}
        data-smrt-part="trigger"
        {disabled}
        onkeydown={handleMicKeydown}
        onmousedown={handleMouseDown}
        onmouseup={handleMouseUp}
        onmouseleave={handleMouseLeave}
        ontouchstart={handleTouchStart}
        ontouchend={handleTouchEnd}
        aria-label={t(M['ui.phone_input.mic_aria_label'])}
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/>
          <path d="M19 10v2a7 7 0 0 1-14 0v-2"/>
          <line x1="12" x2="12" y1="19" y2="22"/>
        </svg>
      </button>
    {/if}
  </div>

  {#if isInitializing}
    <div class="smrt-phone-input__downloading-indicator" data-smrt-part="status">
      <span class="smrt-phone-input__processing-spinner" data-smrt-part="spinner"></span>
      <span>{t(M['ui.phone_input.downloading_model'], { progress: downloadProgress })}</span>
    </div>
  {:else if isHolding}
    <div class="smrt-phone-input__listening-indicator" data-smrt-part="status">
      <span class="smrt-phone-input__listening-dot" data-smrt-part="indicator"></span>
      <span>{t(L["ui.localized.phone_input.recording"])}</span>
    </div>
  {:else if isProcessing}
    <div class="smrt-phone-input__processing-indicator" data-smrt-part="status">
      <span class="smrt-phone-input__processing-spinner" data-smrt-part="spinner"></span>
      <span>{t(L["ui.localized.phone_input.processing"])}</span>
    </div>
  {/if}

  {#if processError}
    <div id={`${name}-stt-error`} class="smrt-phone-input__error-message" data-smrt-part="error" role="alert">{visibleError}</div>
  {/if}

  {#if showInvalid}
    <div id={`${name}-error`} class="smrt-phone-input__validation-error" data-smrt-part="error" role="alert">{t(M['ui.phone_input.invalid'])}</div>
  {/if}
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-phone-input__root {
    display: flex;
    flex-direction: column;
    gap: var(--smrt-spacing-1);
    position: relative;
  }
  .smrt-phone-input__input-wrapper {
    display: flex;
    position: relative;
  }
  .smrt-phone-input__input {
    flex: 1;
    padding: var(--smrt-spacing-2) var(--smrt-spacing-3);
  }
  .smrt-phone-input__input.smrt-phone-input__mode {
    padding-right: var(--smrt-spacing-11);
    cursor: pointer;
  }
  .smrt-phone-input__input:disabled {
    cursor: not-allowed;
  }
  .smrt-phone-input__mic-btn {
    position: absolute;
    right: 4px;
    top: 50%;
    width: 32px;
    height: 32px;
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    transform: translateY(-50%);
  }
  .smrt-phone-input__mic-btn:disabled {
    cursor: not-allowed;
  }
  /* The green lives in `.smrt-phone-input__listening-dot` below; the label reads as ordinary
  secondary text. Painting the words with `success` measured 4.2–4.4:1 on
  several light-scheme surfaces, under the AA floor (#2323). */
  .smrt-phone-input__listening-indicator {
    display: flex;
    align-items: center;
    gap: var(--smrt-spacing-2);
    margin-top: var(--smrt-spacing-1);
  }
  .smrt-phone-input__listening-dot {
    width: 8px;
    height: 8px;
  }
  .smrt-phone-input__processing-indicator {
    display: flex;
    align-items: center;
    gap: var(--smrt-spacing-2);
    margin-top: var(--smrt-spacing-1);
  }
  .smrt-phone-input__downloading-indicator {
    display: flex;
    align-items: center;
    gap: var(--smrt-spacing-2);
    margin-top: var(--smrt-spacing-1);
  }
  .smrt-phone-input__processing-spinner {
    width: 12px;
    height: 12px;
  }
  .smrt-phone-input__error-message {
    margin-top: var(--smrt-spacing-1);
  }
  .smrt-phone-input__validation-error {
    margin-top: var(--smrt-spacing-1);
  }
}

@layer smrt.theme {
  .smrt-phone-input__input {
    font-size: var(--smrt-typography-body-large-size, 1rem);
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-small);
    background: var(--smrt-color-surface);
    transition: all var(--smrt-duration-short2, 150ms) var(--smrt-easing-standard, ease);
  }
  .smrt-phone-input__input:focus {
    outline: none;
    border-color: var(--smrt-color-primary);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--smrt-color-primary) 10%, transparent);
  }
  .smrt-phone-input__input:disabled {
    background: var(--smrt-color-surface-container-high);
  }
  .smrt-phone-input__root.smrt-phone-input__listening .smrt-phone-input__input {
    border-color: var(--smrt-color-success);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--smrt-color-success) 30%, transparent);
    animation: pulse-green 1.5s var(--smrt-easing-standard, ease-in-out) infinite;
  }
  @keyframes pulse-green {
    0%, 100% {
      box-shadow: 0 0 0 3px color-mix(in srgb, var(--smrt-color-success) 30%, transparent);
    }
    50% {
      box-shadow: 0 0 0 6px color-mix(in srgb, var(--smrt-color-success) 15%, transparent);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .smrt-phone-input__root.smrt-phone-input__listening .smrt-phone-input__input {
      animation: none;
    }
  }
  .smrt-phone-input__mic-btn {
    background: transparent;
    border: none;
    border-radius: var(--smrt-radius-sm);
    color: var(--smrt-color-on-surface-variant);
    transition: all 0.2s;
  }
  .smrt-phone-input__mic-btn:hover {
    background: var(--smrt-color-surface-container);
    color: var(--smrt-color-on-surface);
  }
  .smrt-phone-input__mic-btn.smrt-phone-input__active {
    background: var(--smrt-color-primary);
    color: var(--smrt-color-on-primary, white);
  }
  .smrt-phone-input__mic-btn:disabled {
    opacity: 0.5;
  }
  .smrt-phone-input__input.smrt-phone-input__invalid {
    border-color: var(--smrt-color-error);
  }
  .smrt-phone-input__input.smrt-phone-input__invalid:focus {
    border-color: var(--smrt-color-error);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--smrt-color-error) 10%, transparent);
  }
  .smrt-phone-input__input.smrt-phone-input__processing {
    opacity: 0.7;
  }
  /* The green lives in `.smrt-phone-input__listening-dot` below; the label reads as ordinary
  secondary text. Painting the words with `success` measured 4.2–4.4:1 on
  several light-scheme surfaces, under the AA floor (#2323). */
  .smrt-phone-input__listening-indicator {
    font-size: var(--smrt-typography-body-small-size, 0.75rem);
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-phone-input__listening-dot {
    background: var(--smrt-color-success);
    border-radius: var(--smrt-radius-full);
    animation: pulse-dot 1s ease-in-out infinite;
  }
  @keyframes pulse-dot {
    0%, 100% {
      opacity: 1;
      transform: scale(1);
    }
    50% {
      opacity: 0.5;
      transform: scale(0.8);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .smrt-phone-input__listening-dot {
      animation: none;
    }
  }
  .smrt-phone-input__processing-indicator {
    font-size: var(--smrt-typography-body-small-size, 0.75rem);
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-phone-input__downloading-indicator {
    font-size: var(--smrt-typography-body-small-size, 0.75rem);
    color: var(--smrt-color-tertiary);
  }
  .smrt-phone-input__processing-spinner {
    border: 2px solid var(--smrt-color-outline-variant);
    border-top-color: var(--smrt-color-primary);
    border-radius: var(--smrt-radius-full);
    animation: spin 0.8s linear infinite;
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
  .smrt-phone-input__error-message {
    font-size: var(--smrt-typography-body-small-size, 0.75rem);
    color: var(--smrt-color-error);
  }
  .smrt-phone-input__validation-error {
    font-size: var(--smrt-typography-body-small-size, 0.75rem);
    color: var(--smrt-color-error);
  }
}

</style>
