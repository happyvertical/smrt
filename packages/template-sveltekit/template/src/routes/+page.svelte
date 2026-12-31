<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { applicationDescription, applicationTitle } from '#lib/application.js';
import { M } from '#lib/i18n/messages.js';

const { t } = useI18n();

import { EmptyState } from '@happyvertical/smrt-ui/layout';
</script>

<svelte:head>
  <title>{applicationTitle ?? t(M['app.home.title'])}</title>
</svelte:head>

<main class="smrt-template-home__root">
  <h1>{applicationTitle ?? t(M['app.home.title'])}</h1>
  <EmptyState
    title={t(M['app.home.empty'])}
    description={applicationDescription ?? t(M['app.home.description'])}
  />
</main>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .smrt-template-home__root {
    width: min(100%, 48rem);
    margin-inline: auto;
    padding: var(--smrt-spacing-6) var(--smrt-spacing-4);
  }
  h1 {
    margin: 0 0 var(--smrt-spacing-4);
  }
}

@layer smrt.theme {
}

</style>
