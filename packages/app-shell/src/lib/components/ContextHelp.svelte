<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { tick } from 'svelte';
import { M } from '../../i18n/messages.js';
import type { ContextHelpReply, HelpContext } from '../help.js';

let {
  context,
  manualAvailable,
  version,
}: {
  context: HelpContext;
  manualAvailable: boolean;
  version: number;
} = $props();

const { t } = useI18n();
const panelId = $props.id();
const viewMessage = {
  home: M['app_shell.help.context.home'],
  list: M['app_shell.help.context.list'],
  detail: M['app_shell.help.context.detail'],
  new: M['app_shell.help.context.new'],
  reports: M['app_shell.help.context.reports'],
  report: M['app_shell.help.context.report'],
};
const measureMessage = {
  count: M['app_shell.help.context.count'],
  countDistinct: M['app_shell.help.context.count_distinct'],
  sum: M['app_shell.help.context.sum'],
  avg: M['app_shell.help.context.average'],
  min: M['app_shell.help.context.minimum'],
  max: M['app_shell.help.context.maximum'],
};

let open = $state(false);
let heading: HTMLHeadingElement | undefined = $state();
let trigger: HTMLButtonElement | undefined;
let restore: HTMLElement | undefined;
let data = $state<ContextHelpReply>();
let failed = $state(false);
let focusCount = $state(0);

function clearHelp() {
  data = undefined;
  failed = false;
}

$effect(() => {
  // React to a new approved definition or a return from another window.
  void version;
  void focusCount;
  if (!open) return;
  const params = new URLSearchParams({ view: context.view });
  if ('name' in context) params.set('name', context.name);
  const controller = new AbortController();
  clearHelp();
  void (async () => {
    try {
      const response = await fetch(`/api/shell/help/context?${params}`, {
        signal: controller.signal,
      });
      if (!response.ok) throw new Error('Help unavailable');
      const reply = (await response.json()) as ContextHelpReply;
      if (!controller.signal.aborted) data = reply;
    } catch {
      if (!controller.signal.aborted) failed = true;
    }
  })();
  return () => controller.abort();
});

async function show(from: HTMLElement | undefined) {
  if (open) return;
  restore = from ?? trigger;
  open = true;
  await tick();
  heading?.focus();
}

function close() {
  if (!open) return;
  open = false;
  // Remove old context from memory immediately, before a subsequent open.
  clearHelp();
  if (restore?.isConnected) restore.focus();
}

function shortcuts(event: KeyboardEvent) {
  if (event.defaultPrevented || event.repeat) return;
  if (event.key === 'Escape' && open) {
    event.preventDefault();
    close();
    return;
  }
  if (
    event.key === 'F1' ||
    ((event.metaKey || event.ctrlKey) && event.key === '?')
  ) {
    event.preventDefault();
    if (open) heading?.focus();
    else
      void show(
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : undefined,
      );
  }
}
</script>

<svelte:window onkeydown={shortcuts} onfocus={() => { if (open) focusCount += 1; }} />

<div class="smrt-context-help__trigger">
  <button
    type="button"
    class="smrt-context-help__icon"
    aria-label={t(M['app_shell.help.context.open'])}
    title={t(M['app_shell.help.context.open'])}
    aria-expanded={open}
    aria-controls={panelId}
    aria-keyshortcuts="F1 Meta+? Control+?"
    bind:this={trigger}
    onclick={() => open ? close() : void show(trigger)}
  ><span aria-hidden="true">?</span></button>
</div>

