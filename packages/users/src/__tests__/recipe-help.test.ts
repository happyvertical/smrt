import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  type HelpModel,
  helpToMarkdown,
  renderHelp,
  validateHelp,
} from '@happyvertical/smrt-core';
import { localizeRecipeDefinition } from '@happyvertical/smrt-core/cookbook/engine';
import { ManifestGenerator } from '@happyvertical/smrt-core/manifest';
import { ManifestAdapter, OxcScanner } from '@happyvertical/smrt-scanner';
import type { RecipeDefinition } from '@happyvertical/smrt-types';
import { beforeAll, describe, expect, it } from 'vitest';
import { extractPackage } from '../../../planner/src/lib/catalog/generate/extract.js';
import { hasScreen } from '../../../planner/src/lib/catalog/index.js';
import { presentModelDescription } from '../../../planner/src/lib/i18n/models.js';
import { messageCatalog } from '../i18n/catalog.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const packageName = '@happyvertical/smrt-users';
const recipeIds = ['users.sign-in', 'users.roles-and-permissions'];
let manifest: ReturnType<ManifestAdapter['toManifest']>;
let recipes: RecipeDefinition[];

beforeAll(async () => {
  const scanner = new OxcScanner({
    cwd: root,
    include: ['src/**/*.ts'],
    exclude: ['**/*.test.ts', '**/*.spec.ts', '**/__tests__/**', '**/*.d.ts'],
  });
  const { results, resolved } = await scanner.scanAndResolve();
  expect(results.errors.filter((error) => error.severity === 'error')).toEqual(
    [],
  );
  manifest = new ManifestAdapter().toManifest(resolved, {
    packageName,
    typeAliases: results.typeAliases,
    recipes: results.recipes,
  });
  new ManifestGenerator().applyGenerationPasses(manifest, {
    packageName,
    packageJson: JSON.parse(
      readFileSync(resolve(root, 'package.json'), 'utf8'),
    ),
  });
  recipes = (manifest.recipes ?? []).filter((recipe) =>
    recipeIds.includes(recipe.id),
  );
});

function helpOf(recipe: RecipeDefinition) {
  if (!recipe.help) throw new Error(`Missing help for ${recipe.id}`);
  return recipe.help;
}

// The host keeps managed identity fields and sensitive values out of visitor help.
// Recipe help options may explain fields but must not make those values visible.
function modelsFor(recipe: RecipeDefinition): HelpModel[] {
  return recipe.models.map((id) => {
    const name = id.slice(id.indexOf(':') + 1);
    const object = manifest.objects[name] ?? manifest.objects[id];
    const options = recipe.options?.[name]?.fields ?? {};
    return {
      id,
      name,
      fields: Object.entries(object.fields ?? {}).map(
        ([fieldName, definition]) => ({
          name: fieldName,
          label: fieldName,
          help: options[fieldName]?.help,
          visibility:
            definition.sensitive ||
            definition._meta?.sensitive ||
            [
              'id',
              'tenantId',
              'createdAt',
              'updatedAt',
              'created_at',
              'updated_at',
            ].includes(fieldName)
              ? ('hidden' as const)
              : (options[fieldName]?.visibility ?? ('basic' as const)),
        }),
      ),
      descriptions: Object.fromEntries(
        Object.entries(object.fields ?? {})
          .filter(([, field]) => field.description)
          .map(([key, field]) => [key, field.description as string]),
      ),
    };
  });
}

