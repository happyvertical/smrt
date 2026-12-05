<script lang="ts">
import type { I18nSnapshot } from '@happyvertical/smrt-ui/i18n';
import AppShell from '../AppShell.svelte';
import AppShellI18nStock from './app-shell-i18n-stock.svelte';
export function changeSnapshot(next: I18nSnapshot) {
  snapshot = next;
}
let { snapshot }: { snapshot: I18nSnapshot } = $props();
</script>
<AppShell i18n={snapshot} title="Starter" webmcp={false} config={{ left: { initial: 'expanded' } }} nav={[{ href: '/settings', label: snapshot.messages['app.nav.settings'], icon: 'settings' }]}>
  <AppShellI18nStock />
</AppShell>
