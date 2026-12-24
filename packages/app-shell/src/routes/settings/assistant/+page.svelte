<script lang="ts">
import { useI18n as useShellI18n } from '@happyvertical/smrt-ui/i18n';
import { M as ShellM } from '../../../i18n/messages.js';

const shellI18n = useShellI18n();
const shellT = shellI18n.t;

import { ShellSettingsPage } from '@happyvertical/smrt-svelte/app';
import { connectAiNavigation } from '@happyvertical/smrt-svelte/connect-ai';
import type { ComponentProps } from 'svelte';
import ApiKeyForm from '#lib/components/ApiKeyForm.svelte';
import ConnectAi from '#lib/components/ConnectAi.svelte';
import { createLocalizedOnboardingClient } from '#lib/ui/onboarding-client.js';
import { goto } from '$app/navigation';
import { page } from '$app/state';

const {
  data,
}: {
  data?: {
    hosted?: boolean;
    inference?: Pick<
      ComponentProps<typeof ApiKeyForm>,
      'defaults' | 'providers'
    > | null;
  };
} = $props();
// The open screen is `?ai=` in the address. `#chatgpt` (the assistant's "Sign
// in again" link) opens the ChatGPT screen.
const ai = connectAiNavigation(() => {
  const url = new URL(page.url.href);
  if (url.hash === '#chatgpt') {
    url.hash = '';
    if (!url.searchParams.has('ai')) url.searchParams.set('ai', 'chatgpt');
  }
  return url;
}, goto);
</script>

<svelte:head>
  <title>{shellT(ShellM["app_shell.page.assistant_settings"])}</title>
</svelte:head>

{#snippet keyForm()}
  {#if data?.inference}
    <ApiKeyForm
      defaults={data.inference.defaults}
      providers={data.inference.providers}
      isReady={async () =>
        (await createLocalizedOnboardingClient(shellT, shellI18n.locale)
          .createShellConnectAiClient({})
          .state()).configured}
      onready={() => {
        ai.screen = 'choices';
      }}
    />
  {/if}
{/snippet}

<ShellSettingsPage basePath="/settings" title={shellT(ShellM["app_shell.page.assistant"])}>
  {#if ai.screen === 'choices'}<p>
    {#if data?.hosted}
      {shellT(ShellM["app_shell.page.the_assistant_runs_on_your_own_api_key"])}
    {:else}
      {shellT(ShellM["app_shell.page.choose_what_runs_the_assistant"])}
    {/if}
  </p>{/if}
  <ConnectAi variant="settings" advancedHref="/settings/inference" apiKeyForm={data?.inference ? keyForm : undefined} bind:screen={ai.screen} />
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
