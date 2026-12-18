<script module lang="ts">
export const CONTEXT_HELP_CONTROL = Symbol('context-help-control');

export interface ContextHelpControl {
  panelId: string;
  open: boolean;
  toggle: (trigger: HTMLButtonElement) => void;
}
</script>

<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { ShellIconButton } from '@happyvertical/smrt-svelte/workspace';
import { getContext } from 'svelte';
import { M } from '../../i18n/messages.js';

let { control }: { control?: ContextHelpControl } = $props();
const fromLayout = getContext<() => ContextHelpControl | undefined>(
  CONTEXT_HELP_CONTROL,
);
const current = $derived(control ?? fromLayout?.());
const { t } = useI18n();
</script>

{#if current}
  <ShellIconButton
    label={t(M['app_shell.help.context.open'])}
    aria-expanded={current.open}
    aria-controls={current.panelId}
    aria-keyshortcuts="F1 Meta+? Control+?"
    onclick={(event) => current?.toggle(event.currentTarget)}
  >
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
      <circle cx="12" cy="12" r="9" />
      <path d="M9.1 9a3 3 0 0 1 5.9.7c0 1.9-3 2.3-3 4M12 17h.01" />
    </svg>
  </ShellIconButton>
{/if}
