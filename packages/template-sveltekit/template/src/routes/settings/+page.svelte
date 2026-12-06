<script lang="ts">
  import { useI18n } from '@happyvertical/smrt-ui/i18n';
  import { M } from '#lib/i18n/messages.js';
  const { t } = useI18n();
  import { ShellSettingsPage } from '@happyvertical/smrt-svelte/app';

  // Host sections, each its own route under /settings.
  const extraSections = $derived([
    {
      id: 'inference',
      label: t(M['app.settings.inference']),
      description: t(M['app.settings.inferenceDescription']),
    },
    {
      id: 'prompts',
      label: t(M['app.settings.prompts']),
      description: t(M['app.settings.promptsDescription']),
    },
    { id: 'languages', label: t(M['app.settings.languages']), description: t(M['app.settings.languagesDescription']) },
  ]);
</script>

<svelte:head>
  <title>{t(M['app.settings.title'], { application: t(M['template_sveltekit.brand.application_title']) })}</title>
</svelte:head>

<!-- The section menu; each section is its own page under /settings. -->
<ShellSettingsPage basePath="/settings" {extraSections} />
