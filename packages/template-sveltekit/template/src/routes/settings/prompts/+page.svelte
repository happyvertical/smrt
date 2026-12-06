<script lang="ts">
import { useI18n as useShellI18n } from '@happyvertical/smrt-ui/i18n';
import { M as ShellM } from '../../../lib/i18n/surface.js';
const shellI18n = useShellI18n();
const shellT = shellI18n.t;

  import { ShellSettingsPage } from '@happyvertical/smrt-svelte/app';
  import { PromptSettingsPanel } from '@happyvertical/smrt-prompts/svelte';
  import type { PageProps } from './$types';
  import { page } from '$app/state';
  import { settingsActionUrl } from '@happyvertical/smrt-template-sveltekit/host/sveltekit-client';

  let { data, form }: PageProps = $props();
</script>

<svelte:head>
  <title>{shellT(ShellM["template_sveltekit.page.prompts_settings_smrt_app"])}</title>
</svelte:head>

<ShellSettingsPage basePath="/settings" title={shellT(ShellM["template_sveltekit.page.prompts"])}>
  <!-- Each row is a plain form posting to ?/savePrompt, so saving works
       without client code; the page reloads with the stored text. -->
  <PromptSettingsPanel
    prompts={data.prompts}
    contextKey={data.tenantId}
    tenantLabel={shellT(ShellM['template_sveltekit.prompts.workspace'])}
    showApp={data.canEdit}
    appEditable={data.canEdit}
    appLabel={shellT(ShellM['template_sveltekit.prompts.all_workspaces'])}
    busy={!data.canEdit}
    formAction={settingsActionUrl('savePrompt', new URL(page.url.href))}
    message={form && 'message' in form ? form.message : null}
    error={form && 'error' in form ? form.error : null}
  />
</ShellSettingsPage>
