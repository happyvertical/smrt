<script lang="ts">
import { L } from '../../i18n/strings.localization.js';
import {
  captureFieldError,
  type FieldMessage,
  FieldMessageError,
  resolveFieldMessage,
} from './field-message.js';

const packageI18n = useI18n();
const { t } = packageI18n;
const activeLocale = $derived(packageI18n.locale);

import { FieldLabel } from '@happyvertical/smrt-ui/forms';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { importOptional } from '@happyvertical/smrt-ui/utils/import-optional.js';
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
  /** Include time in the picker */
  includeTime?: boolean;
  /** Placeholder text */
  placeholder?: string;
  /** Current value (ISO format, bindable) */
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
  includeTime = true,
  placeholder,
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
let displayValue = $state('');
let isHolding = $state(false);
let isParsing = $state(false);
let parseError = $state<FieldMessage>(null);
const visibleError = $derived(resolveFieldMessage(parseError));
let spokenText = $state('');
let recordingStartTime = 0;

// Minimum hold time in ms before processing (prevents accidental clicks)
const MIN_HOLD_TIME = 500;
// Minimum transcript length to process
const MIN_TRANSCRIPT_LENGTH = 2;

// Check if we're in smrt mode
const isSmrt = $derived(app.state.mode === 'smrt');

// Helper to update value (works with $bindable)
function updateValue(newValue: string) {
  value = newValue;
  onchange?.(value);
}

// Format ISO date for display
function formatForDisplay(isoValue: string): string {
  if (!isoValue) return '';
  try {
    // For date-only strings (YYYY-MM-DD), parse components directly
    // to avoid JavaScript's UTC interpretation bug
    if (!includeTime && /^\d{4}-\d{2}-\d{2}$/.test(isoValue)) {
      const [year, month, day] = isoValue.split('-').map(Number);
      const date = new Date(year, month - 1, day); // Local date
      return date.toLocaleDateString(activeLocale, { dateStyle: 'medium' });
    }

    // For datetime strings, parse normally
    const date = new Date(isoValue);
    if (Number.isNaN(date.getTime())) return isoValue;

    if (includeTime) {
      return date.toLocaleString(activeLocale, {
        dateStyle: 'medium',
        timeStyle: 'short',
      });
    } else {
      return date.toLocaleDateString(activeLocale, {
        dateStyle: 'medium',
      });
    }
  } catch {
    return isoValue;
  }
}

function isValidDateTimeValue(candidate: unknown): boolean {
  if (typeof candidate !== 'string') return false;
  if (candidate === '') return !required;
  const match = includeTime
    ? /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?$/.exec(
        candidate,
      )
    : /^(\d{4})-(\d{2})-(\d{2})$/.exec(candidate);
  if (!match) return false;
  const [, year, month, day, hour = '0', minute = '0', second = '0'] = match;
  const date = new Date(
    Date.UTC(
      Number(year),
      Number(month) - 1,
      Number(day),
      Number(hour),
      Number(minute),
      Number(second),
    ),
  );
  return (
    date.getUTCFullYear() === Number(year) &&
    date.getUTCMonth() === Number(month) - 1 &&
    date.getUTCDate() === Number(day) &&
    date.getUTCHours() === Number(hour) &&
    date.getUTCMinutes() === Number(minute) &&
    date.getUTCSeconds() === Number(second)
  );
}

// Update display when value changes
$effect(() => {
  displayValue = formatForDisplay(value);
});

