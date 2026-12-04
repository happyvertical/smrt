<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { L } from '../../../svelte/strings.js';

const i18n = useI18n();
const { t } = i18n;
const suggestedCommand = 'Mark order 2 shipped';
const orderInstruction = $derived(
  t(L['chat.preview.order_instruction'], { command: '\uFFFC' }).split('\uFFFC'),
);

/**
 * AssistantDock demo (#2904).
 *
 * Composes the same primitives `AssistantDock.svelte` composes internally
 * (`createAssistantDockController`, `AssistantThreadList`, `AssistantComposer`,
 * `ToolCallDisplay`), plus a tiny demo "orders" data surface and a canned
 * reply script, so the full send -> propose action -> preview -> confirm ->
 * apply -> row-mutation loop is visible without a real backend. This is a
 * demo composition, not a claim that AssistantDock itself parses assistant
 * replies into action proposals (it doesn't — see docs/assistant-dock.md
 * "Gaps"); the trigger phrase below is matched in this page's own
 * `handleSend`, the same way a real host application's message-rendering
 * logic would recognize a proposed tool call and call
 * `controller.previewAction(...)`.
 */

import { MessageBubble } from '@happyvertical/smrt-ui/chat';
import {
  createDataSurfaceRegistry,
  type DataSurfaceIdentity,
  type DataSurfaceJsonValue,
  type DataSurfaceRegistryEvent,
  type DataSurfaceVisibleCommand,
} from '@happyvertical/smrt-ui/data-surface';
import { ThemeProvider } from '@happyvertical/smrt-ui/themes';
import ToolCallDisplay from '../../../svelte/components/agent/ToolCallDisplay.svelte';
import AssistantComposer from '../../../svelte/components/assistant/AssistantComposer.svelte';
import AssistantThreadList from '../../../svelte/components/assistant/AssistantThreadList.svelte';
import { toolCallStatusForAction } from '../../../svelte/components/assistant/action-status.js';
import {
  type AssistantAttachmentRef,
  createInMemoryAssistantTransport,
} from '../../../svelte/components/assistant/assistant-transport.js';
import { safeAttachmentHref } from '../../../svelte/components/assistant/attachment-href.js';
import { createAssistantDockController } from '../../../svelte/components/assistant/create-assistant-dock-controller.svelte.js';

interface DemoOrderRow {
  id: string;
  customer: string;
  status: 'pending' | 'shipped';
}

// --- Demo data surface: three orders, one "set-status" command -------------

let rows = $state<DemoOrderRow[]>([
  { id: 'order-1', customer: 'Ari Patel', status: 'pending' },
  { id: 'order-2', customer: 'Jun Kwon', status: 'pending' },
  { id: 'order-3', customer: 'Lee Novak', status: 'pending' },
]);
let revision = $state(1);

const identity: DataSurfaceIdentity = {
  surfaceId: 'demo-orders',
  kind: 'table',
  subject: { type: 'tenant', id: 'demo-tenant' },
};

const registry = createDataSurfaceRegistry();

function applySetStatus(command: DataSurfaceVisibleCommand) {
  const payload = command.payload as
    | { rowId?: string; status?: string }
    | undefined;
  const row = rows.find((r) => r.id === payload?.rowId);
  if (
    !row ||
    (payload?.status !== 'shipped' && payload?.status !== 'pending')
  ) {
    return { ok: false as const, reason: 'not_found' as const };
  }
  row.status = payload.status;
  revision += 1;
  return { ok: true as const };
}

registry.register({
  descriptor: {
    version: 1,
    identity,
    schemaVersion: 1,
    label: t(L['chat.page.orders']),
    rowKey: 'id',
    columns: [
      {
        id: 'id',
        label: t(L['chat.page.order']),
        capabilities: ['read', 'project'],
        role: 'row-key',
      },
      {
        id: 'customer',
        label: t(L['chat.page.customer']),
        capabilities: ['read', 'project'],
      },
      {
        id: 'status',
        label: t(L['chat.page.status']),
        capabilities: ['read', 'project'],
      },
    ],
    query: {
      modes: ['rows'],
      projectableColumnIds: ['id', 'customer', 'status'],
      searchableColumnIds: ['customer'],
      filterableColumnIds: ['status'],
      sortableColumnIds: ['id'],
    },
    actions: [
      {
        id: 'set-status',
        label: t(L['chat.page.set_status']),
        selectionScopes: ['explicit-ids'],
        requiresConfirmation: true,
      },
    ],
    controls: [
      {
        id: 'data-surface.action.set-status',
        label: t(L['chat.page.set_status']),
      },
    ],
    limits: { maxQueryRows: 50, maxQueryBytes: 100_000, maxSelectionSize: 10 },
  },
  getSnapshot: () => ({
    revision,
    state: { rows: rows.map((r) => ({ ...r })) },
  }),
  execute: async (command) => {
    // DataSurfaceCommandExecution is `{ ok: false } | undefined`: `undefined`
    // means success (the registry re-reads getSnapshot()'s bumped revision
    // itself); only a failure needs an explicit return.
    const outcome = applySetStatus(command);
    if (!outcome.ok) {
      return { ok: false as const, reason: outcome.reason };
    }
    return undefined;
  },
});

