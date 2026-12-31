<script lang="ts">
import '../../i18n/strings.foundation.js';
import { useI18n } from '../../i18n/use-i18n.js';

const { t } = useI18n();

/**
 * ConfirmDialog - Modal confirmation dialog
 * refactored for Material 3
 *
 * Provides a consistent confirmation dialog for destructive actions
 * or important decisions.
 *
 * Native showModal() puts confirmations above existing Modal/Drawer surfaces,
 * traps focus and makes the background inert. Escape is handled locally so
 * only the active confirmation requests cancellation.
 */
import { type Snippet, tick } from 'svelte';
import { ripple } from '../../actions/ripple.js';

/** Props for ConfirmDialog component */
export interface Props {
  /** Whether the dialog is open */
  open: boolean;
  /** Dialog title */
  title: string;
  /** Plain text or rich message snippet */
  message: string | Snippet;
  /** Confirm button label */
  confirmLabel?: string;
  /** Cancel button label */
  cancelLabel?: string;
  /** Use destructive (red) styling for confirm */
  destructive?: boolean;
  /** Show loading state on confirm */
  loading?: boolean;
  /**
   * Which button has focus when the dialog opens. `cancel` keeps a stray Enter
   * from confirming something the person did not start.
   */
  initialFocus?: 'confirm' | 'cancel';
  /** Called with the click (or key-press click) that confirmed. */
  onconfirm?: (event: MouseEvent) => void;
  /** Called when cancel is clicked or dialog closed */
  oncancel?: () => void;
}

const {
  open,
  title,
  message,
  confirmLabel: providedConfirmLabel,
  cancelLabel: providedCancelLabel,
  destructive = false,
  loading = false,
  initialFocus = 'confirm',
  onconfirm,
  oncancel,
}: Props = $props();

const confirmLabel = $derived(
  providedConfirmLabel ?? t('ui.confirm_dialog.confirm_label'),
);
const cancelLabel = $derived(
  providedCancelLabel ?? t('ui.confirm_dialog.cancel_label'),
);

const instanceId = $props.id();
let backdropEl = $state<HTMLDialogElement | null>(null);
let confirmBtnEl = $state<HTMLButtonElement | null>(null);
let cancelBtnEl = $state<HTMLButtonElement | null>(null);
// The element focused before the dialog opened, restored on close.
let previouslyFocused: HTMLElement | null = null;

function focusableEls(): HTMLElement[] {
  if (!backdropEl) return [];
  return Array.from(
    backdropEl.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  );
}

// Only a changed answer reopens the dialog, not every update of the expression
// behind `open`: reopening would move the person's focus.
const isOpen = $derived(open);

// Keep the parent's open prop authoritative; native cancellation requests it.
$effect(() => {
  const dialog = backdropEl;
  if (!isOpen || !dialog) return;
  previouslyFocused = document.activeElement as HTMLElement | null;
  dialog.showModal();
  void tick().then(() => {
    if (!dialog.open) return;
    // Read after the await, so a changed prop never reopens the dialog.
    const preferred = initialFocus === 'cancel' ? cancelBtnEl : confirmBtnEl;
    const target = preferred?.disabled
      ? (focusableEls()[0] ?? dialog)
      : preferred;
    target?.focus();
  });
  return () => {
    if (dialog.open) dialog.close();
    previouslyFocused?.focus();
    previouslyFocused = null;
  };
});

function handleCancel(event: Event) {
  event.preventDefault();
  event.stopPropagation();
  oncancel?.();
}

function handleBackdropClick(e: MouseEvent) {
  if (e.target === e.currentTarget) {
    oncancel?.();
  }
}

function handleKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    handleCancel(e);
    return;
  }
  if (e.key !== 'Tab') return;

  // Trap focus within the dialog so Tab can't escape to the page behind.
  const focusables = focusableEls();
  if (focusables.length === 0) {
    e.preventDefault();
    return;
  }
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  const active = document.activeElement;

  if (e.shiftKey) {
    if (active === first || !backdropEl?.contains(active)) {
      e.preventDefault();
      last.focus();
    }
  } else if (active === last || !backdropEl?.contains(active)) {
    e.preventDefault();
    first.focus();
  }
}
</script>

