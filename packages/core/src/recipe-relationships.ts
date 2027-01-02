import type {
  RecipeBindingSlot,
  RecipeDefinition,
  RecipeInterfaceOffer,
  RecipeRelationshipEvent,
  RecipeRelationshipTrigger,
} from '@happyvertical/smrt-types';
import type { OperationSurface } from './operation-surface.js';
import { recipeRelationshipsIssue } from './recipe-relationship-validation.js';

/** The part of a manifest recipe the engine reads (a `RecipeDefinition` fits). */
export type RecipeRelationshipRecipe = Pick<
  RecipeDefinition,
  'id' | 'label' | 'models' | 'nav' | 'requires'
> &
  Partial<
    Pick<
      RecipeDefinition,
      | 'keeps'
      | 'requiresAny'
      | 'relationships'
      | 'relationshipPackage'
      | 'group'
      | 'section'
      | 'options'
      | 'labelKey'
      | 'summaryKey'
    >
  >;

interface RecipeRelationshipDiagnostic {
  severity: 'error' | 'warning';
  code: string;
  path: string;
  message: string;
}

interface RegisteredOffer {
  recipeId: string;
  offerId: string;
  interface: string;
  version: number;
  surface: OperationSurface<string>;
}

/** Evidence from the host's mounted, installed package registry for this scope. */
export interface InstalledRecipeRelationships {
  packageName: string;
  packageVersion: string;
  /** The installed artifact's package manifest entries. */
  recipes: readonly RecipeRelationshipRecipe[];
  offers?: readonly RegisteredOffer[];
  /** Active package source registrations, including the actual execution phase. */
  events?: readonly (RecipeRelationshipEvent & { recipeId: string })[];
  triggers?: readonly (RecipeRelationshipTrigger & { recipeId: string })[];
}

/** Persist this identity in the approved definition, independently of npm versions. */
export interface RecipeOfferChoice {
  packageName: string;
  recipeId: string;
  offerId: string;
  interface: string;
  version: number;
}

export interface RecipeRelationshipSelection {
  recipeId: string;
  bindingId: string;
  /** Null explicitly approves standalone mode for an optional slot. */
  provider: RecipeOfferChoice | null;
}

/** An installed offer verified against its active recipe and mounted surface. */
export interface ResolvedRecipeOffer {
  identity: RecipeOfferChoice;
  packageVersion: string;
  recipe: RecipeRelationshipRecipe;
  operations: Readonly<Record<string, string>>;
  surface: OperationSurface<string>;
}

export interface ResolvedRecipeBinding {
  consumer: RecipeRelationshipRecipe;
  binding: RecipeBindingSlot;
  /** Maps the granted interface operation to its mounted implementation. */
  operations: Readonly<Record<string, string>>;
  provider: ResolvedRecipeOffer;
}

export interface RecipeRelationshipScope {
  tenantId: string;
  /** Qualified models mounted for this tenant and app. */
  modelIds: readonly string[];
  /** Trusted host check of the candidate's tenant, storage, settings and operation grants. */
  authorize: (candidate: ResolvedRecipeBinding) => boolean;
}

export interface RecipeRelationshipPlan {
  /** Verified standalone offers. Hosts still grant direct operation access. */
  offers: readonly ResolvedRecipeOffer[];
  /** Save these choices after owner approval. Revalidate them when reopening. */
  selections: readonly RecipeRelationshipSelection[];
  bindings: readonly ResolvedRecipeBinding[];
  /** Verified attachment intents. Execution is the registered host's responsibility. */
  triggers: readonly {
    recipeId: string;
    packageName: string;
    trigger: RecipeRelationshipTrigger;
  }[];
}

interface RecipeRelationshipChoices {
  recipeId: string;
  bindingId: string;
  providers: readonly RecipeOfferChoice[];
}

export type RecipeRelationshipResult =
  | { ok: true; plan: RecipeRelationshipPlan }
  | {
      ok: false;
      diagnostics: readonly RecipeRelationshipDiagnostic[];
      /** Stable options that a trusted owner can approve for ambiguous slots. */
      availableChoices?: readonly RecipeRelationshipChoices[];
    };

const fieldKey = (recipeId: string, bindingId: string) =>
  JSON.stringify([recipeId, bindingId]);

const effectKey = ({ event, effect }: { event: string; effect: string }) =>
  JSON.stringify([event, effect]);

