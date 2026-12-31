// `GET /api/shell/templates` -> { templates: TemplateSummary[] } and
// `POST /api/shell/templates` { id } -> adds the template as ONE change waiting
// (202-free `{ status: 'change_waiting', ... }`); the caller then lets the
// usual check finish and Apply it. Owner only, same-origin for writes. The
// request names a catalog id, never a definition. Welcome passes
// surface: 'welcome' to stage or resume its own exclusive template card.

import {
  type TemplateCatalog,
  type TemplateEntry,
  templateRecipes,
} from '../templates/catalog.ts';
import { templateCommands } from '../templates/commands.ts';
import { isWelcomeTemplateAttempt } from './agent-cli/settings.ts';
import type { AssistantConfigOptions } from './assistant/config.ts';
import { addCommandsCard } from './builder.ts';
import { prepareWelcomeTemplate } from './changes.ts';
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
          const found = catalog().get(id);
          const welcome = found && {
            entry: found,
            commands: await commandsFor(found),
          };
          const ready = await isOnboardingReady(owner, config);
          const result = await runAs(owner, () =>
            prepareWelcomeTemplate(
              id,
              () => {
                if (!welcome) return undefined;
                return {
                  commands: welcome.commands,
                  summary: `Add ${welcome.entry.name}`,
                };
              },
              { ready, priorAttempt: attempt },
            ),
          );
          return json({ action: 'addTemplate', result });
        }
        const entry = catalog().get(id);
        if (!entry) throw new HttpError(404, 'unknown template');
        const commands = await commandsFor(entry);
        const result = await runAs(owner, () =>
          withScope(scopeFor('live'), () =>
            addCommandsCard(commands, `Add ${entry.name}`, owner),
          ),
        );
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
 * The commands that add a template to the app as it is now. A starter whose
 * package this shell does not offer is refused in words, before any change
 * waits.
 */
async function commandsFor(entry: TemplateEntry) {
  const recipes = await recipesFor(templateRecipes(entry));
  if ('missing' in recipes)
    throw new HttpError(
      409,
      `This starter needs a package this app does not have ('${recipes.missing}').`,
    );
  return templateCommands(entry, recipes);
}

export const templateRoutes = mountTemplateRoutes();
