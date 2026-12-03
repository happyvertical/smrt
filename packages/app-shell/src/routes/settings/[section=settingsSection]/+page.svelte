<script lang="ts">
import { useI18n as useShellI18n } from '@happyvertical/smrt-ui/i18n';
import { M as ShellM } from '../../../i18n/messages.js';

const shellI18n = useShellI18n();
const shellT = shellI18n.t;
const { signOut } = $derived(createLocalizedSignOut(shellT));

import {
  ShellSettingsPage,
  type ShellSettingsSection,
} from '@happyvertical/smrt-svelte/app';
import { createLocalizedSignOut } from '#lib/ui/sign-out.js';
import { page } from '$app/state';
</script>

<svelte:head>
  <title>{shellT(ShellM["app_shell.page.settings"])}</title>
</svelte:head>

<!-- One built-in section (appearance, account, layout, shortcuts); the param matcher guarantees it. -->
<ShellSettingsPage
  basePath="/settings"
  section={page.params.section as ShellSettingsSection}
  onSignOut={signOut}
/>
