import { isShellSettingsSection } from '@happyvertical/smrt-svelte/app/settings-sections';
import { defineParams } from '@sveltejs/kit/params';

/** The built-in settings sections served by `/settings/[section]`. */
export const params = defineParams({
  settingsSection: (section: string) =>
    isShellSettingsSection(section) ? section : undefined,
});
