<!--
  Registers an operation list as WebMCP tools while a screen is mounted and
  asks the person before a write. Secret inputs are shown redacted.
-->
<script lang="ts" generics="Name extends string">
import {
  createOperationWebMcpTools,
  OperationError,
} from '@happyvertical/smrt-core/operation-surface';
import { ConfirmDialog } from '@happyvertical/smrt-ui/feedback';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { onDestroy, untrack } from 'svelte';
import { M } from '../../i18n/strings.recipe-settings.js';
import { useWebMcpTool } from '../../web/webmcp.svelte.js';
import { useToolOwnership } from './tool-owner.svelte.js';
import type { OperationToolsProps } from './types.js';

const {
  group,
  operations,
  host,
  allowed,
  onagentwrite,
  confirmText,
}: OperationToolsProps<Name> = $props();
const { t } = useI18n();
const owns = useToolOwnership(untrack(() => group));

interface Waiting {
  operation: Name;
  input: Record<string, unknown>;
  settle: (allowed: boolean) => void;
}
// One question to the person at a time; the rest wait their turn.
let queue = $state.raw<Waiting[]>([]);
const asking = $derived(queue[0] ?? null);

function ask(
  request: { operation: Name; input: Record<string, unknown> },
  signal?: AbortSignal,
): Promise<boolean> {
  if (signal?.aborted) return Promise.resolve(false);
  return new Promise((resolve) => {
    const entry: Waiting = {
      ...request,
      settle: (allowed) => {
        signal?.removeEventListener('abort', cancel);
        queue = queue.filter((other) => other !== entry);
        resolve(allowed);
      },
    };
    const cancel = () => entry.settle(false);
    signal?.addEventListener('abort', cancel, { once: true });
    queue = [...queue, entry];
  });
}

onDestroy(() => {
  for (const entry of queue) entry.settle(false);
});

const definitions = untrack(() => operations);
const tools = createOperationWebMcpTools(definitions, {
  call: async (name, input) => {
    if (allowed && !allowed(name))
      throw new OperationError('forbidden', 'Forbidden');
    return host.call(name, input);
  },
  confirm: (request, signal) => {
    if (allowed && !allowed(request.operation)) return false;
    return host.confirmToolWrite
      ? host.confirmToolWrite(request)
      : ask(request, signal);
  },
  changed: (operation, result) => {
    host.onchange?.(operation, result);
    onagentwrite?.();
  },
});

// The Provider can further narrow effects; every allowed write is confirmed.
for (const [index, tool] of tools.entries()) {
  const name = definitions[index].name;
  useWebMcpTool(
    () =>
      owns() && host.agentTools !== false && (!allowed || allowed(name))
        ? tool
        : null,
    { effects: ['read', 'write', 'destructive'] },
  );
}
</script>

{#if asking}
  <ConfirmDialog
    open
    title={confirmText?.title ?? t(M['ui.recipe_settings.agent_title'])}
    confirmLabel={t(M['ui.recipe_settings.agent_allow'])}
    cancelLabel={t(M['ui.recipe_settings.agent_deny'])}
    onconfirm={() => asking.settle(true)}
    oncancel={() => asking.settle(false)}
  >
    {#snippet message()}
      <span class="smrt-operation-tools__request">
        <span>{confirmText?.message ?? t(M['ui.recipe_settings.agent_message'])}</span>
        <code>{asking.operation}</code>
        <code>{JSON.stringify(asking.input, null, 2)}</code>
      </span>
    {/snippet}
  </ConfirmDialog>
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-operation-tools__request {
    display: grid;
    gap: var(--smrt-spacing-2);
    max-height: 50vh;
    overflow: auto;
  }
  code {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
}
@layer smrt.theme {
  .smrt-operation-tools__request {
    text-align: start;
  }
}
</style>
