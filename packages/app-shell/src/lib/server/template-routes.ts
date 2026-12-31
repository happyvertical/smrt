// `GET /api/shell/templates` -> { templates: TemplateSummary[] } and
// `POST /api/shell/templates` { id } -> adds the template as ONE change waiting
// (202-free `{ status: 'change_waiting', ... }`); the caller then lets the
// usual check finish and Apply it. Owner only, same-origin for writes. The
// request names a catalog id, never a definition. Welcome passes
// surface: 'welcome' to stage or resume its own exclusive template card.

import type { AppHost } from '../../engine/index.ts';
import {
  type TemplateCatalog,
  type TemplateEntry,
  templateRecipes,
} from '../templates/catalog.ts';
import { templateCommands } from '../templates/commands.ts';
import { isWelcomeTemplateAttempt } from './agent-cli/settings.ts';
import type { AssistantConfigOptions } from './assistant/config.ts';
import { addCommandsCard } from './builder.ts';
import { prepareWelcomeTemplate, structureHost } from './changes.ts';
import { hostFor } from './host.ts';
import { guarded, HttpError, json, ownerOf, readJson } from './http.ts';
import { isOnboardingReady } from './onboarding.ts';
import { runAs } from './owner.ts';
import { scopeFor, withScope } from './target.ts';
import {
  listTemplateSummaries,
  recipesFor,
  shellTemplates,
} from './templates.ts';

type Handler = ReturnType<typeof guarded>;
export interface TemplateRoutes {
  list: Handler;
  add: Handler;
}

export function mountTemplateRoutes(
  catalog: () => TemplateCatalog = shellTemplates,
  config?: AssistantConfigOptions,
): TemplateRoutes {
  return {
    list: guarded(async (event) => {
      await ownerOf(event);
      return json({ templates: await listTemplateSummaries(catalog()) });
    }),
    add: guarded(async (event) => {
      const owner = await ownerOf(event);
      const body = await readJson(event.request);
      const { id } = body;
      if (typeof id !== 'string') throw new HttpError(404, 'unknown template');
      try {
        if (body.surface === 'welcome') {
          const attempt = body.attempt;
          if (attempt !== undefined && !isWelcomeTemplateAttempt(attempt))
            throw new HttpError(400, 'invalid template attempt');
          const ready = await isOnboardingReady(owner, config);
          const result = await runAs(owner, () =>
            prepareWelcomeTemplate(
              id,
              async () => {
                const entry = catalog().get(id);
                if (!entry) return undefined;
                // Welcome stages only while nothing else waits, so the app
                // it is added to is the live one.
                return {
                  commands: commandsFor(entry, await hostFor('live')),
                  summary: `Add ${entry.name}`,
                };
              },
              { ready, priorAttempt: attempt },
            ),
          );
          return json({ action: 'addTemplate', result });
        }
        const entry = catalog().get(id);
        if (!entry) throw new HttpError(404, 'unknown template');
        const result = await runAs(owner, async () => {
          // The copy the card is added to: what already waits counts.
          const commands = commandsFor(entry, await structureHost());
          return withScope(scopeFor('live'), () =>
            addCommandsCard(commands, `Add ${entry.name}`, owner),
          );
        });
        return json({ action: 'addTemplate', result });
      } catch (error) {
        if (error instanceof Error && /already exists/.test(error.message))
          throw new HttpError(
            409,
            'Your app already has something with one of this template’s names.',
          );
        throw error;
      }
    }),
  };
}

/**
 * The commands that add a template to this copy of the app. A starter whose
 * package this shell does not offer, or that has nothing left to add, is
 * refused in words before any change waits.
 */
function commandsFor(entry: TemplateEntry, host: AppHost) {
  const recipes = recipesFor(templateRecipes(entry), host);
  if ('missing' in recipes)
    throw new HttpError(
      409,
      `This starter needs a package this app does not have ('${recipes.missing}').`,
    );
  const commands = templateCommands(entry, recipes);
  if (!commands.length)
    throw new HttpError(
      409,
      'Your app already has everything in this starter.',
    );
  return commands;
}

export const templateRoutes = mountTemplateRoutes();
