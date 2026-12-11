// The owner's look: `GET /api/shell/appearance` -> { preset, colorScheme,
// palette?, saved }, `PUT` { theme?, colorScheme? } saves it (owner only). A saved look
// replaces the product's default theme (`SMRT_APP_SHELL_THEME_PRESET`) and what the
// browser remembers, on every later load: the layout renders it on the server.

import {
  type Appearance,
  isColorScheme,
  isThemePreset,
  resolveAppearance,
} from '../ui/theme.ts';
import { asSettingsOwner, assistantSettings } from './agent-cli/service.ts';
import { guarded, HttpError, json, ownerOf, readJson } from './http.ts';

type Handler = ReturnType<typeof guarded>;

export interface AppearanceRoutes {
  state: Handler;
  save: Handler;
}

export function mountAppearanceRoutes(
  env?: Parameters<typeof resolveAppearance>[1],
): AppearanceRoutes {
  const current = async (
    owner: Awaited<ReturnType<typeof ownerOf>>,
  ): Promise<Appearance> => {
    const settings = await asSettingsOwner(owner, () =>
      assistantSettings().read(),
    );
    return resolveAppearance(
      { theme: settings.theme, colorScheme: settings.colorScheme },
      env,
    );
  };
  return {
    state: guarded(async (event) => {
      const owner = await ownerOf(event);
      return json(await current(owner));
    }),
    save: guarded(async (event) => {
      const owner = await ownerOf(event);
      const body = await readJson(event.request);
      const patch: {
        theme?: Appearance['preset'];
        colorScheme?: Appearance['colorScheme'];
      } = {};
      if (body.theme !== undefined) {
        if (!isThemePreset(body.theme))
          throw new HttpError(400, 'unknown theme');
        patch.theme = body.theme;
      }
      if (body.colorScheme !== undefined) {
        if (!isColorScheme(body.colorScheme))
          throw new HttpError(400, 'unknown colour scheme');
        patch.colorScheme = body.colorScheme;
      }
      if (!patch.theme && !patch.colorScheme)
        throw new HttpError(400, 'nothing to save');
      await asSettingsOwner(owner, () => assistantSettings().write(patch));
      return json(await current(owner));
    }),
  };
}

export const appearanceRoutes = mountAppearanceRoutes();
