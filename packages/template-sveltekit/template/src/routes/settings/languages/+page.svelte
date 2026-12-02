<script lang="ts">
  import { goto, invalidateAll } from '$app/navigation';
  import { page } from '$app/state';
  import { LanguageFillPanel, LanguageSettingsPanel } from '@happyvertical/smrt-languages/svelte';
  import { ShellSettingsPage } from '@happyvertical/smrt-svelte/app';
  import { useI18n } from '@happyvertical/smrt-ui/i18n';
  import { M } from '#lib/i18n/messages.js';
  import type { PageProps } from './$types';
  let { data }: PageProps = $props();
  const { t } = useI18n();
  async function command(payload: unknown) {
    const response = await fetch('/api/settings/languages', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...(payload as Record<string, unknown>), scope: data.appScope ? 'app' : 'tenant' }),
    });
    if (!response.ok) throw new Error(t(M['app.settings.languageSaveFailed']));
    return response.status === 204 ? undefined : response.json();
  }
  async function save(payload: unknown) {
    await command(payload);
    await invalidateAll();
  }
  function target(locale: string) {
    const url = new URL(page.url.href);
    url.searchParams.set('locale', locale);
    return goto(url.pathname + url.search);
  }
</script>

<svelte:head><title>{t(M['app.settings.languages'])}</title></svelte:head>
<ShellSettingsPage basePath="/settings" title={t(M['app.settings.languages'])}>
  <nav aria-label={t(M['app.settings.languages'])}>
    <a href="/settings/languages?scope=app">{t(M['app.settings.allWorkspaces'])}</a>
    <a href="/settings/languages">{t(M['app.settings.thisWorkspace'])}</a>
  </nav>
  {#key `${data.appScope}:${data.locale}`}
    <LanguageSettingsPanel
      inventory={data.inventory}
      locale={data.locale}
      onlocalechange={target}
      onsave={(key, locale, template) => save({ operation: 'save', key, locale, template })}
      onreset={(key, locale) => save({ operation: 'reset', key, locale })}
      onreview={(key, locale) => save({ operation: 'review', key, locale })}
      onpreferences={(value) => save({ operation: 'preferences', value })}
    >
      {#snippet children(selection)}
      <LanguageFillPanel
        search={selection.search}
        packageName={selection.packageName}
        locale={data.locale}
        scopeLabel={t(M[data.appScope ? 'app.settings.allWorkspaces' : 'app.settings.thisWorkspace'])}
        onPreview={(selection) => command({ operation: 'fillPreview', ...selection })}
        onEnqueue={(selection) => command({ operation: 'fillEnqueue', ...selection })}
        onProgress={(ids) => command({ operation: 'fillProgress', ids })}
        onReview={() => { void invalidateAll(); }}
      />
      {/snippet}
    </LanguageSettingsPanel>
  {/key}
</ShellSettingsPage>
