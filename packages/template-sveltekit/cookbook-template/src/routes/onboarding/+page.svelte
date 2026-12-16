<script lang="ts">
import { useI18n as useShellI18n } from '@happyvertical/smrt-ui/i18n';
import { M as ShellM } from '../../lib/i18n/cookbook.js';
import {M} from '../../lib/i18n/cookbook.js';
const shellI18n = useShellI18n();
const shellT = shellI18n.t;

import { createAssistantHttpTransport } from '@happyvertical/smrt-chat/svelte';
import { createConnectAiClient } from '@happyvertical/smrt-svelte/connect-ai';
import {
  createOnboardingClient,
  FirstRunOnboarding,
  type OnboardingClient,
  type OnboardingState,
} from '@happyvertical/smrt-svelte/onboarding';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button } from '@happyvertical/smrt-ui/ui';
import { goto, invalidateAll } from '$app/navigation';
import type { PageProps } from './$types';

let { data }: PageProps = $props();

const { t } = useI18n();
const appName = $derived(data.productName ?? shellT(ShellM['template_sveltekit.onboarding.app_name']));
const onboarding = createOnboardingClient({ endpoint: '/api/onboarding' });
function recommendedFirst(state: OnboardingState): OnboardingState {
  const wanted = state.templates.find((template) => template.id === data.workbookTemplateId);
  return wanted ? { ...state, templates: [wanted, ...state.templates.filter((template) => template !== wanted)] } : state;
}
const client: OnboardingClient = {
  state: async (...args) => recommendedFirst(await onboarding.state(...args)),
  change: async (...args) => recommendedFirst(await onboarding.change(...args)),
};
const connectAi = createConnectAiClient({ endpoint: '/api/connect-ai' });
const approvalTransport = createAssistantHttpTransport({
  endpoint: '/api/assistant',
});

async function complete() {
  const href = data.returnToWorkbook ?? '/';
  await invalidateAll();
  await goto(href);
}
</script>
<svelte:head><title>{t(M['cookbook.onboarding.title'])} {data.productName ?? shellT(ShellM["template_sveltekit.page.my_app"])}</title></svelte:head>
{#if data.workbookHref}
  <div class="workbook-entry">
    <Button href={data.workbookHref} variant="secondary">{t(M[data.returnToWorkbook ? 'cookbook.workbook.return_review' : 'cookbook.workbook.title'])}</Button>
    {#if data.returnToWorkbook}<p>{t(M['cookbook.workbook.onboarding_hint'])}</p>{/if}
  </div>
{/if}
{#if data.onboarding}
  <FirstRunOnboarding {client} {connectAi} {approvalTransport} initialState={recommendedFirst(data.onboarding)} {appName} description={t(M['cookbook.onboarding.description'])} apiKeyHref="/settings/inference?returnTo=onboarding" oncomplete={complete} />
{/if}

<style>
  .workbook-entry { padding: var(--smrt-spacing-4) var(--smrt-spacing-4) 0; }
</style>
