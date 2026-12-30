import {
  accentCss,
  accentSwatch,
} from '@happyvertical/smrt-svelte/onboarding/product-accent';
import { isValidPreset } from '@happyvertical/smrt-ui/themes/presets';
import { redirect } from '@sveltejs/kit';
import { loadCookbook } from '#lib/server/cookbook.js';
import { loadLanguageState } from '#lib/server/i18n.js';
import { host } from '#lib/server/smrt.js';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = async (event) => {
  const data = await host.load(event);
  const workbookAvailable = !!host.workbookImport;
  if (
    data.onboarding &&
    !data.onboarding.completed &&
    ![
      '/onboarding',
      '/settings/inference',
      ...(workbookAvailable ? ['/workbook'] : []),
    ].includes(event.url.pathname)
  )
    redirect(303, '/onboarding');
  return {
    ...data,
    workbookAvailable,
    hasHelp: !!host.help,
    ...(await loadLanguageState(event)),
    qaAvailable: await host.qaAvailable(event),
    desktopSupportMenu: process.env.SMRT_DESKTOP_SUPPORT_MENU === '1',
    productName: process.env.SMRT_APP_SHELL_NAME?.trim() || null,
    accentCss: accentCss(),
    accent: accentSwatch(),
    productTheme:
      process.env.SMRT_APP_SHELL_THEME &&
      isValidPreset(process.env.SMRT_APP_SHELL_THEME)
        ? process.env.SMRT_APP_SHELL_THEME
        : null,
    embed: event.url.searchParams.get('embed') === '1',
    /** The owner's attention count; `null` for anyone else (no badge). */
    attention: await host.attention.state(event),
    /** The project's cookbook and recipe catalog; `null` without a cookbook. */
    cookbookApp: data.session.authenticated
      ? await loadCookbook({
          signedIn: true,
        })
      : data.cookbookApp,
  };
};
