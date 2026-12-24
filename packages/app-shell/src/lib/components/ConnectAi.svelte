<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';

const i18n = useI18n();
const localized = $derived(
  createLocalizedOnboardingClient(i18n.t, i18n.locale),
);

import {
  ConnectAi,
  type ConnectAiScreen,
} from '@happyvertical/smrt-svelte/connect-ai';
import type { Snippet } from 'svelte';
import { refreshAssistantStatus } from '#lib/ui/layout.js';
import {
  createLocalizedOnboardingClient,
  type OnboardingInfo,
} from '#lib/ui/onboarding-client.js';

interface Props {
  variant?: 'welcome' | 'settings';
  advancedHref?: string;
  onchange?: (info: OnboardingInfo, ready: boolean) => void;
  /** The API key form, shown on its own screen instead of leaving for Settings. */
  apiKeyForm?: Snippet;
  /** The open screen; bind it to a `connectAiNavigation`. */
  screen?: ConnectAiScreen;
}
let {
  variant = 'welcome',
  advancedHref = '/settings/inference?from=welcome',
  onchange,
  apiKeyForm,
  screen = $bindable('choices'),
}: Props = $props();
let lastStatus = '';
const client = $derived(
  localized.createShellConnectAiClient({
    onchange: (info, ready) => {
      const key = `${info.engine}:${ready}`;
      if (key !== lastStatus) {
        lastStatus = key;
        refreshAssistantStatus();
      }
      onchange?.(info, ready);
    },
  }),
);
</script>

<ConnectAi {client} apiKeyHref={advancedHref} variant={variant === 'welcome' ? 'onboarding' : 'settings'} presentation="compact" {apiKeyForm} bind:screen />
