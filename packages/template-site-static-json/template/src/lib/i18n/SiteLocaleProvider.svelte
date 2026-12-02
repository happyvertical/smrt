<script lang="ts">
  import type { Snippet } from 'svelte';
  import { createI18nContext, setI18nContext } from '@happyvertical/smrt-ui/i18n';
  import { messageCatalog as uiCatalog } from '@happyvertical/smrt-ui/i18n/catalog';
  import { siteSnapshot } from './catalog.js';

  let { locale, children }: { locale: string; children: Snippet } = $props();
  function snapshot() {
    const site = siteSnapshot(locale);
    return { ...site, messages: {
      ...Object.fromEntries(uiCatalog.messages
        .filter((message) => message.locale === site.locale)
        .map(({ key, template }) => [key, template])),
      ...site.messages,
    } };
  }
  // Each rendered layout owns its store, including during concurrent SSR.
  const i18n = setI18nContext(createI18nContext(snapshot()));
  $effect.pre(() => { i18n.snapshot = snapshot(); });
  $effect(() => {
    document.documentElement.lang = i18n.locale;
    document.documentElement.dir = 'ltr';
  });
</script>

<div lang={i18n.locale}>
  {@render children()}
</div>
