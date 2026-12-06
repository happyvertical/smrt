<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { L } from '../../../svelte/strings.js';

const { t } = useI18n();

/**
 * AssistantDock width fixture (#3000).
 *
 * Mounts the real AssistantDock in fixed-width boxes that match a default
 * AdminShell right dock (250px), a portrait-tablet overlay (285px), and a
 * wide panel (800px). `e2e/assistant-dock-narrow.spec.ts` measures it.
 */

import { createDataSurfaceRegistry } from '@happyvertical/smrt-ui/data-surface';
import { ThemeProvider } from '@happyvertical/smrt-ui/themes';
import { page } from '$app/state';
import AssistantDock from '../../../svelte/components/assistant/AssistantDock.svelte';
import { createInMemoryAssistantTransport } from '../../../svelte/components/assistant/assistant-transport.js';

const docks = [250, 285, 800].map((width) => ({
  width,
  transport: createInMemoryAssistantTransport(),
  registry: createDataSurfaceRegistry(),
}));
</script>

<svelte:head>
  <title>{t(L['chat.page.assistantdock_width_fixture'])}</title>
</svelte:head>

<ThemeProvider colorScheme="light">
  {#each docks as dock (dock.width)}
    <div
      class="smrt-assistant-dock-narrow__dock-box"
      data-smrt-part="panel"
      data-width={dock.width}
      style:width="{dock.width}px"
      style:--smrt-font-family="Georgia, serif"
    >
      <AssistantDock
        transport={dock.transport}
        registry={dock.registry}
        threadList={page.url.searchParams.get('threadList') !== 'false'}
      />
    </div>
  {/each}
</ThemeProvider>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-assistant-dock-narrow__dock-box {
    height: 420px;
    margin: var(--smrt-spacing-2);
  }
}

@layer smrt.theme {
}

</style>