let registryEvents = $state<DataSurfaceRegistryEvent[]>([]);
registry.subscribe((event) => {
  registryEvents = [...registryEvents, event].slice(-10);
});

// --- Demo transport: canned reply for "mark order N shipped" ---------------

const transport = createInMemoryAssistantTransport({
  respond: (threadId, userMessage) => {
    const match = userMessage.content.match(/mark order (\d+) shipped/i);
    if (match) {
      return {
        id: `assistant-${Date.now()}`,
        threadId,
        content: `I can mark order ${match[1]} as shipped — review the proposed change below.`,
        role: 'assistant',
        createdAt: new Date(),
      };
    }
    return null;
  },
});

// --- Demo action client: preview never mutates, apply calls the surface ----

const actionClient = {
  async preview(request: {
    requestId: string;
    identity: DataSurfaceIdentity;
    actionId: string;
    payload?: DataSurfaceJsonValue;
  }) {
    return {
      version: 1 as const,
      requestId: request.requestId,
      identity: request.identity,
      actionId: request.actionId,
      phase: 'preview' as const,
      ok: true,
      confirmationToken: 'demo-token',
      details:
        request.payload &&
        typeof request.payload === 'object' &&
        !Array.isArray(request.payload)
          ? request.payload
          : undefined,
    };
  },
  async apply(request: {
    requestId: string;
    identity: DataSurfaceIdentity;
    actionId: string;
    payload?: DataSurfaceJsonValue;
  }) {
    const result = await registry.execute({
      version: 1,
      commandId: request.requestId,
      identity: request.identity,
      expectedRevision: revision,
      controlId: `data-surface.action.${request.actionId}`,
      payload: request.payload,
    });
    return {
      version: 1 as const,
      requestId: request.requestId,
      identity: request.identity,
      actionId: request.actionId,
      phase: 'apply' as const,
      ok: result.ok,
      reason: result.ok ? undefined : result.reason,
      details: result.ok
        ? { revision: result.revision ?? revision }
        : undefined,
    };
  },
};

const controller = createAssistantDockController({
  transport,
  registry,
  actionClient,
});

let ready = $state(false);
$effect(() => {
  // Cycle-2 third final sweep: this IIFE is not awaited by the effect body,
  // so a rejecting createThread/openThread previously escaped as an
  // unhandled rejection (the same shape fixed everywhere else in this demo
  // and in AssistantDock.svelte itself). loadThreads()/openThread() already
  // catch internally; only createThread can still reject.
  (async () => {
    try {
      await controller.loadThreads();
      const thread =
        controller.threads[0] ??
        (await controller.createThread(t(L['chat.page.order_support'])));
      await controller.openThread(thread.id);
    } catch {
      // Already recorded on controller.error.
    } finally {
      ready = true;
    }
  })();
  controller.startPolling();
  return () => controller.dispose();
});

async function handleSend(
  content: string,
  attachments: AssistantAttachmentRef[],
) {
  await controller.send(content, attachments);
  const match = content.match(/mark order (\d+) shipped/i);
  if (match) {
    const rowId = `order-${match[1]}`;
    await controller.previewAction({
      version: 1,
      requestId: `demo-${Date.now()}`,
      identity,
      actionId: 'set-status',
      phase: 'preview',
      selection: { scope: 'explicit-ids', rowIds: [rowId] },
      payload: { rowId, status: 'shipped' },
    });
  }
}

