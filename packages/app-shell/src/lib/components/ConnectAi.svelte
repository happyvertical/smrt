<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';

const i18n = useI18n();
const localized = $derived(
  createLocalizedOnboardingClient(i18n.t, i18n.locale),
);

import { ConnectAi } from '@happyvertical/smrt-svelte/connect-ai';
import { refreshAssistantStatus } from '#lib/ui/layout.js';
import {
  createLocalizedOnboardingClient,
  type OnboardingInfo,
} from '#lib/ui/onboarding-client.js';
import { M as ShellM } from '../../i18n/messages.js';

interface Props {
  variant?: 'welcome' | 'settings';
  advancedHref?: string;
  onchange?: (info: OnboardingInfo, ready: boolean) => void;
  /** Show the API key form in place instead of leaving for Settings. */
  onUseApiKey?: () => void;
}
const {
  variant = 'welcome',
  advancedHref = '/settings/inference?from=welcome',
  onchange,
  onUseApiKey,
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

<ConnectAi {client} apiKeyHref={advancedHref} variant={variant === 'welcome' ? 'onboarding' : 'settings'} presentation="compact" additionalProvidersLabel={variant === 'settings' ? i18n.t(ShellM['app_shell.welcome.other_tools']) : undefined} {onUseApiKey} />
