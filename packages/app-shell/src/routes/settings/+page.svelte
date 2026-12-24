<script lang="ts">
import { useI18n as useShellI18n } from '@happyvertical/smrt-ui/i18n';
import { M as ShellM } from '../../i18n/messages.js';

const shellI18n = useShellI18n();
const shellT = shellI18n.t;

import { ShellSettingsPage } from '@happyvertical/smrt-svelte/app';
import type { PageProps } from './$types';

let { data }: PageProps = $props();

// Host sections, each its own route under /settings.
const extraSections = $derived([
  {
    id: 'business',
    label: shellT(ShellM['app_shell.business_settings.title']),
    description: shellT(ShellM['app_shell.business_settings.description']),
  },
  {
    id: 'import',
    label: shellT(ShellM['app_shell.page.import']),
    description: shellT(
      ShellM['app_shell.page.choose_the_maximum_workbook_size_in_cells'],
    ),
  },
  {
    id: 'assistant',
    label: shellT(ShellM['app_shell.page.assistant']),
    description: shellT(
      ShellM[
        'app_shell.page.choose_what_runs_the_assistant_claude_code_codex_or_an_api_key'
      ],
    ),
  },
  {
    id: 'access',
    label: shellT(ShellM['app_shell.page.staff_access']),
    description: shellT(
      ShellM[
        'app_shell.page.choose_what_your_staff_and_public_visitors_may_see_or_submit_and_which_exte'
      ],
    ),
  },
  ...(data.backup
    ? [
        {
          id: 'backup',
          label: shellT(ShellM['app_shell.backup.title']),
          description: shellT(ShellM['app_shell.backup.description']),
        },
      ]
    : []),
  ...(data.phoneAccess
    ? [
        {
          id: 'phone-access',
          label: shellT(ShellM['app_shell.phone_access.title']),
          description: shellT(ShellM['app_shell.phone_access.description']),
        },
      ]
    : []),
  {
    id: 'inference',
    label: shellT(ShellM['app_shell.page.inference_advanced']),
    description: shellT(
      ShellM[
        'app_shell.page.finetune_the_api_provider_model_and_key_the_assistant_uses_when_you_chose_a'
      ],
    ),
  },
]);
</script>

<svelte:head>
  <title>{shellT(ShellM["app_shell.page.settings"])}</title>
</svelte:head>

<!-- The section menu; each section is its own page under /settings. -->
<ShellSettingsPage basePath="/settings" {extraSections} />
