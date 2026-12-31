// The recipes an app may turn on (#6516). One is written here by hand
// (people). The rest are read from the manifests of the SMRT packages a host
// was told it may offer (`HostOptions.packages`): this file names none.
//
// A host thread only reads a package's `manifest.json`; it never imports the
// package. An app worker is handed the entries of the recipes its own
// definition has on (`workerData.recipes`) and imports those packages alone,
// so an app with no package recipe loads nothing more than before.
//
// Kept apart from definition.ts, which the worker handle must not pull in.

import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { workerData } from 'node:worker_threads';
import type { FieldDef, FieldType } from './definition.ts';

export interface RecipeModel {
  /** Qualified name of the shipped class. */
  parent: string;
  /** The shipped class's table, which the app model shares. */
  table: string;
  /**
   * Class name the app model is registered under. The people recipe's cannot
   * be `Profile` yet: a second class named `Profile` makes the real package's
   * own `Person`/`Organization` subclasses lose their STI base in the registry
   * (see AGENTS.md, "Known core gap"). A package recipe's model keeps the
   * shipped name, which core's `replaces` requires.
   */
  className: string;
  /** Fields the shipped class already has, in app terms. */
  builtIn: Record<string, FieldDef>;
  /**
   * The app model takes the shipped model's place in the worker's registry
   * (core's `replaces`) instead of being a subclass beside it: the rows the
   * package's own code writes and the rows the app writes are one list.
   */
  replaces?: boolean;
  /**
   * The record actions the package allows from outside its own operations
   * (its `api.include`). Absent: all of them.
   */
  actions?: string[];
  /** A new row is given the default person type. */
  personType?: boolean;
}

export interface Recipe {
  /** Shipped classes whose tables are created first, in link order. */
  tables: string[];
  models: Record<string, RecipeModel>;
  /** What a person sees it called. */
  label?: string;
  /** The package a manifest recipe comes from. Absent on a hand-written one. */
  package?: { name: string; version: string };
  /** Modules that register the package's classes, as file URLs, in order. */
  modules?: string[];
  /** Recipes that must be on first. */
  requires?: string[];
  /** Alternatives: one id of each inner list must be on. */
  requiresAny?: string[][];
  /**
   * Shipped classes (qualified) whose lists this recipe keeps to its
   * package's operations while it is on; they may be another recipe's.
   */
  keeps?: string[];
  /** The recipe's operations: `[module file URL, export name]`. */
  operationSurface?: [module: string, exportName: string];
  /**
   * The recipe as its package's manifest declares it: what it offers other
   * recipes, what it needs from them and which of its operations call
   * theirs. Core's resolver checks these against what is mounted before one
   * recipe's operation may call another's.
   */
  declared?: DeclaredRecipe;
}

/** The part of a manifest recipe entry core's relationship resolver reads. */
export interface DeclaredRecipe {
  id: string;
  label: string;
  /** Qualified names of the recipe's models. */
  models: string[];
  requires: string[];
  requiresAny?: string[][];
  relationships?: unknown;
  relationshipPackage?: string;
}

export const RECIPES: Record<string, Recipe> = {
  profiles: {
    tables: [
      '@happyvertical/smrt-profiles:ProfileType',
      '@happyvertical/smrt-profiles:Profile',
    ],
    models: {
      Profile: {
        parent: '@happyvertical/smrt-profiles:Profile',
        table: 'profiles',
        className: 'Profile',
        personType: true,
        builtIn: {
          name: { type: 'text', required: true },
          email: { type: 'text' },
          description: { type: 'text' },
        },
      },
    },
  },
};

// ---------- reading a package's manifest (host thread) ----------