async function handleUpload(
  files: FileList,
): Promise<AssistantAttachmentRef[]> {
  // Cycle-2 third final: mirrors AssistantDock.svelte's handleUpload — the
  // composer's own catch needs the rejection, so this rethrows (never
  // returns [] on failure) after recording it on controller.error.
  try {
    const uploaded: AssistantAttachmentRef[] = [];
    for (const file of Array.from(files)) {
      uploaded.push(await transport.uploadAttachment(file));
    }
    controller.setError(null);
    return uploaded;
  } catch (error) {
    controller.setError(error instanceof Error ? error.message : String(error));
    throw error;
  }
}

async function handleConfirmAction(requestId: string) {
  await controller.applyAction(requestId);
}

// Cycle-3 second final finding 1: mirrors AssistantDock.svelte's own fix —
// message.attachments was populated by sendMessage/loadMessages but never
// rendered anywhere in this demo either.
function formatAttachmentSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024)
    return `${new Intl.NumberFormat(i18n.locale, { maximumFractionDigits: 1 }).format(bytes / 1024)} KB`;
  return `${new Intl.NumberFormat(i18n.locale, { maximumFractionDigits: 1 }).format(bytes / (1024 * 1024))} MB`;
}
</script>

<svelte:head>
  <title>{t(L['chat.page.assistantdock_demo'])}</title>
</svelte:head>