{#if open}
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <dialog
    bind:this={backdropEl}
    class="smrt-confirm-dialog__root"
    aria-modal="true"
    aria-labelledby={`${instanceId}-title`}
    aria-describedby={`${instanceId}-message`}
    tabindex="-1"
    onclick={handleBackdropClick}
    onkeydown={handleKeydown}
    oncancel={handleCancel} data-smrt-component="ConfirmDialog"
  >
    <div class="smrt-confirm-dialog__content" data-smrt-part="panel">
      <h2 id={`${instanceId}-title`} class="smrt-confirm-dialog__title" data-smrt-part="title">{title}</h2>
      <div id={`${instanceId}-message`} class="smrt-confirm-dialog__message" data-smrt-part="body">
        {#if typeof message === 'string'}
          {message}
        {:else}
          {@render message()}
        {/if}
      </div>

      <div class="smrt-confirm-dialog__actions" data-smrt-part="actions">
        <button
          bind:this={cancelBtnEl}
          type="button"
          class="smrt-confirm-dialog__button smrt-confirm-dialog__button--text"
          data-smrt-part="cancel"
          onclick={oncancel}
          disabled={loading}
          use:ripple
        >
          {cancelLabel}
        </button>
        <button
          bind:this={confirmBtnEl}
          type="button"
          class="smrt-confirm-dialog__button smrt-confirm-dialog__button--filled"
          class:smrt-confirm-dialog__button--destructive={destructive}
          data-smrt-part="confirm"
          onclick={onconfirm}
          disabled={loading}
          use:ripple
        >
          {#if loading}
            <span class="smrt-confirm-dialog__spinner" data-smrt-part="spinner"></span>
          {/if}
          {confirmLabel}
        </button>
      </div>
    </div>
  </dialog>
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-confirm-dialog__root {
    position: fixed;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    height: 100%;
    max-width: 100%;
    max-height: 100%;
    margin: 0;
    box-sizing: border-box;
    padding: 1rem;
  }
  .smrt-confirm-dialog__content {
    padding: var(--smrt-spacing-6);
    max-width: 400px;
    /* A long message scrolls, so the buttons always stay on screen, also on a
    page without a theme. */
    max-height: calc(100% - 2 * var(--smrt-spacing-6, 1.5rem));
    width: 100%;
    display: flex;
    flex-direction: column;
  }
  .smrt-confirm-dialog__title {
    flex-shrink: 0;
    margin: 0 0 var(--smrt-spacing-4);
    overflow-wrap: anywhere;
  }
  .smrt-confirm-dialog__message {
    min-height: 0;
    overflow-y: auto;
    /* Room for a focus ring inside the scroll area, without moving the text. */
    margin: calc(-1 * var(--smrt-spacing-1));
    margin-block-end: calc(var(--smrt-spacing-6) - var(--smrt-spacing-1));
    padding: var(--smrt-spacing-1);
  }
  .smrt-confirm-dialog__actions {
    flex-shrink: 0;
    display: flex;
    justify-content: flex-end;
    gap: var(--smrt-spacing-2);
  }
  .smrt-confirm-dialog__button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: var(--smrt-spacing-2);
    height: 40px;
    padding: 0 var(--smrt-spacing-6);
    cursor: pointer;
    position: relative;
    overflow: hidden;
  }
  .smrt-confirm-dialog__button:disabled {
    cursor: not-allowed;
  }
  .smrt-confirm-dialog__button--text {
    padding: 0 var(--smrt-spacing-3);
  }
  .smrt-confirm-dialog__spinner {
    width: 18px;
    height: 18px;
  }
}

@layer smrt.theme {
  .smrt-confirm-dialog__root {
    border: none;
    background: transparent;
  }
  .smrt-confirm-dialog__root::backdrop {
    background-color: var(--smrt-color-scrim, rgba(0, 0, 0, 0.4));
    -webkit-backdrop-filter: var(--smrt-backdrop-filter-disabled, var(--smrt-dialog-scrim-backdrop-filter));
    backdrop-filter: var(--smrt-backdrop-filter-disabled, var(--smrt-dialog-scrim-backdrop-filter));
  }
  .smrt-confirm-dialog__content {
    background-color: var(--smrt-fallback-floating-fill, var(--smrt-color-surface-container-high));
    border-radius: var(--smrt-radius-3xl);
    box-shadow: var(--smrt-elevation-3);
    animation: dialogEnter 300ms cubic-bezier(0.2, 0, 0, 1);
  }
  @keyframes dialogEnter {
    from {
      opacity: 0;
      transform: translateY(20px) scale(0.9);
    }
    to {
      opacity: 1;
      transform: translateY(0) scale(1);
    }
  }
  .smrt-confirm-dialog__title {
    font: var(--smrt-typography-headline-small-font);
    color: var(--smrt-color-on-surface);
  }
  .smrt-confirm-dialog__message {
    font: var(--smrt-typography-body-medium-font);
    color: var(--smrt-color-on-surface-variant);
    line-height: 1.5;
  }
  .smrt-confirm-dialog__button {
    font: var(--smrt-typography-label-large-font);
    font-weight: var(--smrt-typography-weight-medium, 500);
    border-radius: var(--smrt-radius-2xl);
    transition: all var(--smrt-duration-short3, 200ms) var(--smrt-easing-standard, ease);
    border: none;
  }
  .smrt-confirm-dialog__button:disabled {
    opacity: 0.38;
  }
  .smrt-confirm-dialog__button--text {
    background: transparent;
    color: var(--smrt-color-primary);
  }
  .smrt-confirm-dialog__button--text:hover:not(:disabled) {
    background-color: var(--smrt-fallback-floating-fill, var(--smrt-color-surface-container-highest));
  }
  .smrt-confirm-dialog__button--filled {
    background-color: var(--smrt-color-primary);
    color: var(--smrt-color-on-primary);
    box-shadow: var(--smrt-elevation-1);
  }
  .smrt-confirm-dialog__button--filled:hover:not(:disabled) {
    box-shadow: var(--smrt-elevation-2);
  }
  .smrt-confirm-dialog__button--filled.smrt-confirm-dialog__button--destructive {
    background-color: var(--smrt-color-error);
    color: var(--smrt-color-on-error);
  }
  .smrt-confirm-dialog__spinner {
    border: 2px solid transparent;
    border-top-color: currentColor;
    border-radius: var(--smrt-radius-full);
    animation: spin 0.8s linear infinite;
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .smrt-confirm-dialog__content {
      animation: none;
    }
    .smrt-confirm-dialog__spinner {
      animation: none;
    }
  }
}

</style>