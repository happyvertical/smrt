<script lang="ts">
import { AppearancePicker } from '@happyvertical/smrt-svelte/onboarding';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import type { AccentSwatch } from '#lib/ui/accent.js';
import { M } from '../../i18n/messages.js';

const {
  onpick,
  accent = null,
}: { onpick?: () => void; accent?: AccentSwatch | null } = $props();
const { t } = useI18n();
const labels = $derived({
  density: t(M['app_shell.appearance.density']),
  mode_label: t(M['app_shell.appearance.mode_label']),
  light: t(M['app_shell.appearance.light']),
  dark: t(M['app_shell.appearance.dark']),
  system: t(M['app_shell.appearance.system']),
  density_comfortable: t(M['app_shell.appearance.density_comfortable']),
  density_compact: t(M['app_shell.appearance.density_compact']),
  palette_blue: t(M['app_shell.appearance.palette_blue']),
  palette_violet: t(M['app_shell.appearance.palette_violet']),
  palette_teal: t(M['app_shell.appearance.palette_teal']),
  palette_green: t(M['app_shell.appearance.palette_green']),
  palette_orange: t(M['app_shell.appearance.palette_orange']),
  palette_rose: t(M['app_shell.appearance.palette_rose']),
  palette_charcoal_gold: t(M['app_shell.appearance.palette_charcoal_gold']),
  theme_label: t(M['app_shell.appearance.theme_label']),
  colour: t(M['app_shell.appearance.colour']),
  colour_default: t(M['app_shell.appearance.colour_default']),
  colour_fixed: t(M['app_shell.appearance.colour_fixed']),
  colour_default_help: t(M['app_shell.appearance.colour_default_help']),
});
</script>

<AppearancePicker {labels} {onpick} {accent} />
