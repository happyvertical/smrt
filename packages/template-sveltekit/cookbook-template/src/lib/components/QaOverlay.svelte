<script lang="ts">
import { Button } from '@happyvertical/smrt-ui/ui';
import { onMount, tick } from 'svelte';
import { page } from '$app/state';

interface Build {
  revision: string | null;
  version: string | null;
  fingerprint: string | null;
}
interface Marker {
  build: Build;
  id: string;
  at: string;
  view: string;
  note: string;
  area: string;
}
interface Report {
  build: Build;
  enabled: boolean;
  sessionId: string | null;
  startedAt: string | null;
  markers: Marker[];
}
let report = $state<Report | null>(null);
let open = $state(false);
let busy = $state(false);
let message = $state('');
let note = $state('bookmark');
let area = $state('page');
let overlay = $state<HTMLElement>();
let previousFocus: HTMLElement | null = null;

// The shell's main pane isolates its stacking context and can become inert.
// Keep the non-modal HUD under the themed shell, above edges/phone chrome,
// and retain the shell's occupied footer-track tokens.
function placeAboveChrome(node: HTMLElement) {
  const shell = node.closest('[data-smrt-component="AdminShell"]');
  if (!shell) return;
  shell.append(node);
  return { destroy: () => node.remove() };
}

function closeControls(restoreFocus = false) {
  open = false;
  message = '';
  if (restoreFocus && previousFocus?.isConnected) previousFocus.focus();
  previousFocus = null;
}

async function toggleControls(keyboard = false) {
  if (open) {
    closeControls(keyboard);
    return;
  }
  previousFocus =
    document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
  open = true;
  void update('state');
  if (keyboard) {
    await tick();
    if (open) overlay?.querySelector('button')?.focus();
  }
}
const notes = [
  'bookmark',
  'layout',
  'clipped-content',
  'overlapping-content',
  'missing-control',
  'navigation',
  'interaction',
  'unresponsive-control',
  'accessibility',
  'performance',
  'unexpected-result',
];
const areas = [
  'page',
  'header',
  'sidebar',
  'assistant',
  'dialog',
  'form',
  'table',
  'other',
];
// Categorize route templates; never read query strings, path values or DOM.
const view = $derived.by(() => {
  const route = page.route.id;
  if (route === '/') return 'home';
  if (route?.startsWith('/m/')) return 'records';
  const category = route?.split('/')[1];
  return [
    'settings',
    'onboarding',
    'workbook',
    'operations',
    'reports',
  ].includes(category ?? '')
    ? category
    : 'other';
});
$effect(() => {
  if (page.url.searchParams.get('qa') === '1') open = true;
});

async function update(action: string) {
  if (busy) return;
  busy = true;
  message = action === 'mark' ? 'Saving bookmark…' : '';
  try {
    const response = await fetch(
      '/api/cookbook/qa',
      action === 'state'
        ? { cache: 'no-store' }
        : {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(
              action === 'mark'
                ? { action, sessionId: report?.sessionId, view, note, area }
                : { action },
            ),
          },
    );
    if (!response.ok) {
      const failure = await response.json();
      if (failure.code === 'qa_session_inactive') {
        report = await (
          await fetch('/api/cookbook/qa', { cache: 'no-store' })
        ).json();
        throw new Error(
          'QA was changed in another window. Review the current session.',
        );
      }
      throw new Error(
        failure.code === 'report_full'
          ? 'The report has 100 bookmarks. Export or reset it before continuing.'
          : 'QA could not complete the request.',
      );
    }
    if (action === 'export') {
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = 'qa-report.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      message = 'Report downloaded.';
    } else {
      report = await response.json();
      if (action === 'mark') message = `Saved #${report?.markers.at(-1)?.id}`;
      else if (action === 'enable') message = 'QA capture enabled.';
      else if (action === 'disable')
        message = 'QA capture disabled. Report retained locally.';
      else if (action === 'delete') message = 'QA report deleted.';
      else if (action === 'reset') message = 'New QA session started.';
    }
  } catch (error) {
    message =
      error instanceof Error &&
      (error.message.startsWith('QA ') ||
        error.message.startsWith('The report '))
        ? error.message
        : 'QA request failed.';
  } finally {
    busy = false;
  }
}
onMount(() => {
  void update('state');
  const keydown = (event: KeyboardEvent) => {
    if (
      event.defaultPrevented ||
      event.repeat ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey
    )
      return;
    if (event.key === 'Escape' && open) {
      const inside = !!overlay?.contains(document.activeElement);
      if (inside) event.preventDefault();
      closeControls(inside);
    }
    if (event.key === 'F3') {
      event.preventDefault();
      void toggleControls(true);
    }
    if (event.key === 'F9' && report?.enabled) {
      event.preventDefault();
      void update('mark');
    }
  };
  const outsidePointer = (event: PointerEvent) => {
    if (
      open &&
      event.target instanceof Node &&
      !overlay?.contains(event.target)
    )
      closeControls();
  };
  window.addEventListener('keydown', keydown);
  window.addEventListener('pointerdown', outsidePointer);
  return () => {
    window.removeEventListener('keydown', keydown);
    window.removeEventListener('pointerdown', outsidePointer);
  };
});
</script>

