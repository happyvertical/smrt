// The catalog the shell serves: the shipped templates, plus the product's own
// (a directory of `*.template.json` files, `SMRT_APP_SHELL_TEMPLATES_DIR`) and
// the ids it hides (`SMRT_APP_SHELL_TEMPLATES_HIDE`, comma separated). A
// product template with a shipped id replaces it. A file that is not a valid
// template is skipped with one stderr line; it never breaks the list.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RECIPES } from '../../engine/index.ts';
import {
  TemplateCatalog,
  type TemplateEntry,
  type TemplateSummary,
} from '../templates/catalog.ts';
import type { TemplateRecipes } from '../templates/commands.ts';
import { SHIPPED_TEMPLATES } from '../templates/shipped.ts';
import { hostFor } from './host.ts';

export type HostEnv = Readonly<Record<string, string | undefined>>;

export function buildCatalog(
  env: HostEnv = process.env,
  warn: (message: string) => void = (m) => process.stderr.write(`${m}\n`),
): TemplateCatalog {
  const catalog = new TemplateCatalog(SHIPPED_TEMPLATES);
  const dir = env.SMRT_APP_SHELL_TEMPLATES_DIR?.trim();
  if (dir) {
    let files: string[] = [];
    try {
      files = readdirSync(dir)
        .filter((f) => f.endsWith('.template.json'))
        .sort();
    } catch {
      warn(`SMRT_APP_SHELL_TEMPLATES_DIR is not readable: ${dir}`);
    }
    for (const file of files) {
      try {
        catalog.register(
          JSON.parse(readFileSync(join(dir, file), 'utf8')) as TemplateEntry,
        );
      } catch (error) {
        warn(
          `Template ${file} skipped: ${error instanceof Error ? error.message : 'unreadable'}`,
        );
      }
    }
  }
  const hide = (env.SMRT_APP_SHELL_TEMPLATES_HIDE ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);
  catalog.hide(...hide);
  return catalog;
}

let shared: TemplateCatalog | undefined;
/** The process's catalog, built from the environment on first use. */
export function shellTemplates(): TemplateCatalog {
  shared ??= buildCatalog();
  return shared;
}

/**
 * What the pickers show. A starter is listed only when every recipe it turns
 * on is one this shell offers (its package is installed): a starter for
 * packages the product did not ship is not a choice. The recipes carry the
 * packages' own words.
 */
export async function listTemplateSummaries(
  catalog: TemplateCatalog = shellTemplates(),
): Promise<TemplateSummary[]> {
  const all = catalog.list();
  if (!all.some(({ recipes }) => recipes?.length)) return all;
  // Opening the app is what installs the offered packages' recipes.
  await hostFor('live');
  return all
    .filter(({ recipes = [] }) =>
      recipes.every(({ id }) => Object.hasOwn(RECIPES, id)),
    )
    .map((summary) =>
      summary.recipes
        ? {
            ...summary,
            recipes: summary.recipes.map(({ id, label }) => ({
              id,
              label: RECIPES[id].label ?? label,
            })),
          }
        : summary,
    );
}

/**
 * What a starter needs to know about the app it is added to: the recipes
 * already on, and what each of its own builds on. Null names the first
 * recipe this shell does not offer.
 */
export async function recipesFor(
  wanted: readonly string[],
): Promise<TemplateRecipes | { missing: string }> {
  if (!wanted.length) return {};
  const host = await hostFor('live');
  const missing = wanted.find((id) => !Object.hasOwn(RECIPES, id));
  if (missing) return { missing };
  return {
    on: host.def.recipes,
    needs: (id) => [
      ...(RECIPES[id]?.requires ?? []),
      // One of each set of alternatives: the first the starter itself names.
      ...(RECIPES[id]?.requiresAny ?? []).flatMap(
        (any) => any.find((choice) => wanted.includes(choice)) ?? [],
      ),
    ],
  };
}