const ownerOf = (name: string) => name.slice(0, name.lastIndexOf(':'));

function equalData(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (
    !left ||
    typeof left !== 'object' ||
    !right ||
    typeof right !== 'object'
  ) {
    return false;
  }
  if (Array.isArray(left) !== Array.isArray(right)) return false;
  const first = Object.entries(left);
  const other = right as Record<string, unknown>;
  return (
    first.length === Object.keys(other).length &&
    first.every(
      ([key, value]) =>
        Object.hasOwn(other, key) && equalData(value, other[key]),
    )
  );
}

function readProvider(
  pkg: InstalledRecipeRelationships,
  recipe: RecipeRelationshipRecipe,
  offer: RecipeInterfaceOffer,
): ResolvedRecipeOffer | undefined {
  const registrations =
    pkg.offers?.filter(
      (entry) => entry.recipeId === recipe.id && entry.offerId === offer.id,
    ) ?? [];
  const registration = registrations[0];
  if (
    registrations.length !== 1 ||
    registration.interface !== offer.interface ||
    registration.version !== offer.version ||
    typeof registration.surface?.invoke !== 'function' ||
    !Array.isArray(registration.surface.operations) ||
    !Object.values(offer.operations).every(
      (name) =>
        registration.surface.operations.filter(
          (operation) => operation.name === name,
        ).length === 1,
    )
  )
    return undefined;
  return {
    identity: {
      packageName: pkg.packageName,
      recipeId: recipe.id,
      offerId: offer.id,
      interface: offer.interface,
      version: offer.version,
    },
    packageVersion: pkg.packageVersion,
    recipe,
    operations: offer.operations,
    surface: registration.surface,
  };
}

export interface RecipeRelationshipInput {
  activeRecipes: readonly RecipeRelationshipRecipe[];
  installed: readonly InstalledRecipeRelationships[];
  scope: RecipeRelationshipScope;
  /** Complete approved selection when reopening. */
  selections?: readonly RecipeRelationshipSelection[];
  /** Owner choices for a proposal. Unspecified slots may resolve automatically. */
  choices?: readonly RecipeRelationshipSelection[];
  /** Enabled host effects, including legacy dispatch, within this activation scope. */
  legacyEffects?: readonly { event: string; effect: string }[];
}

