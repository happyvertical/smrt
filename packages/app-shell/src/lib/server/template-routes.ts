// `GET /api/shell/templates` -> { templates: TemplateSummary[] } and
// `POST /api/shell/templates` { id } -> adds the template as ONE change waiting
// (202-free `{ status: 'change_waiting', ... }`); the caller then lets the
// usual check finish and Apply it. Owner only, same-origin for writes. The
// request names a catalog id, never a definition. Welcome passes
// surface: 'welcome' to stage or resume its own exclusive template card.

import type { TemplateCatalog } from '../templates/catalog.ts';
import { templateCommands } from '../templates/commands.ts';
import { isWelcomeTemplateAttempt } from './agent-cli/settings.ts';
import type { AssistantConfigOptions } from './assistant/config.ts';
import { addCommandsCard } from './builder.ts';
import { prepareWelcomeTemplate } from './changes.ts';
import { guarded, HttpError, json, ownerOf, readJson } from './http.ts';
import { isOnboardingReady } from './onboarding.ts';
import { runAs } from './owner.ts';
import { scopeFor, withScope } from './target.ts';
import { shellTemplates } from './templates.ts';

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
      return json({ templates: catalog().list() });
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
              () => {
                const entry = catalog().get(id);
                if (!entry) return undefined;
                return {
                  commands: templateCommands(entry),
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
        const result = await runAs(owner, () =>
          withScope(scopeFor('live'), () =>
            addCommandsCard(
              templateCommands(entry),
              `Add ${entry.name}`,
              owner,
            ),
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

export const templateRoutes = mountTemplateRoutes();