{#if open || report?.enabled || message}
  <aside bind:this={overlay} use:placeAboveChrome class="qa-overlay" aria-label="Local QA">
    <div class="qa-row">
      <Button aria-expanded={open} onclick={() => toggleControls()}>{report?.enabled ? 'QA on (F3)' : 'QA off (F3)'}</Button>
      {#if report?.enabled}<Button disabled={busy} onclick={() => update('mark')}>Bookmark (F9)</Button>{/if}
      {#if message}<span role="status">{message}</span>{/if}
    </div>
    {#if report?.enabled && !open}
      <small>Session {report.sessionId?.slice(0, 8)} · {report.build.fingerprint ? 'Preview ' + report.build.fingerprint.slice(0, 12) : 'Revision ' + (report.build.revision?.slice(0, 10) ?? 'unavailable')}{#if report.markers.length} · #{report.markers.at(-1)?.id}{/if}</small>
    {/if}
    {#if open}
      <div class="qa-panel">
        <h2>Local QA</h2>
        <p>Save timestamped bookmarks with a page category and visual or interaction annotation. Reports stay on this device until you choose to export. No page content, screenshots, URLs or record data are collected.</p>
        <p>{report?.build.fingerprint ? 'Base revision' : 'Revision'} <code>{report?.build.revision ?? 'unavailable'}</code>{#if report?.build.version} · v{report.build.version}{/if}</p>
        {#if report?.build.fingerprint}<p>Preview fingerprint <code>{report.build.fingerprint}</code></p>{/if}
        <p>F3 opens or closes QA controls. F9 saves a bookmark when enabled. Use the session and marker IDs when describing an issue.</p>
        {#if report?.sessionId}<p>Session <code>{report.sessionId}</code></p>{/if}
        {#if report?.enabled}
          <div class="qa-row">
            <label>Issue <select bind:value={note}>{#each notes as value}<option {value}>{value.replaceAll('-', ' ')}</option>{/each}</select></label>
            <label>Area <select bind:value={area}>{#each areas as value}<option {value}>{value}</option>{/each}</select></label>
          </div>
        {/if}
        <div class="qa-row">
          {#if report?.enabled}
            <Button disabled={busy} onclick={() => update('disable')}>Disable</Button>
            <Button disabled={busy} onclick={() => {if (window.confirm('Replace the retained QA report and start a new session?')) void update('reset');}}>Reset</Button>
          {:else}
            <Button disabled={busy || !report} onclick={() => update('enable')}>Enable QA</Button>
          {/if}
          {#if report?.sessionId}
            <Button disabled={busy} onclick={() => update('export')}>Export JSON</Button>
          {/if}
          {#if report?.sessionId || !report}
            <Button disabled={busy} onclick={() => {if (window.confirm('Delete the retained QA report?')) void update('delete');}}>Delete report</Button>
          {/if}
          <Button onclick={() => closeControls(true)}>Close</Button>
        </div>
        {#if report?.markers.length}
          <h3>Bookmarks ({report.markers.length}/100)</h3>
          <ol>
            {#each [...report.markers].reverse() as marker (marker.id)}
              <li><strong>#{marker.id}</strong> · {marker.view} · {marker.note.replaceAll('-', ' ')} · {marker.area} <time datetime={marker.at}>{new Date(marker.at).toLocaleString()}</time>{#if marker.build.fingerprint}<small>Preview {marker.build.fingerprint.slice(0, 12)}</small>{:else if marker.build.revision}<small>Revision {marker.build.revision.slice(0, 12)}</small>{/if}</li>
            {/each}
          </ol>
        {/if}
      </div>
    {/if}
  </aside>
{/if}

<style>
  .qa-overlay {
    --qa-gap: var(--smrt-spacing-4, 1rem);
    --qa-footer: max(var(--smrt-admin-shell-phone-bar-track, 0px), env(safe-area-inset-bottom, 0px));
    position: fixed;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    inset-block-end: calc(var(--qa-gap) + var(--qa-footer));
    inset-inline-end: var(--qa-gap);
    z-index: var(--smrt-z-index-toast, 1000);
    max-inline-size: min(34rem, calc(100vw - 2 * var(--qa-gap)));
    max-block-size: calc(100vh - 2 * var(--qa-gap) - var(--qa-footer));
    max-block-size: calc(100dvh - 2 * var(--qa-gap) - var(--qa-footer) - env(safe-area-inset-top, 0px));
    color: var(--smrt-color-on-surface, CanvasText);
    background: var(--smrt-color-surface, Canvas);
    border: thin solid var(--smrt-color-outline, currentColor);
    border-radius: var(--smrt-radius-md, .5rem);
    padding: var(--smrt-spacing-3, .75rem);
    box-shadow: var(--smrt-shadow-lg, 0 4px 20px #0002);
  }
  .qa-row {
    display: flex;
    gap: var(--smrt-spacing-2, .5rem);
    align-items: center;
    flex-wrap: wrap;
  }
  .qa-panel {
    min-block-size: 0;
    max-block-size: min(65vh, 32rem);
    overflow: auto;
    overscroll-behavior: contain;
  }
  .qa-panel h2 { margin-block: .75rem .5rem; }
  .qa-panel p { overflow-wrap: anywhere; }
  .qa-panel label { display: grid; gap: .25rem; }
  .qa-panel select {
    background: var(--smrt-color-surface, Canvas);
    color: var(--smrt-color-on-surface, CanvasText);
  }
  .qa-panel time { display: block; }
</style>