/** Resolve an application's active recipes against its installed registrations. */
export function resolveActiveRecipeRelationships(
  input: RecipeRelationshipInput,
): RecipeRelationshipResult {
  const diagnostics: RecipeRelationshipDiagnostic[] = [];
  const fail = (code: string, path: string, message: string) =>
    diagnostics.push({ severity: 'error', code, path, message });

  const active = new Map<string, RecipeRelationshipRecipe>();
  for (const recipe of input.activeRecipes) {
    if (active.has(recipe.id)) {
      fail(
        'duplicate_recipe_relationships',
        'recipes',
        'Duplicate active recipe id.',
      );
    }
    active.set(recipe.id, recipe);
    if (recipe.relationships !== undefined) {
      const issue = recipeRelationshipsIssue(
        recipe.relationships,
        recipe.relationshipPackage,
      );
      if (issue || !recipe.relationshipPackage)
        fail(
          'invalid_recipe_relationships',
          `recipes.${recipe.id}.relationships`,
          issue ?? 'A relationship recipe needs declaring package provenance.',
        );
    }
  }
  for (const recipe of active.values()) {
    if (
      recipe.requires.some((id) => !active.has(id)) ||
      recipe.requiresAny?.some((ids) => !ids.some((id) => active.has(id)))
    )
      fail(
        'missing_requirement',
        'recipes',
        `Missing requirement for "${recipe.id}".`,
      );
  }
  if (diagnostics.length) return { ok: false, diagnostics };
  const executable = [...active.values()]
    .filter((recipe) => recipe.relationships)
    .sort((a, b) => a.id.localeCompare(b.id));
  if (executable.length > 0 && !input.scope.tenantId.trim()) {
    fail(
      'relationship_scope',
      'recipes',
      'Executable recipes need a trusted tenant scope.',
    );
  }

  const packages = new Map<string, InstalledRecipeRelationships[]>();
  for (const pkg of input.installed) {
    const matches = packages.get(pkg.packageName) ?? [];
    matches.push(pkg);
    packages.set(pkg.packageName, matches);
  }
  const models = new Set(input.scope.modelIds);
  const verifiedPackages = new Map<string, InstalledRecipeRelationships>();
  const events = new Map<string, RecipeRelationshipEvent>();
  const providers: ResolvedRecipeOffer[] = [];
  for (const recipe of executable) {
    const path = `recipes.${recipe.id}.relationships`;
    const owners = packages.get(recipe.relationshipPackage ?? '') ?? [];
    const pkg = owners[0];
    const manifests =
      pkg?.recipes.filter((entry) => entry.id === recipe.id) ?? [];
    if (
      owners.length !== 1 ||
      !pkg.packageVersion ||
      manifests.length !== 1 ||
      manifests[0].relationshipPackage !== pkg.packageName ||
      !equalData(manifests[0].relationships, recipe.relationships) ||
      !equalData([...manifests[0].models].sort(), [...recipe.models].sort()) ||
      !equalData(
        [...(manifests[0].keeps ?? [])].sort(),
        [...(recipe.keeps ?? [])].sort(),
      ) ||
      ![...recipe.models, ...(recipe.keeps ?? [])].every(
        (model) => ownerOf(model) === pkg.packageName && models.has(model),
      )
    ) {
      fail(
        'unverified_recipe',
        path,
        'Recipe needs one matching installed manifest and its mounted package models.',
      );
      continue;
    }
    verifiedPackages.set(recipe.id, pkg);
    const registrations =
      pkg.events?.filter((entry) => entry.recipeId === recipe.id) ?? [];
    for (const event of recipe.relationships?.emits ?? []) {
      const matches = registrations.filter(
        (entry) => entry.event === event.event,
      );
      if (
        matches.length !== 1 ||
        !equalData(matches[0], { ...event, recipeId: recipe.id })
      ) {
        fail(
          'unverified_recipe_event',
          `${path}.emits`,
          'Source event needs one installed registration with the declared recipe and phase.',
        );
      } else if (events.has(event.event)) {
        fail(
          'duplicate_recipe_event',
          `${path}.emits`,
          'Another active recipe publishes this source event.',
        );
      } else {
        events.set(event.event, event);
      }
    }
    const offers = [...(recipe.relationships?.offers ?? [])].sort((a, b) =>
      a.id.localeCompare(b.id),
    );
    for (const offer of offers) {
      const provider = readProvider(pkg, recipe, offer);
      if (provider) providers.push(provider);
      else
        fail(
          'unverified_offer',
          `${path}.offers.${offer.id}`,
          'Offer needs one compatible registered operation surface.',
        );
    }
  }
  for (const pkg of input.installed) {
    for (const registration of pkg.events ?? []) {
      const recipe = active.get(registration.recipeId);
      if (!recipe) continue;
      if (
        verifiedPackages.get(recipe.id) !== pkg ||
        !recipe.relationships?.emits?.some(
          ({ event }) => event === registration.event,
        )
      ) {
        fail(
          'undeclared_recipe_event',
          `recipes.${recipe.id}.relationships.emits`,
          'Installed source registration needs an active declaration in its own package.',
        );
      }
    }
  }
  if (diagnostics.length) return { ok: false, diagnostics };

  const selections = new Map<string, RecipeRelationshipSelection>();
  if (input.selections && input.choices) {
    fail(
      'conflicting_relationship_selection',
      'recipes',
      'Supply saved selections or proposal choices.',
    );
  }
  for (const selection of input.selections ?? input.choices ?? []) {
    const key = fieldKey(selection.recipeId, selection.bindingId);
    if (selections.has(key)) {
      fail(
        'duplicate_relationship_selection',
        'recipes',
        'A binding has more than one approved choice.',
      );
    }
    selections.set(key, selection);
  }

  const plan: {
    offers: readonly ResolvedRecipeOffer[];
    selections: RecipeRelationshipSelection[];
    bindings: ResolvedRecipeBinding[];
    triggers: RecipeRelationshipPlan['triggers'][number][];
  } = { offers: providers, selections: [], bindings: [], triggers: [] };
  const resolved = new Set<string>();
  const availableChoices: RecipeRelationshipChoices[] = [];
  for (const consumer of executable) {
    for (const binding of [...(consumer.relationships?.bindings ?? [])].sort(
      (a, b) => a.id.localeCompare(b.id),
    )) {
      const key = fieldKey(consumer.id, binding.id);
      const path = `recipes.${consumer.id}.relationships.bindings.${binding.id}`;
      const selected = selections.get(key);
      selections.delete(key);
      if (input.selections && !selected) {
        fail(
          'missing_relationship_selection',
          path,
          'The approved definition does not contain this binding.',
        );
        continue;
      }
      const candidates = providers.filter(
        ({ identity, operations }) =>
          identity.interface === binding.interface &&
          binding.versions.includes(identity.version) &&
          binding.operations.every((name) => Object.hasOwn(operations, name)) &&
          (!selected || equalData(identity, selected.provider)),
      );
      if (
        !binding.required &&
        (selected?.provider === null || (!selected && candidates.length === 0))
      ) {
        plan.selections.push({
          recipeId: consumer.id,
          bindingId: binding.id,
          provider: null,
        });
        continue;
      }
      const allowed = candidates.flatMap((provider) => {
        const candidate: ResolvedRecipeBinding = {
          consumer,
          binding,
          operations: Object.fromEntries(
            binding.operations.map((name) => [name, provider.operations[name]]),
          ),
          provider,
        };
        try {
          return input.scope.authorize(candidate) === true ? [candidate] : [];
        } catch {
          return [];
        }
      });
      if (allowed.length !== 1) {
        if (allowed.length > 1) {
          availableChoices.push({
            recipeId: consumer.id,
            bindingId: binding.id,
            providers: allowed
              .map(({ provider }) => provider.identity)
              .sort(
                (a, b) =>
                  a.recipeId.localeCompare(b.recipeId) ||
                  a.offerId.localeCompare(b.offerId),
              ),
          });
        }
        fail(
          allowed.length > 1
            ? 'ambiguous_recipe_binding'
            : 'unresolved_recipe_binding',
          path,
          allowed.length > 1
            ? 'More than one active compatible provider is allowed. Choose a provider explicitly.'
            : 'No active compatible provider meets the binding and scope requirements.',
        );
        continue;
      }
      plan.bindings.push(allowed[0]);
      plan.selections.push({
        recipeId: consumer.id,
        bindingId: binding.id,
        provider: allowed[0].provider.identity,
      });
      resolved.add(key);
    }
  }
  if (selections.size > 0) {
    fail(
      'unknown_relationship_selection',
      'recipes',
      'An approved binding is missing from the current recipes.',
    );
  }

  const claimed = new Set<string>();
  for (const effect of input.legacyEffects ?? []) {
    const key = effectKey(effect);
    if (claimed.has(key))
      fail(
        'conflicting_recipe_effect',
        'recipes',
        'Multiple enabled legacy effects claim the same event and effect.',
      );
    claimed.add(key);
  }
  for (const recipe of executable) {
    const pkg = verifiedPackages.get(recipe.id);
    for (const trigger of recipe.relationships?.triggers ?? []) {
      if (!resolved.has(fieldKey(recipe.id, trigger.binding))) continue;
      const path = `recipes.${recipe.id}.relationships.triggers.${trigger.implementation}`;
      const event = events.get(trigger.event);
      const matches =
        pkg?.triggers?.filter(
          (entry) =>
            entry.recipeId === recipe.id &&
            entry.implementation === trigger.implementation,
        ) ?? [];
      const expected = { ...trigger, recipeId: recipe.id };
      if (
        !pkg ||
        matches.length !== 1 ||
        !equalData(matches[0], expected) ||
        !event
      ) {
        fail(
          'unverified_recipe_trigger',
          path,
          'Trigger needs a registered source event and one matching package implementation.',
        );
        continue;
      }
      if (trigger.phase !== event.phase) {
        fail(
          'recipe_trigger_phase_mismatch',
          path,
          'Trigger phase must match the verified source event phase.',
        );
        continue;
      }
      const key = effectKey(trigger);
      if (claimed.has(key)) {
        fail(
          'conflicting_recipe_effect',
          path,
          'Another enabled implementation owns this event and effect.',
        );
        continue;
      }
      claimed.add(key);
      plan.triggers.push({
        recipeId: recipe.id,
        packageName: pkg.packageName,
        trigger,
      });
    }
  }
  return diagnostics.length
    ? {
        ok: false,
        diagnostics,
        ...(availableChoices.length ? { availableChoices } : {}),
      }
    : { ok: true, plan };
}
