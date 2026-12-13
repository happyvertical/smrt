// The catalog the shell serves: the shipped templates, plus the product's own
// (a directory of `*.template.json` files, `SMRT_APP_SHELL_TEMPLATES_DIR`) and
// the ids it hides (`SMRT_APP_SHELL_TEMPLATES_HIDE`, comma separated). A
// product template with a shipped id replaces it. A file that is not a valid
// template is skipped with one stderr line; it never breaks the list.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  TemplateCatalog,
  type TemplateEntry,
  type TemplateSummary,
} from '../templates/catalog.ts';
import { SHIPPED_TEMPLATES } from '../templates/shipped.ts';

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

export function listTemplateSummaries(): TemplateSummary[] {
  return shellTemplates().list();
}