interface ManifestField {
  type?: string;
  required?: boolean;
  default?: unknown;
  description?: string;
}
interface ManifestObject {
  className?: string;
  /** The class it extends, by class name. */
  extends?: string;
  importPath?: string;
  collectionOf?: string;
  fields?: Record<string, ManifestField>;
  decoratorConfig?: { api?: false | { include?: unknown; exclude?: unknown } };
  schema?: {
    tableName?: string;
    columns?: Record<string, { foreignKey?: { table?: string } }>;
  };
}
interface ManifestRecipe {
  id?: unknown;
  label?: unknown;
  models?: unknown;
  requires?: unknown;
  requiresAny?: unknown;
  keeps?: unknown;
  operationSurface?: unknown;
  relationships?: unknown;
  relationshipPackage?: unknown;
  /** Per model (qualified name): the recipe's narrowing of what it exposes. */
  options?: Record<
    string,
    { exposure?: { api?: false | { exclude?: unknown } } } | undefined
  >;
}

/** The record actions a list has when its package names none. */
const RECORD_ACTIONS = ['list', 'get', 'create', 'update', 'delete'] as const;
interface PackageManifest {
  packageName: string;
  packageVersion: string;
  smrtDependencies?: string[];
  objects: Record<string, ManifestObject>;
  recipes?: ManifestRecipe[];
}

/** Manifest field types in the app definition's terms. */
const FIELD_TYPES: Record<string, FieldType> = {
  text: 'text',
  integer: 'integer',
  decimal: 'number',
  boolean: 'boolean',
  json: 'json',
  // A link or a moment is shown as the package stores it. Mapping links to the
  // definition's `reference` type (a picker) belongs with the screens.
  datetime: 'text',
  date: 'text',
  foreignKey: 'text',
  crossPackageRef: 'text',
};
/** Columns the framework fills in. */
const FRAMEWORK_FIELDS = new Set([
  'id',
  'slug',
  'context',
  'tenantId',
  'createdAt',
  'updatedAt',
  'created_at',
  'updated_at',
]);

function builtInFields(object: ManifestObject): Record<string, FieldDef> {
  const out: Record<string, FieldDef> = {};
  for (const [name, field] of Object.entries(object.fields ?? {})) {
    const type = FIELD_TYPES[String(field.type)];
    if (!type || FRAMEWORK_FIELDS.has(name)) continue;
    out[name] = {
      type,
      // A field with a default is filled in for a row that leaves it out.
      ...(field.required && field.default === undefined
        ? { required: true }
        : {}),
      ...(field.description ? { label: field.description } : {}),
    };
  }
  return out;
}

const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];

/** A model class of the package (not its collection) that owns a table. */
const isModel = (o: ManifestObject) =>
  o.collectionOf === undefined && !!o.schema?.tableName && !!o.className;

/**
 * The lists a recipe keeps (`keeps` in its manifest): models of its own
 * package, with the classes each extends. A list of a parent class shows the
 * child's rows too (every contract, the orders among them), so an edit there
 * would change a kept row: it is kept with it. A name that is not a model of
 * this package keeps nothing here; the scanner refuses it where it is written.
 */
function kept(manifest: PackageManifest, declared: unknown): string[] {
  const out = new Set<string>();
  for (const qn of strings(declared)) {
    let at: string | undefined = qn;
    while (at && Object.hasOwn(manifest.objects, at) && !out.has(at)) {
      const object: ManifestObject = manifest.objects[at];
      if (!isModel(object)) break;
      out.add(at);
      at = object.extends
        ? `${manifest.packageName}:${object.extends}`
        : undefined;
    }
  }
  return [...out];
}

/**
 * A table that points at another is made after it: PostgreSQL refuses a link
 * to a table that is not there yet. Links in a loop keep their listed order.
 */