<aside id={panelId} class="smrt-context-help__panel" aria-labelledby={`${panelId}-heading`} hidden={!open}>
  <header>
    <h2 id={`${panelId}-heading`} bind:this={heading} tabindex="-1">
      {t(M['app_shell.help.context.open'])}
    </h2>
    <button
      type="button"
      class="smrt-context-help__icon"
      aria-label={t(M['app_shell.help.context.close'])}
      title={t(M['app_shell.help.context.close'])}
      onclick={close}
    ><span aria-hidden="true">×</span></button>
  </header>
  {#if open}
  {@const chapter = data?.chapter}
  {#if chapter}
    {#if chapter.title}<h3>{chapter.title}</h3>{/if}
    <p>{t(viewMessage[chapter.view])}</p>
    {#if chapter.fields.length}
      <h3>{t(M['app_shell.help.context.fields'])}</h3>
      <ul>
        {#each chapter.fields as field}
          <li>
            {field.label}
            {#if field.calculated} · {t(M['app_shell.help.context.calculated'])}
            {:else if field.required && chapter.view === 'new'} · {t(M['app_shell.help.context.required'])}
            {/if}
            {#if field.currency} · {field.currency}{/if}
          </li>
        {/each}
      </ul>
    {/if}
    {#if chapter.tasks.length}
      <h3>{t(M['app_shell.help.context.tasks'])}</h3>
      <ul>
        {#each chapter.tasks as task}
          <li><a href={task.href}>{task.label}</a></li>
        {/each}
      </ul>
    {/if}
    {#if chapter.reports.length}
      <ul>
        {#each chapter.reports as report}
          <li><a href={report.href}>{report.label}</a></li>
        {/each}
      </ul>
    {/if}
    {#if chapter.report}
      <p>{t(M['app_shell.help.context.source'])} <a href={chapter.report.source.href}>{chapter.report.source.label}</a></p>
      {#if chapter.report.dimensions?.length}
        <h3>{t(M['app_shell.help.context.grouped'])}</h3>
        <ul>
          {#each chapter.report.dimensions as { field, bucket }}
            <li>{field}{#if bucket} · {t(M[`app_shell.help.context.bucket.${bucket}`])}{/if}</li>
          {/each}
        </ul>
      {/if}
      {#if chapter.report.measures?.length}
        <h3>{t(M['app_shell.help.context.summary'])}</h3>
        <ul>
          {#each chapter.report.measures as measure}
            <li>
              {t(measureMessage[measure.fn])}
              {#if measure.field} · {measure.field}{/if}
              {#if measure.currency} · {measure.currency}{/if}
            </li>
          {/each}
        </ul>
      {/if}
      {#if chapter.report.filtered}
        <p>{t(M['app_shell.help.context.filtered'])}</p>
      {/if}
    {/if}
  {:else}
    <p role="status">{t(failed || data
      ? M['app_shell.help.context.unavailable']
      : M['app_shell.help.context.loading'])}</p>
  {/if}
  {#if data?.manual?.label}
    <p><a href={data.manual.href}>{data.manual.label}</a></p>
  {/if}
  {#if manualAvailable}
    <p><a href="/help">{t(M['app_shell.help.context.full_manual'])}</a></p>
  {/if}
  {/if}
</aside>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .smrt-context-help__trigger {
    display: flex;
    justify-content: end;
    padding: var(--smrt-spacing-xs) var(--smrt-spacing-md) 0;
  }

  .smrt-context-help__panel {
    position: fixed;
    z-index: var(--smrt-z-index-popover, 1000);
    inset-block-start: calc(var(--context-help-top, 0px) + var(--smrt-spacing-md));
    inset-inline-end: var(--smrt-spacing-md);
    box-sizing: border-box;
    inline-size: min(25rem, calc(100vw - 2 * var(--smrt-spacing-md)));
    max-block-size: calc(
      100dvh - var(--context-help-top, 0px) - var(--context-help-bottom, 0px) -
        2 * var(--smrt-spacing-md)
    );
    overflow: auto;
    overflow-wrap: anywhere;
    padding: var(--smrt-spacing-md);
  }

  /* The phone chrome sits above the scrolling page in the shell. */
  :global(.smrt-admin-shell[data-viewport='phone']) .smrt-context-help__panel {
    --context-help-top: var(--smrt-admin-shell-phone-top-size);
    --context-help-bottom: var(--smrt-admin-shell-phone-bar-track);
  }

  .smrt-context-help__panel[hidden] { display: none; }

  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--smrt-spacing-md);
    margin-block-end: var(--smrt-spacing-sm);
  }

  h2 { margin: 0; font-size: var(--smrt-typography-title-medium-size); }
  h3 { font-size: var(--smrt-typography-title-small-size); }
  p, ul { margin-block: var(--smrt-spacing-sm); }
  ul { padding-inline-start: var(--smrt-spacing-lg); }
  li + li { margin-block-start: var(--smrt-spacing-xs); }

  .smrt-context-help__icon {
    display: grid;
    place-items: center;
    box-sizing: border-box;
    inline-size: 2.25rem;
    block-size: 2.25rem;
    flex: 0 0 auto;
    padding: 0;
    cursor: pointer;
  }
}

@layer smrt.theme {
  .smrt-context-help__panel {
    border: var(--smrt-hairline) solid var(--smrt-color-outline-variant);
    border-radius: var(--smrt-radius-lg);
    color: var(--smrt-color-on-surface);
    background: var(--smrt-color-surface);
    box-shadow: var(--smrt-elevation-3);
  }

  .smrt-context-help__icon {
    border: var(--smrt-hairline) solid var(--smrt-color-outline-variant);
    border-radius: var(--smrt-radius-full);
    background: var(--smrt-color-surface);
    color: var(--smrt-color-on-surface);
    font-weight: var(--smrt-typography-weight-semibold);
  }

  .smrt-context-help__icon:hover { background: var(--smrt-color-surface-container-high); }
  .smrt-context-help__icon:focus-visible {
    outline: var(--smrt-focus-ring-width) solid var(--smrt-focus-ring-color);
    outline-offset: var(--smrt-focus-ring-offset);
  }
  a { color: var(--smrt-app-shell-accent, var(--smrt-color-primary)); }
}
</style>
