<script lang="ts">
import { useI18n as useShellI18n } from '@happyvertical/smrt-ui/i18n';
import { M as ShellM } from '../../../i18n/messages.js';

const shellI18n = useShellI18n();
const shellT = shellI18n.t;

import { ShellSettingsPage } from '@happyvertical/smrt-svelte/app';
import ConnectAi from '$lib/components/ConnectAi.svelte';

const { data }: { data?: { hosted?: boolean } } = $props();
</script>

<svelte:head>
  <title>{shellT(ShellM["app_shell.page.assistant_settings"])}</title>
</svelte:head>

<ShellSettingsPage basePath="/settings" title={shellT(ShellM["app_shell.page.assistant"])}>
  <p>
    {#if data?.hosted}
      {shellT(ShellM["app_shell.page.the_assistant_runs_on_your_own_api_key_save_one_under_advanced"])}
    {:else}
      {shellT(ShellM["app_shell.page.choose_what_runs_the_assistant_the_claude_code_you_already_have_installed_y"])}
    {/if}
  </p>
  <ConnectAi variant="settings" advancedHref="/settings/inference" />
  <p class="smrt-app-shell-assistant__again">
    <a class="smrt-app-shell__link" href="/welcome">{shellT(ShellM["app_shell.page.run_the_welcome_steps_again"])}</a>
  </p>
</ShellSettingsPage>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .smrt-app-shell-assistant__again {
    margin-block-start: var(--smrt-spacing-lg, 1rem);
  }
}
</style>
