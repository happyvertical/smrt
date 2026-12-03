<script lang="ts">
import { useI18n as useShellI18n } from '@happyvertical/smrt-ui/i18n';
import { M as ShellM } from '../../../lib/i18n/surface.js';
const shellI18n = useShellI18n();
const shellT = shellI18n.t;

  import { page } from '$app/state';
  import {
    ShellSettingsPage,
    type ShellSettingsSection,
  } from '@happyvertical/smrt-svelte/app';
  import { signOut } from '#lib/sign-out.js';
</script>

<svelte:head>
  <title>{shellT(ShellM["template_sveltekit.page.settings_smrt_app"])}</title>
</svelte:head>

<!-- One built-in section (appearance, account, layout, shortcuts); the param matcher guarantees it. -->
<ShellSettingsPage
  basePath="/settings"
  section={page.params.section as ShellSettingsSection}
  onSignOut={signOut}
/>
