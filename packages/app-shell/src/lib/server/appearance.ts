// The owner's look: a partial update shared by the REST route and MCP tools.

import type { McpAppPrincipal } from '@happyvertical/smrt-app-mcp';
import {
  APPEARANCE_DENSITIES,
  type Appearance,
  COLOR_SCHEMES,
  type HostEnv,
  isAppearanceDensity,
  isColorScheme,
  isPaletteId,
  isThemePreset,
  resolveAppearance,
  THEME_PRESETS,
} from '../ui/theme.ts';
import { asSettingsOwner, assistantSettings } from './agent-cli/service.ts';
import { ASSISTANT_CUSTOMIZE_PERMISSION } from './agent-cli/settings.ts';
import { guarded, HttpError, json, ownerOf, readJson } from './http.ts';
import type { Principal } from './owner.ts';

export const GET_APPEARANCE_TOOL = 'app_getappearance';
export const SET_APPEARANCE_TOOL = 'app_setappearance';

export function isAppearanceTool(name: string): boolean {
  return name === GET_APPEARANCE_TOOL || name === SET_APPEARANCE_TOOL;
}

/** Bearer clients need an explicit settings grant as well as live ownership. */
export function allowsAppearanceMcp(principal: McpAppPrincipal): boolean {
  return (
    principal.kind === 'human' &&
    (!principal.identity ||
      principal.scopes?.includes(ASSISTANT_CUSTOMIZE_PERMISSION) === true)
  );
}

export async function readAppearance(
  owner: Principal,
  env?: HostEnv,
): Promise<Appearance> {
  const settings = await asSettingsOwner(owner, () =>
    assistantSettings().read(),
  );
  return resolveAppearance(settings, env);
}

export async function writeAppearance(
  owner: Principal,
  body: Record<string, unknown>,
  env?: HostEnv,
): Promise<Appearance> {
  const patch: {
    theme?: Appearance['preset'];
    colorScheme?: Appearance['colorScheme'];
    palette?: Appearance['palette'];
    density?: Appearance['density'];
  } = {};
  if (body.theme !== undefined) {
    if (!isThemePreset(body.theme)) throw new HttpError(400, 'unknown theme');
    patch.theme = body.theme;
  }
  if (body.colorScheme !== undefined) {
    if (!isColorScheme(body.colorScheme))
      throw new HttpError(400, 'unknown colour scheme');
    patch.colorScheme = body.colorScheme;
  }
  // Null clears the owner's palette pick.
  if (body.palette !== undefined) {
    if (body.palette !== null && !isPaletteId(body.palette))
      throw new HttpError(400, 'unknown palette');
    patch.palette = body.palette;
  }
  if (body.density !== undefined) {
    if (!isAppearanceDensity(body.density))
      throw new HttpError(400, 'unknown density');
    patch.density = body.density;
  }
  if (Object.keys(patch).length === 0)
    throw new HttpError(400, 'nothing to save');
  const settings = await asSettingsOwner(owner, () =>
    assistantSettings().write(patch),
  );
  return resolveAppearance(settings, env);
}

export const appearanceMcpTools = [
  {
    name: GET_APPEARANCE_TOOL,
    description: 'Read your saved and effective app appearance.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
    side: 'shell',
    risky: false,
  },
  {
    name: SET_APPEARANCE_TOOL,
    description:
      'Set any part of your app appearance. Use null to restore the product palette.',
    inputSchema: {
      type: 'object',
      properties: {
        theme: { type: 'string', enum: THEME_PRESETS },
        colorScheme: { type: 'string', enum: COLOR_SCHEMES },
        palette: { type: ['string', 'null'] },
        density: { type: 'string', enum: APPEARANCE_DENSITIES },
      },
      additionalProperties: false,
      minProperties: 1,
    },
    annotations: {
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    side: 'shell',
    risky: false,
  },
] as const;

export function mountAppearanceRoutes(env?: HostEnv) {
  return {
    state: guarded(async (event) => {
      const owner = await ownerOf(event);
      return json(await readAppearance(owner, env));
    }),
    save: guarded(async (event) => {
      const owner = await ownerOf(event);
      const body = await readJson(event.request);
      return json(await writeAppearance(owner, body, env));
    }),
  };
}

export const appearanceRoutes = mountAppearanceRoutes();