describe('visitor recipe help (#3769)', () => {
  it('retains sensitive field metadata and omits those values from help', () => {
    const name = 'Session';
    const object =
      manifest.objects[name] ?? manifest.objects[`${packageName}:${name}`];
    for (const field of ['parentSessionId']) {
      expect(object.fields[field].sensitive).toBe(true);
      const recipe = recipes.find((candidate) =>
        candidate.models.includes(`${packageName}:${name}`),
      );
      if (!recipe?.help) throw new Error(`Missing help for ${name}`);
      expect(
        renderHelp(recipe.help, modelsFor(recipe), {
          showAdvanced: true,
        }).glossary.map((entry) => entry.name),
      ).not.toContain(field);
    }
  });

  it('explains every displayed scanner-emitted field without showing hidden values', () => {
    expect(recipes.map((recipe) => recipe.id).sort()).toEqual(
      [...recipeIds].sort(),
    );
    for (const recipe of recipes) {
      expect(recipe.help).toBeDefined();
      const models = modelsFor(recipe);
      expect(validateHelp(helpOf(recipe), models)).toEqual([]);
      const rendered = renderHelp(helpOf(recipe), models, {
        showAdvanced: true,
      });
      const glossary = rendered.glossary.map(
        (entry) => `${entry.model}.${entry.name}`,
      );
      for (const model of models)
        for (const field of model.fields) {
          if (field.visibility === 'hidden')
            expect(glossary).not.toContain(`${model.name}.${field.name}`);
          else
            expect(
              glossary,
              `${recipe.id}: ${model.name}.${field.name}`,
            ).toContain(`${model.name}.${field.name}`);
        }
    }
  });

  it('keeps referenced tasks visible under the default field policy', () => {
    for (const recipe of recipes) {
      const models = modelsFor(recipe);
      const rendered = renderHelp(helpOf(recipe), models);
      const glossary = rendered.glossary.map(
        (entry) => `${entry.model}.${entry.name}`,
      );
      for (const reference of helpOf(recipe).fieldRefs)
        expect(glossary).toContain(reference);
      expect(helpToMarkdown(rendered)).not.toContain('{field:');
      for (const reference of helpOf(recipe).fieldRefs) {
        const [modelName, fieldName] = reference.split('.');
        const hidden = models.map((model) => ({
          ...model,
          fields: model.fields.map((field) =>
            model.name === modelName && field.name === fieldName
              ? { ...field, visibility: 'hidden' as const }
              : field,
          ),
        }));
        expect(
          renderHelp(helpOf(recipe), hidden).glossary.map(
            (entry) => `${entry.model}.${entry.name}`,
          ),
        ).not.toContain(reference);
      }
    }
  });

  it('describes sign-in and membership tasks in visitor language', () => {
    const signIn = recipes.find((recipe) => recipe.id === 'users.sign-in');
    if (!signIn) throw new Error('Missing sign-in recipe');
    const text = helpToMarkdown(renderHelp(helpOf(signIn), modelsFor(signIn)));
    expect(helpOf(signIn).markdown).not.toMatch(/\b(API|MCP|tenant)\b/i);
    expect(text).toContain('account security');
    const roles = recipes.find(
      (recipe) => recipe.id === 'users.roles-and-permissions',
    );
    if (!roles) throw new Error('Missing roles recipe');
    expect(helpOf(roles).fieldRefs).not.toContain('Membership.tenantId');
    expect(
      helpToMarkdown(renderHelp(helpOf(roles), modelsFor(roles))),
    ).toContain('assign a role');
    for (const mode of ['hidden', 'missing']) {
      const models = modelsFor(roles).map((model) => ({
        ...model,
        fields:
          model.name !== 'Membership'
            ? model.fields
            : mode === 'missing'
              ? model.fields.filter((field) => field.name !== 'roleId')
              : model.fields.map((field) =>
                  field.name === 'roleId'
                    ? { ...field, visibility: 'hidden' as const }
                    : field,
                ),
      }));
      expect(helpToMarkdown(renderHelp(helpOf(roles), models))).not.toContain(
        'assign a role',
      );
    }
  });
});

const spanish = new Map(
  messageCatalog.messages
    .filter((entry) => entry.locale === 'es')
    .map((entry) => [entry.key, entry.template]),
);
const translate = (key: string) => spanish.get(key) ?? key;

it('presents the OAuth consent description with the server-session bearer in Spanish', () => {
  const pkg = extractPackage({
    packageName,
    version: '0.0.0',
    description: manifest.packageName,
    manifest,
    knowledge: null,
  });
  const id = `${packageName}:UsersOAuthAuthorization`;
  const model = pkg.models.find((entry) => entry.id === id);
  if (!model) throw new Error(`Missing catalog model ${id}`);
  expect(model.descriptionKey).toBe(
    'users.models.UsersOAuthAuthorization.description',
  );
  expect(presentModelDescription(model)).toBe(
    'A consent decision bound to a server-side session; never exposes its bearer.',
  );
  expect(
    presentModelDescription(model, {
      hasMessage: (key) => spanish.has(key),
      t: translate,
    }),
  ).toBe(
    'Esta decisión de consentimiento, vinculada a una sesión del servidor, nunca expone la credencial de portador de esa sesión.',
  );
  expect(model.exposed).toBe(false);
  expect(hasScreen(model)).toBe(false);
});

