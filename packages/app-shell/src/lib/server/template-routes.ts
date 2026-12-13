// `GET /api/shell/templates` -> { templates: TemplateSummary[] } and
// `POST /api/shell/templates` { id } -> adds the template as ONE change waiting
// (202-free `{ status: 'change_waiting', ... }`); the caller then lets the
// usual check finish and Apply it. Owner only, same-origin for writes. The
// request names a catalog id, never a definition.

import type { TemplateCatalog } from '../templates/catalog.ts';
import { templateCommands } from '../templates/commands.ts';
import { addCommandsCard } from './builder.ts';
import { guarded, HttpError, json, ownerOf, readJson } from './http.ts';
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
): TemplateRoutes {
  return {
    list: guarded(async (event) => {
      await ownerOf(event);
      return json({ templates: catalog().list() });
    }),
    add: guarded(async (event) => {
      const owner = await ownerOf(event);
      const body = await readJson(event.request);
      const entry =
        typeof body.id === 'string' ? catalog().get(body.id) : undefined;
      if (!entry) throw new HttpError(404, 'unknown template');
      try {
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