function inLinkOrder(models: Array<[string, ManifestObject]>): string[] {
  const byTable = new Map<string, string[]>();
  const byName = new Map(models);
  for (const [qn, o] of models) {
    const table = o.schema?.tableName as string;
    byTable.set(table, [...(byTable.get(table) ?? []), qn]);
  }
  const out: string[] = [];
  const seen = new Set<string>();
  const visit = (qn: string) => {
    if (seen.has(qn)) return;
    seen.add(qn);
    const o = byName.get(qn) as ManifestObject;
    for (const column of Object.values(o.schema?.columns ?? {})) {
      const target = column?.foreignKey?.table;
      if (target && target !== o.schema?.tableName)
        for (const other of byTable.get(target) ?? []) visit(other);
    }
    out.push(qn);
  };
  for (const [qn] of models) visit(qn);
  return out;
}

/** The folder of the package that owns `file` (the nearest `package.json` named `name`). */
function packageRoot(file: string, name: string): string {
  for (let dir = dirname(file); ; dir = dirname(dir)) {
    const json = join(dir, 'package.json');
    if (existsSync(json)) {
      const found = JSON.parse(readFileSync(json, 'utf8')) as { name?: string };
      if (found.name === name) return dir;
    }
    if (dir === dirname(dir))
      throw new Error(`${name}: could not find its package folder`);
  }
}

/**
 * The file an ES `import` of `specifier` (the package `name`, or a subpath of
 * it) loads: the package's `exports` entry under the `import`, `node` or
 * `default` condition. Node only resolves an import from the importing module,
 * and a worker imports from the engine's own folder, so the host works out the
 * file here and hands the worker its URL.
 */
function importTarget(root: string, name: string, specifier: string): string {
  const subpath = `.${specifier.slice(name.length)}`;
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
    exports?: unknown;
  };
  const pick = (entry: unknown): string | undefined => {
    if (typeof entry === 'string') return entry;
    if (!entry || typeof entry !== 'object') return undefined;
    for (const condition of ['import', 'node', 'default']) {
      const found = pick((entry as Record<string, unknown>)[condition]);
      if (found) return found;
    }
    return undefined;
  };
  const exports = pkg.exports as Record<string, unknown> | undefined;
  const target = pick(
    exports && Object.keys(exports).some((k) => k.startsWith('.'))
      ? exports[subpath]
      : subpath === '.'
        ? exports
        : undefined,
  );
  if (!target) throw new Error(`${specifier} is not something ${name} exports`);
  return pathToFileURL(join(root, target)).href;
}

/**
 * Read the manifests of `packages` (package names) and add the recipes they
 * declare to {@link RECIPES}. Each is found like any import, from `from`
 * (default: this file), through its `./manifest` export. Run on the host
 * thread before a definition that uses them is loaded; calling it again with
 * the same packages changes nothing.
 */
