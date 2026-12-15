<script lang="ts">
import { M } from '../../../lib/i18n/cookbook.js';
import InferenceSettingsPage from '@happyvertical/smrt-template-sveltekit/host/InferenceSettingsPage.svelte';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button } from '@happyvertical/smrt-ui/ui';
import { page } from '$app/state';
import type { PageProps } from './$types';

const { t } = useI18n();
let { data }: PageProps = $props();
</script>
<InferenceSettingsPage {data} />

{#if data.defaults.mode === 'local' && data.defaults.provider === 'ollama'}
  <Button href="/settings#connect-ai" variant="secondary">{t('ui.connect_ai.title')}</Button>
{/if}

{#if (data.onboarding && !data.onboarding.completed) || page.url.searchParams.get('returnTo') === 'onboarding'}<Button href="/onboarding">{t(M['cookbook.onboarding.return'])}</Button>{/if}