const expected = {
  'users.sign-in': {
    prefix: 'users.recipes.sign_in',
    label: 'Iniciar sesión',
    summary:
      'Accede a una cuenta mediante un inicio de sesión autorizado por la aplicación.',
    section: {
      label: 'Seguridad de la cuenta',
      description: 'Revisa el acceso a la cuenta y las sesiones activas.',
    },
    nav: [
      {
        label: 'Sesiones de seguridad',
        description:
          'Revisa las sesiones activas y cierra las de dispositivos desconocidos.',
        noun: 'sesión de seguridad',
      },
    ],
    surfaces: [{ label: 'Seguridad de la cuenta' }],
  },
  'users.roles-and-permissions': {
    prefix: 'users.recipes.roles_permissions',
    label: 'Roles y permisos',
    summary:
      'Gestiona los roles, las membresías, los permisos y el uso compartido controlado de la organización.',
    section: {
      label: 'Control de acceso',
      description:
        'Gestiona los roles, los permisos y el uso compartido revisado de la organización.',
    },
    nav: [
      {
        label: 'Roles',
        description: 'Define conjuntos de permisos de la organización.',
        noun: 'rol',
      },
      {
        label: 'Permisos',
        description: 'Revisa las operaciones disponibles para los roles.',
        noun: 'permiso',
      },
    ],
    surfaces: [],
  },
};

it('retains authored recipe keys through scanning and changes presentation without changing wire values', () => {
  expect(recipes.map(({ id }) => id).sort()).toEqual(
    Object.keys(expected).sort(),
  );
  function assertCaptions(
    source: object | undefined,
    localized: object | undefined,
    namespace: string,
    captions: Record<string, string>,
  ) {
    for (const [field, text] of Object.entries(captions)) {
      expect(source).toHaveProperty(`${field}Key`, `${namespace}.${field}`);
      expect(localized).toHaveProperty(field, text);
    }
  }
  for (const recipe of recipes) {
    const before = JSON.stringify(recipe);
    const copy = expected[recipe.id as keyof typeof expected];
    const translated = localizeRecipeDefinition(recipe, translate);
    const { prefix } = copy;
    assertCaptions(recipe, translated, prefix, {
      label: copy.label,
      summary: copy.summary,
    });
    assertCaptions(recipe.group, translated.group, `${prefix}.group`, {
      label: 'Acceso a la cuenta',
      summary: 'Inicia sesión y gestiona las sesiones de la cuenta.',
    });
    assertCaptions(
      recipe.section,
      translated.section,
      `${prefix}.section`,
      copy.section,
    );
    expect(translated.id).toBe(recipe.id);
    expect(translated.models).toEqual(recipe.models);
    expect(translated.providers).toEqual(recipe.providers);
    expect(translated.options).toEqual(recipe.options);
    expect(translated.group?.id).toBe(recipe.group?.id);
    expect(translated.section?.id).toBe(recipe.section?.id);
    expect(recipe.nav).toHaveLength(copy.nav.length);
    expect(translated.nav).toHaveLength(copy.nav.length);
    for (const [index, item] of recipe.nav.entries()) {
      assertCaptions(
        item,
        translated.nav[index],
        `${prefix}.nav.${index}`,
        copy.nav[index],
      );
      for (const field of ['model', 'key', 'filter', 'icon'] as const) {
        expect(translated.nav[index][field]).toEqual(item[field]);
      }
    }
    expect(recipe.surfaces ?? []).toHaveLength(copy.surfaces.length);
    for (const [index, surface] of (recipe.surfaces ?? []).entries()) {
      assertCaptions(
        surface,
        translated.surfaces?.[index],
        `${prefix}.surfaces.${index}`,
        copy.surfaces[index],
      );
      expect(translated.surfaces?.[index].kind).toBe(surface.kind);
      expect(translated.surfaces?.[index].export).toBe(surface.export);
    }
    expect(JSON.stringify(recipe)).toBe(before);
  }
});
