<script lang="ts">
import { Button, Card } from '@happyvertical/smrt-ui';
import { Icon } from '@happyvertical/smrt-ui/display';
import { Alert } from '@happyvertical/smrt-ui/feedback';
import { useI18n as useShellI18n } from '@happyvertical/smrt-ui/i18n';
import TemplatePicker from '#lib/components/TemplatePicker.svelte';
import { addTemplate } from '#lib/ui/add-template.js';
import { createLocalizedChanges } from '#lib/ui/changes.js';
import { goto, invalidateAll } from '$app/navigation';
import { M as ShellM } from '../../i18n/messages.js';
import type { PageProps } from './$types';

let { data }: PageProps = $props();
const shellI18n = useShellI18n();
const shellT = shellI18n.t;
const { changesApi } = $derived(
  createLocalizedChanges(shellT, shellI18n.locale),
);
let selected = $state<string | null>(null);
let busy = $state(false);
let error = $state('');

async function add(id: string) {
  if (busy) return;
  busy = true;
  error = '';
  try {
    await addTemplate(id, changesApi);
    await invalidateAll();
    await goto('/');
  } catch (e) {
    error =
      e instanceof Error && e.message
        ? e.message
        : shellT(ShellM['app_shell.welcome.template_failed']);
  } finally {
    busy = false;
  }
}
</script>

<svelte:head><title>{shellT(ShellM['app_shell.templates.title'])}</title></svelte:head>

<div class="smrt-app-shell__page">
  <h1>{shellT(ShellM['app_shell.templates.title'])}</h1>
  <p>{shellT(ShellM['app_shell.templates.intro'])}</p>
  <Card as="section" padding="sm">
    <TemplatePicker templates={data.templates} bind:selected {busy} onadd={add} />
  </Card>
  {#if selected}
    <p>
      <Button type="button" variant="secondary" onclick={() => (selected = null)} disabled={busy}><Icon name="chevron-left" size="1em" /> {shellT(ShellM['app_shell.page.back'])}</Button>
    </p>
  {/if}
  <Alert variant="error" class="smrt-app-shell__notice" hidden={!error}>{error}</Alert>
</div>
