<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { L } from '../../../svelte/strings.js';

const { t } = useI18n();

import { ThemeProvider } from '@happyvertical/smrt-ui/themes';
import { Button } from '@happyvertical/smrt-ui/ui';
import type { AssistantDockController } from '../../../svelte/components/assistant/create-assistant-dock-controller.svelte.js';
import FloatingAssistant from '../../../svelte/components/assistant/FloatingAssistant.svelte';
import { createFloatingFixture } from './fixture.js';

const fixture = createFloatingFixture();
let controller: AssistantDockController | undefined = $state();
let mounts = $state(0);
let expanded = $state(false);
let visible = $state(true);
let evidence = $state('');
function refreshEvidence() {
  evidence = JSON.stringify(fixture.evidence);
}
async function send(content: string) {
  await controller?.openThread('preview-thread');
  await controller?.send(content);
  refreshEvidence();
}
</script>

<svelte:head>
  <title>{t(L['chat.page.floating_assistant_preview'])}</title>
</svelte:head>

<ThemeProvider colorScheme="light">
  <main>
    <h1>{t(L['chat.page.floating_assistant'])}</h1>
    <p>
      {t(L['chat.page.this_mock_transport_uses_the_same_permanently_mounted_dock_as_production_co'])}
    </p>
    <Button onclick={() => void controller?.openThread('preview-thread')}>{t(L['chat.page.open_preview_conversation'])}</Button>
    <Button onclick={() => { visible = false; }}>{t(L['chat.page.hide_assistant'])}</Button>
    <Button onclick={() => { visible = true; }}>{t(L['chat.page.show_assistant'])}</Button>
    <Button onclick={() => void send('tool')}>{t(L['chat.page.request_tool'])}</Button>
    <Button onclick={() => void controller?.previewAction(fixture.proposal())}>{t(L['chat.page.preview_action'])}</Button>
    <Button onclick={() => { expanded = false; }}>{t(L['chat.page.host_closes_panel'])}</Button>
    <Button onclick={() => void send('choices')}>{t(L['chat.page.offer_choices'])}</Button>
    <Button onclick={() => void send('work')}>{t(L['chat.page.start_work'])}</Button>
    <Button onclick={() => controller?.setError(t(L['chat.page.preview_failure_remains_visible']))}>{t(L['chat.page.show_error'])}</Button>
    <Button onclick={refreshEvidence}>{t(L['chat.page.inspect_decisions'])}</Button>
    <output aria-label={t(L['chat.page.decision_evidence'])}>{evidence}</output>
    <output aria-label={t(L['chat.page.controller_mounts'])}>{mounts}</output>
  </main>
  <FloatingAssistant
    {...fixture}
    bind:expanded
    {visible}
    presentation="controls"
    contextMode="server"
    oncontroller={(owned) => { controller = owned; mounts += 1; }}
  />
</ThemeProvider>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  main {
    max-inline-size: 42rem;
    margin: 3rem auto;
    padding: 1rem;
  }
}

@layer smrt.theme {
  main {
    font-family: var(--smrt-font-family, system-ui, sans-serif);
  }
}

</style>
