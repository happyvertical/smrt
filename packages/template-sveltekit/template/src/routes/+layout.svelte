<script lang="ts">
  import { goto } from '$app/navigation';
  import { registerLocaleTool } from '$lib/i18n/locale-tool';
  import { page } from '$app/state';
  import { webMcpToolDefinitions } from '@happyvertical/smrt-virt-web';
  import { getRegisteredDefault } from '@happyvertical/smrt-ui/i18n';
  import { M } from '../lib/i18n/surface';
  import { AppShell } from '@happyvertical/smrt-svelte/app';
  import type { ShellNavItem } from '@happyvertical/smrt-svelte/workspace';
  import LanguageSwitcher from '$lib/i18n/LanguageSwitcher.svelte';
  import { signOut } from '$lib/sign-out';
  import type { LayoutProps } from './$types';

  let { data, children }: LayoutProps = $props();

  // Add application routes here. Generated REST routes live under /api and do
  // not automatically imply a human-facing page.
  const nav: ShellNavItem[] = $derived([
    { href: '/settings', label: data.i18n.messages['app.nav.settings'], icon: 'settings', description: data.i18n.messages['app.nav.settingsDescription'] },
  ]);

  $effect(() => {
    document.documentElement.lang = data.i18n.locale;
    document.documentElement.dir = data.direction;
  });

  $effect(() => {
    const dispose = registerLocaleTool(async (location) => {
      await goto(location, { invalidateAll: true });
    });
    return dispose;
  });

  // Generated read-only WebMCP tools, only in browsers that expose WebMCP.
  const webmcp = $derived(
    typeof document !== 'undefined' && 'modelContext' in document
      ? { definitions: webMcpToolDefinitions, basePath: '/api', effects: ['read'] as const }
      : false,
  );
</script>

<AppShell
  title={data.i18n.messages[M['template_sveltekit.brand.application_title']] ?? getRegisteredDefault(M['template_sveltekit.brand.application_title'])}
  i18n={data.i18n}
  {webmcp}
  {nav}
  currentHref={page.url.pathname}
  runtimeDiagnostics={data.session.authenticated}
  settingsHref="/settings"
  edgeToggles={{ left: true }}
  config={{ left: { initial: 'expanded' } }}
  user={data.session.user}
  onSignOut={signOut}
  phoneTabBar
  chrome={!page.route.id?.startsWith('/setup')}
>
  <LanguageSwitcher snapshot={data.i18n} enabledLocales={data.languageConfiguration.enabledLocales} />
  {@render children()}
</AppShell>
