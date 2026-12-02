<script lang="ts">
import type { I18nSnapshot } from '@happyvertical/smrt-ui/i18n';
import type { InferenceBackend } from '@happyvertical/smrt-web/ai';
import ModelStatusControl from '../../browser-ai/svelte/components/ModelStatusControl.svelte';
import AppShell from '../../components/app/AppShell.svelte';
import Provider from '../../Provider.svelte';

let {
  snapshot,
  override,
}: { snapshot: I18nSnapshot; override?: I18nSnapshot } = $props();
export function changeSnapshot(next: I18nSnapshot) {
  snapshot = next;
}
export function overrideSnapshot(next: I18nSnapshot | undefined) {
  override = next;
}
const backend = { status: 'idle', load: async () => {} } as InferenceBackend;
</script>
<Provider i18n={snapshot} webmcp={false}>
  <AppShell title="Nested" webmcp={false} nav={[{href: "/",label: "Host home"}]} config={{left:{initial: "expanded"}}}>
    <Provider i18n={override} webmcp={false}>
      <ModelStatusControl {backend} />
    </Provider>
  </AppShell>
</Provider>
