<script lang="ts">
import { Button } from '@happyvertical/smrt-ui';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { onDestroy, onMount } from 'svelte';
import { M } from '../../i18n/messages.js';
import {
  type HelpReply,
  type HelpTargetCatalog,
  MAX_HELP_QUESTION,
} from '../help.js';

const { t } = useI18n();
const id = $props.id();
let { selectTarget = false }: { selectTarget?: boolean } = $props();

const message = {
  'no-coverage': M['app_shell.help.no_coverage'],
  failed: M['app_shell.help.failed'],
  incomplete: M['app_shell.help.incomplete'],
  timeout: M['app_shell.help.timeout'],
  cancelled: M['app_shell.help.cancelled'],
  'browse-help': M['app_shell.help.browse_help'],
  'install-model': M['app_shell.help.install_model'],
  wait: M['app_shell.help.wait'],
  'enable-apple-intelligence': M['app_shell.help.enable_apple_intelligence'],
  'qualification-required': M['app_shell.help.qualification_required'],
};

let question = $state('');
let pending = $state<AbortController>();
let reply = $state<HelpReply>();
let catalog = $state<HelpTargetCatalog>();
let catalogFailed = $state(false);
let targetId = $state('');
const target = $derived(
  catalog?.targets.find((entry) => entry.id === targetId),
);
const canAsk = $derived(!selectTarget || target?.state === 'check-on-ask');

onMount(() => {
  if (!selectTarget) return;
  const controller = new AbortController();
  void (async () => {
    try {
      const response = await fetch('/api/shell/help/targets', {
        signal: controller.signal,
      });
      if (!response.ok) throw new Error('Local Help targets unavailable.');
      const data = (await response.json()) as HelpTargetCatalog;
      if (controller.signal.aborted) return;
      catalog = data;
      targetId = data.defaultTargetId ?? '';
    } catch {
      if (!controller.signal.aborted) catalogFailed = true;
    }
  })();
  return () => controller.abort();
});

function cancel() {
  pending?.abort();
  pending = undefined;
  reply = { status: 'cancelled' };
}

onDestroy(() => pending?.abort());

async function ask(event: SubmitEvent) {
  event.preventDefault();
  if (pending || !canAsk || !question.trim()) return;
  const controller = new AbortController();
  pending = controller;
  reply = undefined;
  try {
    const response = await fetch('/api/shell/help/ask', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ question, ...(selectTarget ? { targetId } : {}) }),
      signal: controller.signal,
    });
    if (!response.ok) throw new Error('Ask Help failed.');
    const data = (await response.json()) as HelpReply;
    if (pending === controller) reply = data;
  } catch {
    if (pending === controller) reply = { status: 'failed' };
  } finally {
    if (pending === controller) pending = undefined;
  }
}
</script>

<form class="smrt-ask-help__root" onsubmit={ask}>
  {#if selectTarget}
    {#if catalog}
      <label for={`${id}-target`}>{t(M['app_shell.help.model'])}</label>
      <select
        id={`${id}-target`}
        bind:value={targetId}
        disabled={!!pending}
        onchange={() => (reply = undefined)}
      >
        {#each catalog.targets as entry (entry.id)}
          <option value={entry.id} disabled={entry.state === 'unavailable'}>
            {entry.label}{entry.state === 'unavailable'
              ? ` · ${t(message[entry.action])}`
              : ''}
          </option>
        {/each}
      </select>
    {:else if catalogFailed}
      <p role="status">{t(M['app_shell.help.models_failed'])}</p>
    {:else}
      <p role="status">{t(M['app_shell.help.models_loading'])}</p>
    {/if}
  {/if}
  <label for={id}>{t(M['app_shell.help.question'])}</label>
  <div class="smrt-ask-help__controls">
    <input
      {id}
      required
      bind:value={question}
      maxlength={MAX_HELP_QUESTION}
      disabled={!!pending}
    />
    <Button type="submit" disabled={!!pending || !canAsk || !question.trim()}>
      {t(M['app_shell.help.ask'])}
    </Button>
    {#if pending}
      <Button variant="secondary" type="button" onclick={cancel}>
        {t(M['app_shell.help.cancel'])}
      </Button>
    {/if}
  </div>
  <div role="status">
    {#if pending}
      <p>{t(M['app_shell.help.searching'])}</p>
    {:else if reply?.status === 'answer'}
      <ul>
        {#each reply.excerpts as { heading, chapterTitle, quote, url }}
          <li>
            <blockquote>{quote}</blockquote>
            <a href={url}>{chapterTitle}{heading === chapterTitle ? '' : ` · ${heading}`}</a>
          </li>
        {/each}
      </ul>
    {:else if reply}
      <p>{t(message[reply.status === 'unavailable' ? reply.action : reply.status])}</p>
    {/if}
  </div>
</form>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .smrt-ask-help__root {
    display: grid;
    gap: var(--smrt-spacing-xs);
    margin-block-end: var(--smrt-spacing-xl);
    padding-block-end: var(--smrt-spacing-md);
  }
  .smrt-ask-help__controls {
    display: flex;
    flex-wrap: wrap;
    gap: var(--smrt-spacing-sm);
  }
  input {
    flex: 1 1 16rem;
    min-width: 0;
    box-sizing: border-box;
    padding: var(--smrt-spacing-sm);
  }
  select {
    max-inline-size: 100%;
    min-inline-size: 0;
    padding: var(--smrt-spacing-sm);
  }
  li + li {
    margin-block-start: var(--smrt-spacing-md);
  }
  blockquote {
    margin: 0;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
}

@layer smrt.theme {
  .smrt-ask-help__root {
    border-block-end: var(--smrt-hairline);
    border-block-end-color: var(--smrt-color-outline-variant);
  }
  input,
  select {
    font: inherit;
    color: inherit;
    background: var(--smrt-color-surface);
    border: var(--smrt-hairline);
    border-color: var(--smrt-color-outline);
    border-radius: var(--smrt-radius-sm);
  }
}
</style>