// Register with form context
$effect(() => {
  if (formContext) {
    const registeredName = name;
    const fieldDef: FieldDefinition = {
      name: registeredName,
      ownerToken: uid,
      type: 'datetime',
      get label() {
        return label;
      },
      get description() {
        return (
          description ??
          (includeTime
            ? t(L['ui.localized.date_time_input.date_and_time'])
            : t(L['ui.localized.date_time_input.date']))
        );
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
      validateValue: isValidDateTimeValue,
      validate: () => isValidDateTimeValue(value),
    };
    return formContext.registerField(fieldDef);
  }
});

// Parse natural language to ISO date using chrono-node (no LLM needed)
async function parseNaturalLanguage(text: string): Promise<string> {
  // Dynamically import chrono-node only when needed
  let chrono: typeof import('chrono-node');
  try {
    chrono = await importOptional<typeof import('chrono-node')>('chrono-node');
  } catch {
    throw new FieldMessageError(
      L['ui.date_input.parsing_dependency'],
      t(L['ui.date_input.parsing_dependency']),
    );
  }

  // Use chrono-node to parse natural language dates
  const results = chrono.parse(text);

  if (results.length === 0) {
    throw new FieldMessageError(
      L['ui.localized.date_time_input.could_not_parse_date_from_speech'],
      t(L['ui.localized.date_time_input.could_not_parse_date_from_speech']),
    );
  }

  const parsed = results[0].start.date();

  if (Number.isNaN(parsed.getTime())) {
    throw new FieldMessageError(
      L['ui.localized.date_time_input.invalid_date'],
      t(L['ui.localized.date_time_input.invalid_date']),
    );
  }

  // Format as local date (not UTC) to avoid day-off-by-one issues
  const year = parsed.getFullYear();
  const month = String(parsed.getMonth() + 1).padStart(2, '0');
  const day = String(parsed.getDate()).padStart(2, '0');

  if (includeTime) {
    const hours = String(parsed.getHours()).padStart(2, '0');
    const minutes = String(parsed.getMinutes()).padStart(2, '0');
    return `${year}-${month}-${day}T${hours}:${minutes}`;
  } else {
    return `${year}-${month}-${day}`;
  }
}

// No live transcript - just show "Recording..." to avoid state pollution
// The full audio will be processed by STT after recording stops

async function startHoldRecording() {
  if (!isSmrt || disabled || isParsing) return;

  parseError = null;
  recordingStartTime = Date.now();
  isHolding = true;

  // Guard STT init / mic acquisition so a rejection can't leave the field
  // wedged in a permanent "Recording..." state with no visible error (C2).
  try {
    // Initialize STT with Whisper v2 for speed + accuracy
    if (!stt.isReady || stt.adapterType !== 'whisper-wasm') {
      await stt.initialize({ type: 'whisper-wasm' });
    }
    // Use continuous mode to capture all speech while holding
    await stt.start({ continuous: true, interimResults: false });
  } catch (err) {
    isHolding = false;
    parseError = captureFieldError(
      err,
      t,
      L['ui.localized.date_time_input.could_not_start_voice_input'],
    );
    logger.error('DateTimeInput: failed to start voice recording', {
      field: name,
      error: err,
    });
  }
}

async function stopHoldRecording() {
  if (!isHolding) return;

  // Calculate hold duration
  const holdDuration = Date.now() - recordingStartTime;

  isHolding = false;
  await stt.stop();

  // Check minimum hold time - ignore quick clicks
  if (holdDuration < MIN_HOLD_TIME) {
    return;
  }

  // Wait for STT to fully stop processing (isListening becomes false when onend fires)
  // This is more reliable than a fixed timeout
  const maxWait = 3000; // 3 seconds max wait
  const startWait = Date.now();
  while (stt.isListening && Date.now() - startWait < maxWait) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  // Additional small delay to ensure lastResult is updated
  await new Promise((resolve) => setTimeout(resolve, 100));

  // Get the final transcript
  const finalTranscript = stt.lastResult?.trim() || '';

  if (!finalTranscript || finalTranscript.length < MIN_TRANSCRIPT_LENGTH) {
    parseError = () =>
      t(
        L[
          'ui.localized.date_time_input.no_speech_detected_hold_longer_and_speak_clearly'
        ],
      );
    return;
  }

  // Parse the spoken text using chrono-node
  isParsing = true;
  parseError = null;

  try {
    const isoDate = await parseNaturalLanguage(finalTranscript);
    updateValue(isoDate);
  } catch (err) {
    parseError = captureFieldError(
      err,
      t,
      L['ui.localized.date_time_input.failed_to_parse_date'],
    );
  } finally {
    isParsing = false;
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

function handleMicMouseDown(e: MouseEvent) {
  e.stopPropagation();
  if (e.button !== 0) return;
  startHoldRecording();
}

function handleMicTouchStart(e: TouchEvent) {
  e.stopPropagation();
  e.preventDefault();
  startHoldRecording();
}

// Keyboard activation for the mic (WCAG 2.1.1): Enter/Space toggles recording.
// In SMRT mode the text field is read-only, so this is the only keyboard path
// to enter a value — it must not be removed.
function handleMicKeydown(e: KeyboardEvent) {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  e.preventDefault();
  e.stopPropagation();
  if (isHolding) {
    stopHoldRecording();
  } else {
    startHoldRecording();
  }
}

function handleNativeChange(e: Event) {
  const target = e.target as HTMLInputElement;
  updateValue(target.value);
}
const localizedPlaceholder = $derived(
  placeholder ??
    (includeTime
      ? t(L['ui.localized.date_time_input.e_g_next_tuesday_at_3pm'])
      : t(L['ui.localized.date_time_input.e_g_march_15_1990'])),
);
</script>

<div class="smrt-date-time-input__root" class:smrt-date-time-input__listening={isHolding} class:smrt-date-time-input__parsing={isParsing} data-smrt-field-owner={uid} data-smrt-component="DateTimeInput">
  {#if label}
    <FieldLabel id={labelId} for={name} {label} {required} />
  {/if}

  <div class="smrt-date-time-input__input-wrapper" data-smrt-part="field">
    {#if isSmrt}
      <!-- Submit the bound value while the voice control displays a localized caption. -->
      <input type="hidden" {name} {value} disabled={disabled || isParsing} />
      <input
        bind:this={inputEl}
        id={name}
        aria-labelledby={label ? labelId : undefined}
        type="text"
        placeholder={localizedPlaceholder}
        value={displayValue}
        disabled={disabled || isParsing}
        {required}
        class="smrt-date-time-input__input smrt-date-time-input__mode"
        data-smrt-part="input"
        aria-invalid={parseError ? 'true' : undefined}
        aria-describedby={parseError ? `${name}-error` : undefined}
        readonly
        onmousedown={handleMouseDown}
        onmouseup={handleMouseUp}
        onmouseleave={handleMouseLeave}
        ontouchstart={handleTouchStart}
        ontouchend={handleTouchEnd}
      />

      <button
        type="button"
        class="smrt-date-time-input__mic-btn"
        class:smrt-date-time-input__active={isHolding}
        data-smrt-part="trigger"
        disabled={disabled || isParsing}
        onclick={handleMicClick}
        onkeydown={handleMicKeydown}
        onmousedown={handleMicMouseDown}
        onmouseup={handleMouseUp}
        onmouseleave={handleMouseLeave}
        ontouchstart={handleMicTouchStart}
        ontouchend={handleTouchEnd}
        aria-label={t(M['ui.date_time_input.mic_aria_label'])}
      >
        {#if isParsing}
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            class="smrt-date-time-input__spinner"
            data-smrt-part="spinner"
          >
            <circle cx="12" cy="12" r="10" stroke-dasharray="32" stroke-dashoffset="12"/>
          </svg>
        {:else}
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
        {/if}
      </button>
    {:else}
      <!-- In default mode: native datetime picker -->
      <input
        bind:this={inputEl}
        id={name}
        aria-labelledby={label ? labelId : undefined}
        name={name}
        type={includeTime ? 'datetime-local' : 'date'}
        value={value}
        {disabled}
        {required}
        class="smrt-date-time-input__input"
        data-smrt-part="input"
        aria-invalid={parseError ? 'true' : undefined}
        aria-describedby={parseError ? `${name}-error` : undefined}
        onchange={handleNativeChange}
      />
    {/if}
  </div>

  {#if isHolding}
    <div class="smrt-date-time-input__listening-indicator" data-smrt-part="status">{t(L["ui.localized.date_time_input.recording"])}</div>
  {:else if isParsing}
    <div class="smrt-date-time-input__parsing-indicator" data-smrt-part="status">{t(M['ui.date_time_input.parsing'])}</div>
  {:else if parseError}
    <div id={`${name}-error`} class="smrt-date-time-input__error-indicator" data-smrt-part="error" role="alert">{visibleError}</div>
  {/if}
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-date-time-input__root {
    display: flex;
    flex-direction: column;
    width: 100%;
    min-width: 0;
    gap: var(--smrt-spacing-1);
    position: relative;
  }
  .smrt-date-time-input__input-wrapper {
    display: flex;
    position: relative;
  }
  .smrt-date-time-input__input {
    flex: 1;
    box-sizing: border-box;
    min-width: 0;
    width: 100%;
    padding: var(--smrt-spacing-2) var(--smrt-spacing-3);
  }
  .smrt-date-time-input__input.smrt-date-time-input__mode {
    padding-right: var(--smrt-spacing-11);
    cursor: pointer;
  }
  .smrt-date-time-input__input:disabled {
    cursor: not-allowed;
  }
  .smrt-date-time-input__mic-btn {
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
  .smrt-date-time-input__mic-btn:disabled {
    cursor: not-allowed;
  }
  .smrt-date-time-input__listening-indicator {
    margin-top: var(--smrt-spacing-1);
  }
  .smrt-date-time-input__parsing-indicator {
    margin-top: var(--smrt-spacing-1);
  }
  .smrt-date-time-input__error-indicator {
    margin-top: var(--smrt-spacing-1);
  }
}

@layer smrt.theme {
  .smrt-date-time-input__input {
    font-size: var(--smrt-typography-body-large-size, 1rem);
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-small);
    background: var(--smrt-color-surface);
    transition: all var(--smrt-duration-short2, 150ms) var(--smrt-easing-standard, ease);
  }
  .smrt-date-time-input__input:focus {
    outline: none;
    border-color: var(--smrt-color-primary);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--smrt-color-primary) 10%, transparent);
  }
  .smrt-date-time-input__input:disabled {
    background: var(--smrt-color-surface-container-high);
  }
  .smrt-date-time-input__root.smrt-date-time-input__listening .smrt-date-time-input__input {
    border-color: var(--smrt-color-success);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--smrt-color-success) 30%, transparent);
    animation: pulse-green 1.5s var(--smrt-easing-standard, ease-in-out) infinite;
  }
  .smrt-date-time-input__root.smrt-date-time-input__parsing .smrt-date-time-input__input {
    border-color: var(--smrt-color-warning);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--smrt-color-warning) 20%, transparent);
  }
  @keyframes pulse-green {
    0%, 100% {
      box-shadow: 0 0 0 3px color-mix(in srgb, var(--smrt-color-success) 30%, transparent);
    }
    50% {
      box-shadow: 0 0 0 6px color-mix(in srgb, var(--smrt-color-success) 15%, transparent);
    }
  }
  .smrt-date-time-input__mic-btn {
    background: transparent;
    border: none;
    border-radius: var(--smrt-radius-sm);
    color: var(--smrt-color-on-surface-variant);
    transition: all var(--smrt-duration-short2, 150ms) var(--smrt-easing-standard, ease);
  }
  .smrt-date-time-input__mic-btn:hover {
    background: var(--smrt-color-surface-container);
    color: var(--smrt-color-on-surface);
  }
  .smrt-date-time-input__mic-btn.smrt-date-time-input__active {
    background: var(--smrt-color-primary);
    color: var(--smrt-color-on-primary, white);
  }
  .smrt-date-time-input__mic-btn:disabled {
    opacity: 0.5;
  }
  .smrt-date-time-input__spinner {
    animation: spin 1s linear infinite;
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .smrt-date-time-input__spinner {
      animation: none;
    }
  }
  .smrt-date-time-input__listening-indicator {
    font-size: var(--smrt-typography-body-small-size, 0.75rem);
    color: var(--smrt-color-primary);
  }
  .smrt-date-time-input__parsing-indicator {
    font-size: var(--smrt-typography-body-small-size, 0.75rem);
    color: var(--smrt-color-secondary);
  }
  .smrt-date-time-input__error-indicator {
    font-size: var(--smrt-typography-body-small-size, 0.75rem);
    color: var(--smrt-color-error);
  }
}

</style>
