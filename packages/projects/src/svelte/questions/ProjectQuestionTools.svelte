<!--
  ProjectQuestionTools: registers the WebMCP tools while a question screen is
  mounted and asks the person before a write. Draws nothing else.
-->
<script lang="ts">
import { useWebMcpTool } from '@happyvertical/smrt-svelte/web';
import { ConfirmDialog } from '@happyvertical/smrt-ui/feedback';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { onDestroy } from 'svelte';
import { externalQuestionChanges } from './changes.svelte.js';
import { useProjectQuestionsHost } from './host.js';
import { Q } from './strings.js';
import { useToolOwnership } from './tool-owner.svelte.js';
import { createProjectQuestionWebMcpTools } from './tools.js';
import type { ProjectQuestionsHost } from './types.js';

export interface Props {
  /** Overrides the context set by `setProjectQuestionsHost`. */
  host?: ProjectQuestionsHost;
}

const { host: hostProp }: Props = $props();
const { t } = useI18n();
const resolveHost = useProjectQuestionsHost(() => hostProp);
const owns = useToolOwnership();

interface Waiting {
  operation: string;
  input: Record<string, unknown>;
  settle: (allowed: boolean) => void;
}
// One question to the person at a time; the rest wait their turn.
let queue = $state.raw<Waiting[]>([]);
const asking = $derived(queue[0] ?? null);

function ask(
  request: { operation: string; input: Record<string, unknown> },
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

const tools = createProjectQuestionWebMcpTools({
  client: () => resolveHost()?.client,
  confirm: (request, signal) => {
    const own = resolveHost()?.confirmToolWrite;
    return own ? own(request) : ask(request, signal);
  },
  changed: (question, operation) => {
    resolveHost()?.onchange?.(question, operation);
    externalQuestionChanges.note();
  },
});

// A Provider's `webmcp.effects` policy narrows this; without one, reads and
// writes are both offered and every write is confirmed.
for (const tool of tools)
  useWebMcpTool(
    () => {
      const host = resolveHost();
      return owns() && host && host.agentTools !== false ? tool : null;
    },
    { effects: ['read', 'write'] },
  );
</script>

{#if asking}
  <ConfirmDialog
    open
    title={t(Q['projects.questions.agent_confirm_title'])}
    confirmLabel={t(Q['projects.questions.agent_confirm_allow'])}
    cancelLabel={t(Q['projects.questions.agent_confirm_deny'])}
    onconfirm={() => asking.settle(true)}
    oncancel={() => asking.settle(false)}
  >
    {#snippet message()}
      <span class="smrt-project-question-tools__request">
        <span>{t(Q['projects.questions.agent_confirm_message'])}</span>
        <code>{asking.operation}</code>
        <code>{JSON.stringify(asking.input, null, 2)}</code>
      </span>
    {/snippet}
  </ConfirmDialog>
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-project-question-tools__request {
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
  .smrt-project-question-tools__request {
    text-align: start;
  }
}
</style>