export function installRecipePackages(
  packages: readonly string[],
  from: URL | string = import.meta.url,
): void {
  const require = createRequire(from);
  const roots = new Map<string, string>();
  const read = packages.map((name) => {
    let file: string;
    try {
      file = require.resolve(`${name}/manifest`);
    } catch (cause) {
      throw new Error(
        `${name} is not installed where this app runs, or publishes no manifest`,
        { cause },
      );
    }
    const manifest = JSON.parse(readFileSync(file, 'utf8')) as PackageManifest;
    if (manifest.packageName !== name)
      throw new Error(`${name}: its manifest names ${manifest.packageName}`);
    roots.set(name, packageRoot(file, name));
    return manifest;
  });
  const byName = new Map(read.map((m) => [m.packageName, m]));

  /** The offered packages `m` builds on, deepest first, then `m` itself. */
  const withNeeds = (m: PackageManifest, seen = new Set<string>()) => {
    const out: PackageManifest[] = [];
    if (seen.has(m.packageName)) return out;
    seen.add(m.packageName);
    for (const dep of m.smrtDependencies ?? []) {
      const found = byName.get(dep);
      if (found) out.push(...withNeeds(found, seen));
    }
    out.push(m);
    return out;
  };
  /** The file URL of a module of one of the offered packages. */
  const urlOf = (specifier: string) => {
    const owner = [...roots.keys()]
      .filter((name) => specifier === name || specifier.startsWith(`${name}/`))
      .sort((a, b) => b.length - a.length)[0];
    if (!owner) throw new Error(`${specifier} is not an offered package`);
    return importTarget(roots.get(owner) as string, owner, specifier);
  };

  for (const manifest of read) {
    const needs = withNeeds(manifest);
    const models = needs.flatMap((p) =>
      Object.entries(p.objects).filter(([, o]) => isModel(o)),
    );
    const modules = [
      ...new Set(
        models.map(([, o]) => o.importPath).filter((p): p is string => !!p),
      ),
    ].map(urlOf);
    for (const recipe of manifest.recipes ?? []) {
      if (typeof recipe.id !== 'string') continue;
      const entry: Recipe = {
        tables: inLinkOrder(models),
        models: {},
        package: {
          name: manifest.packageName,
          version: manifest.packageVersion,
        },
        modules,
        requires: strings(recipe.requires),
        requiresAny: (Array.isArray(recipe.requiresAny)
          ? recipe.requiresAny
          : []
        ).map(strings),
        ...(typeof recipe.label === 'string' ? { label: recipe.label } : {}),
        ...(kept(manifest, recipe.keeps).length
          ? { keeps: kept(manifest, recipe.keeps) }
          : {}),
      };
      for (const qn of strings(recipe.models)) {
        const object = manifest.objects[qn];
        const api = object?.decoratorConfig?.api;
        // The recipe may narrow what its model declares, never widen it.
        const narrowed = recipe.options?.[qn]?.exposure?.api;
        // A model closed to every generated surface, by itself or by the
        // recipe, is the package's own bookkeeping: a table, not a list.
        if (!object || !isModel(object) || api === false || narrowed === false)
          continue;
        const without = new Set([
          ...strings(api ? api.exclude : undefined),
          ...strings(narrowed ? narrowed.exclude : undefined),
        ]);
        const include =
          api && Array.isArray(api.include)
            ? strings(api.include)
            : without.size
              ? [...RECORD_ACTIONS]
              : null;
        entry.models[object.className as string] = {
          parent: qn,
          table: object.schema?.tableName as string,
          className: object.className as string,
          builtIn: builtInFields(object),
          replaces: true,
          ...(include
            ? { actions: include.filter((action) => !without.has(action)) }
            : {}),
        };
      }
      entry.declared = {
        id: recipe.id,
        label: entry.label ?? recipe.id,
        models: strings(recipe.models),
        requires: entry.requires ?? [],
        ...(entry.requiresAny?.length
          ? { requiresAny: entry.requiresAny }
          : {}),
        ...(recipe.relationships && typeof recipe.relationships === 'object'
          ? { relationships: recipe.relationships }
          : {}),
        ...(typeof recipe.relationshipPackage === 'string'
          ? { relationshipPackage: recipe.relationshipPackage }
          : {}),
      };
      if (typeof recipe.operationSurface === 'string') {
        const at = recipe.operationSurface.lastIndexOf('#');
        entry.operationSurface = [
          urlOf(recipe.operationSurface.slice(0, at)),
          recipe.operationSurface.slice(at + 1),
        ];
      }
      RECIPES[recipe.id] = entry;
    }
  }
}

/** The package recipes among `ids`, as plain data for a worker's `workerData`. */
export function recipeCatalogFor(
  ids: readonly string[] | undefined,
): Record<string, Recipe> {
  const out: Record<string, Recipe> = {};
  for (const id of ids ?? [])
    if (Object.hasOwn(RECIPES, id) && RECIPES[id].package)
      out[id] = RECIPES[id];
  return out;
}

/** Does this recipe come from a package (as opposed to being written here)? */
export const isPackageRecipe = (id: string): boolean =>
  Object.hasOwn(RECIPES, id) && !!RECIPES[id].package;

// An app worker: the recipes its definition has on, read by the host.
if (workerData?.appWorker && workerData.recipes)
  Object.assign(RECIPES, workerData.recipes as Record<string, Recipe>);
