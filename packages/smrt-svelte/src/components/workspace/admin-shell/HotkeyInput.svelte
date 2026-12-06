<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button } from '@happyvertical/smrt-ui/ui';
import { L } from '../../../i18n/strings.localization.js';
import { M } from '../../../i18n/strings.workspace.js';
import { formatHotkeyBinding } from './hotkeys.js';
import type { ShellHotkeyBinding } from './types.js';

interface Props {
  /** Current hotkey binding displayed in the button. */
  value?: ShellHotkeyBinding | null;
  /** Blocks keyboard input capture and disables the button. */
  disabled?: boolean;
  /** Other hotkey or action this binding conflicts with, shown as an error. */
  conflictsWith?: string | null;
  /** Called when user captures a new hotkey, or null if cleared. */
  oncapture?: (binding: ShellHotkeyBinding | null) => void;
}

let {
  value = null,
  disabled = false,
  conflictsWith = null,
  oncapture,
}: Props = $props();
const { t } = useI18n();

function handleKeydown(event: KeyboardEvent): void {
  if (disabled) return;
  // Let Tab move focus out of the capture control — swallowing it would trap
  // keyboard users on the button. (Tab therefore can't be bound as a hotkey.)
  if (event.key === 'Tab') return;
  event.preventDefault();
  if (event.key === 'Backspace' || event.key === 'Delete') {
    oncapture?.(null);
    return;
  }
  if (!event.code) return;
  oncapture?.({
    code: event.code,
    altKey: event.altKey || undefined,
    ctrlKey: event.ctrlKey || undefined,
    metaKey: event.metaKey || undefined,
    shiftKey: event.shiftKey || undefined,
  });
}
</script>

<div class="smrt-hotkey-input" data-smrt-component="HotkeyInput">
  <Button
    variant="secondary"
    size="sm"
    {disabled}
    onkeydown={handleKeydown}
    title={t(M['ui.hotkey_input.capture_title'])}
  >
    {value ? formatHotkeyBinding(value) : t(L['ui.hotkey_input.off'])}
  </Button>
  {#if conflictsWith}
    <span class="smrt-hotkey-input__conflict" data-smrt-part="error">
      {t(M['ui.hotkey_input.conflicts_with'])} {conflictsWith}
    </span>
  {/if}
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .smrt-hotkey-input {
    display: flex;
    align-items: center;
    gap: var(--smrt-spacing-2);
    min-width: 0;
  }
  .smrt-hotkey-input__conflict {
    overflow-wrap: anywhere;
  }
}

@layer smrt.theme {
  .smrt-hotkey-input__conflict {
    color: var(--smrt-color-error);
    font-size: var(--smrt-typography-body-small-size);
  }
}
</style>
