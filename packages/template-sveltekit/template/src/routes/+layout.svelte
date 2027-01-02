<script lang="ts">
import { AppShell } from '@happyvertical/smrt-svelte/app';
import type { ShellNavItem } from '@happyvertical/smrt-svelte/workspace';
import { getRegisteredDefault } from '@happyvertical/smrt-ui/i18n';
import { webMcpToolDefinitions } from '@happyvertical/smrt-virt-web';
import { applicationNavigation, applicationTitle } from '#lib/application.js';
import LanguageLayout from '#lib/i18n/LanguageLayout.svelte';
import LanguageSwitcher from '#lib/i18n/LanguageSwitcher.svelte';
import { signOut } from '#lib/sign-out.js';
import { page } from '$app/state';
import { M } from '../lib/i18n/surface.js';
import type { LayoutProps } from './$types';

let { data, children }: LayoutProps = $props();

// Add application routes here. Generated REST routes live under /api and do
// not automatically imply a human-facing page.
const nav: ShellNavItem[] = $derived([
  ...applicationNavigation,
  {
    href: '/settings',
    label: data.i18n.messages['app.nav.settings'],
    icon: 'settings',
    description: data.i18n.messages['app.nav.settingsDescription'],
  },
]);

// Generated read-only WebMCP tools, only in browsers that expose WebMCP.
const webmcp = $derived(
  typeof document !== 'undefined' && 'modelContext' in document
    ? {
        definitions: webMcpToolDefinitions,
        basePath: '/api',
        effects: ['read'] as const,
      }
    : false,
);
</script>

<LanguageLayout snapshot={data.i18n} direction={data.direction}>
<AppShell
  title={applicationTitle ?? data.i18n.messages[M['template_sveltekit.brand.application_title']] ?? getRegisteredDefault(M['template_sveltekit.brand.application_title'])}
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
</LanguageLayout>
