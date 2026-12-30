/**
 * Cookbook validation against the recipe index (#3748): the structural check
 * lives in core (`validateCookbook`); this adds what needs manifests.
 */

import {
  cookbookApiModelRefs,
  parseCookbookText,
} from '@happyvertical/smrt-core/cookbook';
import type { Cookbook } from '@happyvertical/smrt-types';
import {
  candidatePackageForRecipe,
  packageOfQualifiedName,
  type RecipeIndex,
} from './recipe-index.js';

export interface CookbookReport {
  ok: boolean;
  errors: string[];
  warnings: string[];
  cookbook?: Cookbook;
  /** Packages the cookbook's recipes, features and policies need. */
  packages: string[];
  /** Explicit provider REST allowlist for a new application. */
  hostedModels?: string[];
}

const unresolvedHint = (index: RecipeIndex, packageName: string) =>
  index.missing.has(packageName)
    ? ` (package ${packageName} could not be found; install it, pass --manifests, or check the registry)`
    : '';

/** Validate cookbook text structurally and against the recipe index. */
export function validateCookbookText(
  text: string,
  index: RecipeIndex,
): CookbookReport {
  // Recipe existence is checked here, with package-aware messages.
  const structural = parseCookbookText(text);
  if (!structural.ok) {
    return {
      ok: false,
      errors: structural.errors,
      warnings: [],
      packages: [],
    };
  }
  const cookbook = structural.cookbook;
  const errors: string[] = [];
  const warnings = [...structural.warnings];
  const packages = new Set<string>();
  const selected = new Set(cookbook.recipes);

  for (const id of cookbook.recipes) {
    const entry = index.recipes.get(id);
    if (!entry) {
      errors.push(
        `recipe "${id}" does not exist${unresolvedHint(index, candidatePackageForRecipe(id))}`,
      );
      continue;
    }
    packages.add(entry.packageName);
    for (const required of entry.requires) {
      if (!selected.has(required)) {
        errors.push(`recipe "${id}" requires "${required}", which is missing`);
      }
    }
    for (const group of entry.requiresAny) {
      if (!group.some((alt) => selected.has(alt))) {
        errors.push(
          `recipe "${id}" requires one of ${group.map((g) => `"${g}"`).join(', ')}, and none is present`,
        );
      }
    }
  }

  const localModelPackage = cookbook.models?.packageName ?? null;
  const localLists = new Map<string, Set<string>>();
  const modelFieldExtensions = new Map<string, Set<string>>();
  if (cookbook.models) {
    for (const [listName, list] of Object.entries(cookbook.models.lists)) {
      const fieldSet = new Set<string>();
      for (const [fieldName, field] of Object.entries(list.fields)) {
        fieldSet.add(fieldName);
        if (field.type === 'money') fieldSet.add(`${fieldName}Currency`);
      }
      localLists.set(`${cookbook.models.packageName}:${listName}`, fieldSet);
    }
    for (const [targetRef, fields] of Object.entries(cookbook.models.fields)) {
      const ext = modelFieldExtensions.get(targetRef) ?? new Set<string>();
      for (const [fieldName, field] of Object.entries(fields)) {
        ext.add(fieldName);
        if (field.type === 'money') ext.add(`${fieldName}Currency`);
      }
      modelFieldExtensions.set(targetRef, ext);
    }
  }

  const checkObject = (ref: string, at: string): Set<string> | null => {
    const local = localLists.get(ref);
    if (local) {
      const ext = modelFieldExtensions.get(ref);
      return ext ? new Set([...local, ...ext]) : local;
    }
    const pkg = packageOfQualifiedName(ref);
    if (!pkg) {
      errors.push(`${at}: "${ref}" is not a qualified name (@scope/pkg:Class)`);
      return null;
    }
    if (localModelPackage && pkg === localModelPackage) {
      errors.push(
        `${at}: custom list "${ref}" does not exist in models.lists (${localModelPackage})`,
      );
      return null;
    }
    const info = index.packages.get(pkg);
    if (!info) {
      errors.push(
        `${at}: package ${pkg} for "${ref}" is not resolvable${unresolvedHint(index, pkg)}`,
      );
      return null;
    }
    packages.add(pkg);
    const fields = info.objects.get(ref);
    if (!fields) {
      errors.push(`${at}: object "${ref}" does not exist in ${pkg}`);
      return null;
    }
    const ext = modelFieldExtensions.get(ref);
    return ext ? new Set([...fields, ...ext]) : fields;
  };

  if (cookbook.models) {
    for (const [listName, list] of Object.entries(cookbook.models.lists)) {
      for (const [fieldName, field] of Object.entries(list.fields)) {
        if (field.type === 'reference' && typeof field.target === 'string') {
          const at = `models.lists.${listName}.fields.${fieldName}.target`;
          if (!field.target.includes(':')) {
            if (!Object.hasOwn(cookbook.models.lists, field.target)) {
              errors.push(
                `${at}: custom list "${field.target}" does not exist in models.lists`,
              );
            }
          } else {
            checkObject(field.target, at);
          }
        }
      }
    }
    for (const [targetRef, fields] of Object.entries(cookbook.models.fields)) {
      checkObject(targetRef, `models.fields.${targetRef}`);
      for (const [fieldName, field] of Object.entries(fields)) {
        if (field.type === 'reference' && typeof field.target === 'string') {
          const at = `models.fields.${targetRef}.${fieldName}.target`;
          if (!field.target.includes(':')) {
            if (!Object.hasOwn(cookbook.models.lists, field.target)) {
              errors.push(
                `${at}: custom list "${field.target}" does not exist in models.lists`,
              );
            }
          } else {
            checkObject(field.target, at);
          }
        }
      }
    }
  }

  (cookbook.features ?? []).forEach((ref, i) => {
    checkObject(ref, `features[${i}]`);
  });
  (cookbook.policies ?? []).forEach((policy, i) => {
    const at = `policies[${i}]`;
    const fields = checkObject(policy.objectRef, at);
    if (fields && !fields.has(policy.fieldName)) {
      errors.push(
        `${at}: field "${policy.fieldName}" does not exist on ${policy.objectRef}`,
      );
    }
  });

  // Promote the model-provider closure to direct dependencies: the generated
  // lazy graph and public host imports must resolve from the host, including
  // cross-package references such as Event -> Place.
  for (const name of packages) {
    for (const dependency of index.packages.get(name)?.manifest
      .smrtDependencies ?? []) {
      packages.add(dependency);
      if (!index.packages.has(dependency))
        errors.push(
          `model provider dependency "${dependency}" is not resolvable${unresolvedHint(index, dependency)}`,
        );
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    cookbook: errors.length === 0 ? cookbook : undefined,
    packages: [...packages].sort(),
    hostedModels: cookbookApiModelRefs(
      cookbook,
      new Map(
        cookbook.recipes.flatMap((id) => {
          const owner = index.recipes.get(id)?.packageName;
          const entry =
            owner &&
            index.packages
              .get(owner)
              ?.manifest.recipes?.find((recipe) => recipe.id === id);
          return entry ? [[id, entry] as const] : [];
        }),
      ),
    ),
  };
}

/** Cookbook shape needed to plan resolution before validation. */
export function parseForResolution(text: string): {
  recipes: string[];
  features: string[];
  policies: Array<{ objectRef?: string }>;
  models?: {
    packageName?: string;
    lists?: Record<
      string,
      { fields?: Record<string, { type?: string; target?: string }> }
    >;
    fields?: Record<string, Record<string, { type?: string; target?: string }>>;
  };
} {
  try {
    const raw = JSON.parse(text) as Record<string, unknown>;
    const strings = (v: unknown) =>
      Array.isArray(v)
        ? v.filter((x): x is string => typeof x === 'string')
        : [];
    const models =
      typeof raw.models === 'object' &&
      raw.models !== null &&
      !Array.isArray(raw.models)
        ? (raw.models as ReturnType<typeof parseForResolution>['models'])
        : undefined;
    return {
      recipes: strings(raw.recipes),
      features: strings(raw.features),
      policies: Array.isArray(raw.policies)
        ? raw.policies.filter(
            (p): p is { objectRef?: string } =>
              typeof p === 'object' && p !== null,
          )
        : [],
      ...(models ? { models } : {}),
    };
  } catch {
    return { recipes: [], features: [], policies: [] };
  }
}
