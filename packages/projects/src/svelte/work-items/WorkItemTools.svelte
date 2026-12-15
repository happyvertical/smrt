<script lang="ts">
import { useWebMcpTool } from '@happyvertical/smrt-svelte/web';
import { onDestroy } from 'svelte';
import {
  WORK_ITEM_OPERATIONS,
  type WorkItemSurfaceClient,
} from '../../work-item-surface/operations.js';
import {
  type ConfirmWorkItemToolWrite,
  createWorkItemWebMcpTools,
} from './tools.js';

export interface Props {
  /** The mounted client the page tools use under the current session. */
  client: WorkItemSurfaceClient;
  /** Present a person with the operation and input and return true only on approval. */
  confirmWrite?: ConfirmWorkItemToolWrite;
  /** Runs after a tool completes a successful write so the host can refresh. */
  onchange?: () => void;
}

const { client, confirmWrite, onchange }: Props = $props();
let active = true;
onDestroy(() => {
  active = false;
});

const tools = $derived.by(() => {
  const boundClient = client;
  const ask = confirmWrite;
  const current = () =>
    active && client === boundClient && confirmWrite === ask;
  return createWorkItemWebMcpTools({
    client: () => {
      if (!current()) throw new Error('The work item view changed.');
      return boundClient;
    },
    confirmWrite: async (request, signal) => {
      if (!current() || !ask) return false;
      return (await ask(request, signal)) === true && current();
    },
    onChange: () => {
      if (current()) onchange?.();
    },
  });
});

for (const [index, operation] of Object.values(
  WORK_ITEM_OPERATIONS,
).entries()) {
  useWebMcpTool(
    () => (operation.effect === 'read' || confirmWrite ? tools[index] : null),
    { effects: ['read', 'write'] },
  );
}
</script>
