<script lang="ts">
import { useI18n as useShellI18n } from '@happyvertical/smrt-ui/i18n';
import { M as ShellM } from '../../../i18n/messages.js';

const shellI18n = useShellI18n();
const shellT = shellI18n.t;

import { ShellSettingsPage } from '@happyvertical/smrt-svelte/app';
import AppearancePicker from '#lib/components/AppearancePicker.svelte';
import type { AccentSwatch } from '#lib/ui/accent.js';

const { data }: { data?: { accent?: AccentSwatch | null } } = $props();
</script>

<svelte:head>
  <title>{shellT(ShellM["app_shell.appearance.title"])}</title>
</svelte:head>

<ShellSettingsPage basePath="/settings" title={shellT(ShellM["app_shell.appearance.title"])}>
  <AppearancePicker accent={data?.accent ?? null} />
</ShellSettingsPage>