<ThemeProvider colorScheme="system" persist={true}>
  <div class="smrt-assistant-dock-preview__root" data-smrt-part="body">
    <header class="smrt-assistant-dock-preview__topbar" data-smrt-part="header">
      <div class="smrt-assistant-dock-preview__title-block" data-smrt-part="header">
        <h1>{t(L['chat.page.assistantdock_demo_2'])}</h1>
        <p>
          {#each orderInstruction as part, index}{part}{#if index < orderInstruction.length - 1}<code>{suggestedCommand}</code>{/if}{/each}
        </p>
      </div>
    </header>

    <main class="smrt-assistant-dock-preview__workspace" data-smrt-part="body">
      <section class="smrt-assistant-dock-preview__orders" data-smrt-part="panel">
        <h2>{t(L['chat.page.demo_orders_surface_revision'], { revision: revision })}</h2>
        <table>
          <thead>
            <tr>
              <th>{t(L['chat.page.order'])}</th>
              <th>{t(L['chat.page.customer'])}</th>
              <th>{t(L['chat.page.status'])}</th>
            </tr>
          </thead>
          <tbody>
            {#each rows as row (row.id)}
              <tr>
                <td>{row.id}</td>
                <td>{row.customer}</td>
                <td class={`smrt-assistant-dock-preview__status smrt-assistant-dock-preview__status-${row.status}`} data-smrt-part="cell">{row.status}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </section>

      <section class="smrt-assistant-dock-preview__dock" data-smrt-part="panel">
        {#if ready}
          <AssistantThreadList
            threads={controller.threads}
            activeThreadId={controller.activeThreadId}
            onselect={(threadId) => controller.openThread(threadId)}
            oncreate={async () => {
              // Cycle-2 third final sweep: AssistantThreadList calls
              // `oncreate` from an un-awaited onclick, so a rejecting
              // createThread previously escaped as an unhandled rejection
              // here too (mirrors AssistantDock.svelte's handleCreateThread
              // fix).
              try {
                const thread =
                  await controller.createThread(t(L['chat.page.new_conversation']));
                await controller.openThread(thread.id);
              } catch {
                // Already recorded on controller.error.
              }
            }}
          />

          {#if controller.surfaces.length === 0}
            <p>{t(L['chat.page.no_data_surfaces_mounted'])}</p>
          {/if}

          <div class="smrt-assistant-dock-preview__scroll" data-smrt-part="body">
            <ul class="smrt-assistant-dock-preview__messages" data-smrt-part="list">
              {#each controller.messages as message (message.id)}
                <li>
                  <MessageBubble
                    variant={message.role === 'system'
                      ? 'system'
                      : message.role === 'user'
                        ? 'default'
                        : 'agent'}
                    own={message.role === 'user'}
                  >
                    {#snippet children()}
                      <p class="smrt-assistant-dock-preview__message" data-smrt-part="message">{message.content}</p>
                      {#if message.attachments && message.attachments.length > 0}
                        <ul class="smrt-assistant-dock-preview__attachments" data-smrt-part="list" aria-label={t(L['chat.page.attachments'])}>
                          {#each message.attachments as attachment (attachment.id)}
                            {@const href = safeAttachmentHref(attachment.url)}
                            <li class="smrt-assistant-dock-preview__attachment" data-smrt-part="item">
                              {#if href}
                                <a {href} target="_blank" rel="noopener noreferrer">
                                  {attachment.name}
                                </a>
                              {:else}
                                <span>{attachment.name}</span>
                              {/if}
                              {#if attachment.size !== undefined}
                                <span class="smrt-assistant-dock-preview__attachment-size" data-smrt-part="meta">
                                  {formatAttachmentSize(attachment.size)}
                                </span>
                              {/if}
                            </li>
                          {/each}
                        </ul>
                      {/if}
                    {/snippet}
                  </MessageBubble>
                </li>
              {/each}
            </ul>

            {#if controller.actions.size > 0}
              <ul class="smrt-assistant-dock-preview__actions" data-smrt-part="actions">
                {#each [...controller.actions.entries()] as [requestId, action] (requestId)}
                  <li>
                    <ToolCallDisplay
                      toolCall={{
                        toolName: action.request.actionId,
                        toolCallId: requestId,
                        status: toolCallStatusForAction(action.status),
                        error: action.error,
                      }}
                      actionResult={action.applyResult ?? action.previewResult}
                      onconfirmaction={() => handleConfirmAction(requestId)}
                      onrejectaction={() => controller.rejectAction(requestId)}
                    />
                  </li>
                {/each}
              </ul>
            {/if}
          </div>

          <AssistantComposer
            onsend={handleSend}
            onupload={handleUpload}
            disabled={!controller.activeThreadId}
          />
        {:else}
          <p>{t(L['chat.page.loading'])}</p>
        {/if}
      </section>
    </main>
  </div>
</ThemeProvider>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-assistant-dock-preview__root {
    display: flex;
    flex-direction: column;
    height: 100vh;
    padding: var(--smrt-spacing-4, 1rem);
    box-sizing: border-box;
  }
  .smrt-assistant-dock-preview__workspace {
    display: flex;
    gap: var(--smrt-spacing-5, 1.5rem);
    flex: 1;
    min-height: 0;
  }
  .smrt-assistant-dock-preview__orders {
    flex: 1;
    min-width: 280px;
  }
  .smrt-assistant-dock-preview__dock {
    flex: 1;
    min-width: 320px;
    min-height: 0;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .smrt-assistant-dock-preview__dock > :global(*:first-child) {
    flex-shrink: 0;
  }
  .smrt-assistant-dock-preview__message {
    margin: 0;
    white-space: pre-wrap;
  }
  .smrt-assistant-dock-preview__attachments {
    list-style: none;
    margin: var(--smrt-spacing-2, 0.5rem) 0 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--smrt-spacing-1, 0.25rem);
  }
  .smrt-assistant-dock-preview__attachment {
    display: flex;
    align-items: baseline;
    gap: var(--smrt-spacing-1, 0.25rem);
  }
  table {
    width: 100%;
  }
  th,
  td {
    padding: var(--smrt-spacing-2, 0.35rem) var(--smrt-spacing-3, 0.5rem);
  }
  .smrt-assistant-dock-preview__scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: var(--smrt-spacing-3, 0.75rem);
    display: flex;
    flex-direction: column;
    gap: var(--smrt-spacing-3, 0.75rem);
  }
  .smrt-assistant-dock-preview__messages,
  .smrt-assistant-dock-preview__actions {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--smrt-spacing-2, 0.5rem);
  }
}

@layer smrt.theme {
  .smrt-assistant-dock-preview__root {
    font-family: var(--smrt-font-family, system-ui, sans-serif);
    background: var(--smrt-color-surface);
    color: var(--smrt-color-on-surface);
  }
  .smrt-assistant-dock-preview__dock {
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-medium);
  }
  .smrt-assistant-dock-preview__attachment {
    font: var(--smrt-typography-body-small-font, 0.8125rem/1.4 sans-serif);
  }
  .smrt-assistant-dock-preview__attachment-size {
    opacity: 0.75;
    font-size: var(--smrt-typography-label-small-size, 0.6875rem);
  }
  table {
    border-collapse: collapse;
    font: var(--smrt-typography-body-medium-font, 0.875rem/1.4 sans-serif);
  }
  th,
  td {
    text-align: left;
    border-bottom: var(--smrt-hairline);
  }
  .smrt-assistant-dock-preview__status-shipped {
    color: var(--smrt-color-success);
    font-weight: var(--smrt-typography-weight-semibold, 600);
  }
}

</style>
