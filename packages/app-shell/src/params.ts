import { isShellSettingsSection } from '@happyvertical/smrt-svelte/app/settings-sections';
import { defineParams } from '@sveltejs/kit/params';

/** Kit 3 loads this table natively, so imports must also be Node-safe. */
export const params = defineParams({
  settingsSection: (value) =>
    isShellSettingsSection(value) ? value : undefined,
});
