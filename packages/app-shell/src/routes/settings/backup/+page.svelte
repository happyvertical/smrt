<script lang="ts">
import { BackupSettings } from '@happyvertical/smrt-svelte/settings';
import { useI18n as useShellI18n } from '@happyvertical/smrt-ui/i18n';
import { M as ShellM } from '../../../i18n/messages.js';
import type { PageProps } from './$types';

const shellT = useShellI18n().t;
let { data }: PageProps = $props();
</script>

<svelte:head><title>{shellT(ShellM['app_shell.backup.title'])}</title></svelte:head>

<div class="smrt-app-shell__page" data-smrt-component="AppShellBackupSettings">
  <header class="smrt-app-shell__head" data-smrt-part="header">
    <div>
      <h1>{shellT(ShellM['app_shell.backup.title'])}</h1>
      <p class="smrt-app-shell__sub">{shellT(ShellM['app_shell.backup.intro'])}</p>
    </div>
  </header>

  <BackupSettings initial={data} />
</div>
