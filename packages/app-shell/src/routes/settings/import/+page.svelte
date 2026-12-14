<script lang="ts">
import { useI18n as useShellI18n } from '@happyvertical/smrt-ui/i18n';
import { M as ShellM } from '../../../i18n/messages.js';
import { localizeStoredMessage } from '../../../i18n/stored.js';

const shellI18n = useShellI18n();
const shellT = shellI18n.t;

import { untrack } from 'svelte';
import type { PageProps } from './$types';

let { data }: PageProps = $props();
let maxCells = $state(untrack(() => data.maxCells));
let message = $state('');
let busy = $state(false);
async function save(event: SubmitEvent) {
  event.preventDefault();
  busy = true;
  message = '';
  try {
    const response = await fetch('/api/shell/import/settings', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ maxCells }),
    });
    const body = await response.json();
    message = response.ok
      ? ShellM['app_shell.page.import_limit_saved']
      : (body.error ?? ShellM['app_shell.page.the_setting_could_not_be_saved']);
  } catch {
    message =
      ShellM['app_shell.page.the_setting_could_not_be_saved_please_try_again'];
  } finally {
    busy = false;
  }
}
</script>
<svelte:head><title>{shellT(ShellM["app_shell.page.import_settings"])}</title></svelte:head>
<div class="smrt-app-shell__page" data-smrt-component="AppShellImportSettings">
  <header class="smrt-app-shell__head" data-smrt-part="header"><h1>{shellT(ShellM["app_shell.page.import_settings"])}</h1></header>
  {#if data.canRefresh}
    <p><a href="/settings/import/refresh">{shellT(ShellM['app_shell.workbook_refresh.title'])}</a></p>
  {/if}
  <form onsubmit={save} class="smrt-app-shell__card" data-smrt-part="panel">
    <label>{shellT(ShellM["app_shell.page.maximum_cells_in_a_workbook"])} <input type="number" min="1000" max="2000000" step="1" required bind:value={maxCells} /></label>
    <p>{shellT(ShellM["app_shell.page.a_cell_is_one_box_in_the_spreadsheet_the_default_is_250000_choose_a_whole_n"])}</p>
    <button class="smrt-app-shell__btn smrt-app-shell__btn-primary" disabled={busy}>{shellT(ShellM["app_shell.page.save_import_limit"])}</button>
    {#if message}<p role="status">{localizeStoredMessage(message,shellT)}</p>{/if}
  </form>
</div>
