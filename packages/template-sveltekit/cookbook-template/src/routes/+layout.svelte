<script lang="ts">
import { accentStyleTag } from '@happyvertical/smrt-svelte/onboarding/product-accent';
import {createI18nContext,setI18nContext} from '@happyvertical/smrt-ui/i18n';
import { M as ShellM } from '../lib/i18n/cookbook.js';

import {localizeRecipeDefinition} from '@happyvertical/smrt-core/cookbook/engine';
import { appTitle } from '../lib/app-title.js';
import ApplicationShell from '#lib/ApplicationShell.svelte';
import FieldProblem from '#lib/components/FieldProblem.svelte';
import QaOverlay from '#lib/components/QaOverlay.svelte';
import { CookbookApp } from '@happyvertical/smrt-svelte/cookbook';
import { PhonePages } from '@happyvertical/smrt-svelte/settings';
import { createCookbookAssistant } from '@happyvertical/smrt-template-sveltekit/host/client';
import { signOut } from '@happyvertical/smrt-template-sveltekit/host/sveltekit-client';
import type { Cookbook } from '@happyvertical/smrt-types';
import { invalidateAll } from '$app/navigation';
import { page } from '$app/state';
import LanguageLayout from '#lib/i18n/LanguageLayout.svelte';
import { type LocalDictation, watchLocalDictation } from '#lib/local-dictation.js';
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
let dictation = $state.raw<LocalDictation | null>(null);
// Probed on first use of the composer, never on load; see watchLocalDictation.
// A reload with the same language keeps the microphone, and what it is hearing.
const locale = $derived(data.i18n.locale);
// A phone has no microphone here: this computer's would be the one listening.
const onPhone = $derived(!!data.phonePages);
$effect(() => { if (!onPhone) return watchLocalDictation(locale, (next) => (dictation = next)); });
const assistant = $derived({ ...assistantBase, introduction: data.assistantIntroduction, dictation: dictation?.source ?? null, transcribe: dictation?.transcribe ?? null, dictationSetup: dictation?.setup ?? null });
// The assistant waits behind its button, so the first thing on screen is the
// person's own records. A link that asks for it opens it, and it then stays as
// the person leaves it.
let assistantOpen = $state(page.url.searchParams.get('assistant') === '1');
$effect(() => { if (page.url.searchParams.get('assistant') === '1') assistantOpen = true; });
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
<FieldProblem />
{#if data.cookbookApp}
  <CookbookApp
    i18n={data.i18n}
    cookbook={presentationCookbook!}
    catalog={presentationCatalog!}
    href={(path: string) => path.replace(/(.)\/$/, '$1')}
    title={appTitle(data, shellT(ShellM["template_sveltekit.layout.my_app"]))}
    shellComponent={ApplicationShell}
    currentHref={page.url.pathname}
    settingsHref={onPhone ? undefined : '/settings'}
    user={data.session.user}
    onSignOut={onPhone ? undefined : signOut}
    accountMenu={{
      theme: true,
      items: [
        ...(data.hasHelp && data.session.authenticated && !data.embed ? [{ id: 'help', href: '/help', label: shellT(ShellM['cookbook.help.title']) }] : []),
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
    panelOpen={assistantOpen}
    embed={data.embed}
    phoneTabBar
    runtimeDiagnostics={data.session.authenticated && !onPhone}
    layoutEditing={data.session.authenticated}
    oncookbookchange={data.session.authenticated ? saveEdits : undefined}
    chrome={!page.route.id?.startsWith('/setup') && !page.route.id?.startsWith('/onboarding') && (page.url.pathname !== '/workbook' || !data.onboarding || data.onboarding.completed)}
  >
    {@render children()}
    {#if data.qaAvailable && !data.embed}<QaOverlay />{/if}
    {#if data.phonePages}<PhonePages pages={data.phonePages} />{/if}
  </CookbookApp>
{/if}
</LanguageLayout>
