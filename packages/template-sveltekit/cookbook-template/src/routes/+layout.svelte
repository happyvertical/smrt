<script lang="ts">
import { accentStyleTag } from '@happyvertical/smrt-svelte/onboarding/product-accent';
import {createI18nContext,setI18nContext} from '@happyvertical/smrt-ui/i18n';
import { M as ShellM } from '../lib/i18n/cookbook.js';

import {localizeRecipeDefinition} from '@happyvertical/smrt-core/cookbook/engine';
import ApplicationShell from '#lib/ApplicationShell.svelte';
import QaOverlay from '#lib/components/QaOverlay.svelte';
import { CookbookApp } from '@happyvertical/smrt-svelte/cookbook';
import { createCookbookAssistant } from '@happyvertical/smrt-template-sveltekit/host/client';
import { signOut } from '@happyvertical/smrt-template-sveltekit/host/sveltekit-client';
import type { Cookbook } from '@happyvertical/smrt-types';
import { invalidateAll } from '$app/navigation';
import { page } from '$app/state';
import LanguageLayout from '#lib/i18n/LanguageLayout.svelte';
import { localDictationSource } from '#lib/local-dictation.js';
import type { LayoutProps } from './$types';

let { data, children }: LayoutProps = $props();
const shellI18n=setI18nContext(createI18nContext(data.i18n));
const shellT=shellI18n.t;
$effect(()=>{shellI18n.snapshot=data.i18n;document.documentElement.lang=data.i18n.locale;document.documentElement.dir=data.direction;});
const presentationCatalog=$derived(data.cookbookApp?{...data.cookbookApp.catalog,recipes:data.cookbookApp.catalog.recipes.map(recipe=>localizeRecipeDefinition(recipe,shellT))}:null);
const presentationCookbook = $derived(data.cookbookApp ? {
  ...data.cookbookApp.cookbook,
  theme: data.productTheme ? { preset: data.productTheme, ...data.cookbookApp.cookbook.theme } : data.cookbookApp.cookbook.theme,
} : null);
const assistantBase = createCookbookAssistant({ onchange: invalidateAll });
// The microphone exists only while recognition is on-device; see local-dictation.ts.
let dictation = $state.raw<Awaited<ReturnType<typeof localDictationSource>>>(null);
$effect(() => {
  const locale = data.i18n.locale;
  let current = true;
  const refresh = async () => {
    const next = await localDictationSource(locale);
    if (current) dictation = next;
  };
  void refresh();
  window.addEventListener('focus', refresh);
  return () => {
    current = false;
    dictation = null;
    window.removeEventListener('focus', refresh);
  };
});
const assistant = $derived({ ...assistantBase, introduction: data.assistantIntroduction, dictation });
async function saveEdits(next: Cookbook) {
  const response = await fetch('/api/cookbook/preferences', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(next),
  });
  if (!response.ok) throw new Error(shellT(ShellM["template_sveltekit.layout.could_not_save_your_layout_preferences"]));
}
</script>

<svelte:head>{@html accentStyleTag(data.accentCss)}</svelte:head>

<LanguageLayout snapshot={data.i18n} direction={data.direction}>
{#if data.cookbookApp}
  <CookbookApp
    i18n={data.i18n}
    cookbook={presentationCookbook!}
    catalog={presentationCatalog!}
    href={(path: string) => path.replace(/(.)\/$/, '$1')}
    title={data.cookbookApp.cookbook.name ?? shellT(ShellM["template_sveltekit.layout.my_app"])}
    shellComponent={ApplicationShell}
    currentHref={page.url.pathname}
    settingsHref="/settings"
    user={data.session.user}
    onSignOut={signOut}
    accountMenu={{
      theme: true,
      items: [
        ...(data.desktopSupportMenu && data.session.authenticated && !data.embed
        ? [{
          id: 'desktop-support',
          href: '/_desktop/support',
          label: shellT(ShellM['cookbook.desktop.report_problem']),
          reload: true,
        }]
        : []),
        ...(data.qaAvailable && !data.embed ? [{id: 'local-qa', href: '/settings?qa=1', label: 'Local QA (F3)'}] : []),
      ],
    }}
    edgeToggles={{ left: true }}
    config={{ left: { initial: 'expanded' } }}
    assistant={data.session.authenticated ? assistant : undefined}
    panelOpen={page.url.searchParams.get('assistant') === '1' ? true : undefined}
    embed={data.embed}
    phoneTabBar
    runtimeDiagnostics={data.session.authenticated}
    layoutEditing={data.session.authenticated}
    oncookbookchange={data.session.authenticated ? saveEdits : undefined}
    chrome={!page.route.id?.startsWith('/setup') && !page.route.id?.startsWith('/onboarding') && (page.url.pathname !== '/workbook' || !data.onboarding || data.onboarding.completed)}
  >
    {@render children()}
    {#if data.qaAvailable && !data.embed}<QaOverlay />{/if}
  </CookbookApp>
{/if}
</LanguageLayout>
