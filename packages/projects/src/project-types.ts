import type { HostOperationDefinition } from '@happyvertical/smrt-core/operation-surface';
import { PROJECT_QUESTION_OPERATIONS } from './questions/operations.js';

export interface ProjectTab {
  readonly key: string;
  readonly label: string;
  readonly permission: string;
}

export interface ProjectRecipeMount {
  /** Cookbook recipe ID. The host supplies the project-scoped mount. */
  readonly id: string;
  readonly permission: string;
}

/** An entry in the host's operation surface, scoped to its capability. */
export type ProjectCapabilityOperation = Readonly<
  Pick<HostOperationDefinition, 'name' | 'permission'>
>;

export interface ProjectCapability {
  readonly key: string;
  readonly permission: string;
  readonly tabs?: readonly ProjectTab[];
  readonly recipes?: readonly ProjectRecipeMount[];
  readonly operations?: readonly ProjectCapabilityOperation[];
}

export interface ProjectType {
  readonly key: string;
  readonly label: string;
  readonly capabilities: readonly string[];
}

export interface ProjectCapabilityOverrides {
  readonly enable?: readonly string[];
  readonly disable?: readonly string[];
}

/** Raw application input or stored record, including values from newer hosts. */
export interface ProjectTypeSelection {
  readonly projectTypeKey?: unknown;
  readonly capabilityOverrides?: unknown;
}

export interface ProjectTypeConfiguration {
  readonly projectTypeKey: string | null;
  readonly capabilityOverrides: ProjectCapabilityOverrides | null;
}

export interface ProjectTypeDeclarations {
  readonly capabilities?: readonly ProjectCapability[];
  readonly types?: readonly ProjectType[];
}

export interface ProjectTypeAccess {
  readonly kind: 'capability' | 'tab' | 'recipe' | 'operation';
  readonly capabilityKey: string;
  readonly key: string;
  readonly permission: string;
}

/** The host checks the current principal and the specific project. */
export type ProjectTypePermit = (
  access: ProjectTypeAccess,
) => boolean | Promise<boolean>;

export interface ResolvedProjectType {
  readonly projectType: Pick<ProjectType, 'key' | 'label'> | null;
  readonly capabilities: readonly Required<ProjectCapability>[];
}

const KEY = /^[a-z][a-z0-9]*(?:[.-][a-z][a-z0-9]*)*$/;
const OPERATION = /^[A-Za-z][A-Za-z0-9]*(?:[._-][A-Za-z][A-Za-z0-9]*)*$/;

function invalid(reason: string): never {
  throw new TypeError(`Project types: ${reason}.`);
}

function checkKey(value: unknown, field: string, pattern = KEY): void {
  if (typeof value !== 'string' || !pattern.test(value))
    invalid(`invalid ${field}`);
}

function checkLabel(value: unknown): void {
  if (typeof value !== 'string' || !value.trim()) invalid('invalid label');
}

function unique(seen: Set<string>, key: string, field: string): void {
  if (seen.has(key)) invalid(`duplicate ${field}`);
  seen.add(key);
}

function list<T>(
  values: readonly T[] | undefined,
  field: string,
): readonly T[] {
  if (values === undefined) return [];
  if (!Array.isArray(values)) invalid(`invalid ${field}`);
  return values;
}

function entries<T extends { readonly permission: string }>(
  values: readonly T[] | undefined,
  snapshot: (value: T) => { key: string; entry: T },
  seen: Set<string>,
  field: string,
  pattern = KEY,
): readonly T[] {
  const result = [];
  for (const value of list(values, field)) {
    if (!value || typeof value !== 'object') invalid(`invalid ${field}`);
    const { key, entry } = snapshot(value);
    checkKey(key, field, pattern);
    checkKey(entry.permission, 'permission', OPERATION);
    unique(seen, key, field);
    result.push(Object.freeze(entry));
  }
  return Object.freeze(result);
}

function readOverrides(
  value: unknown,
  capabilities: ReadonlyMap<string, ProjectCapability>,
): ProjectCapabilityOverrides | null {
  if (value == null) return null;
  if (
    typeof value !== 'object' ||
    (Object.getPrototypeOf(value) !== Object.prototype &&
      Object.getPrototypeOf(value) !== null) ||
    Object.keys(value).some((key) => key !== 'enable' && key !== 'disable')
  )
    invalid('invalid capability overrides');

  const seen = new Set<string>();
  const read = (keys: unknown): readonly string[] => {
    if (keys === undefined) return [];
    if (!Array.isArray(keys)) invalid('invalid capability override list');
    const result: string[] = [];
    for (const key of keys) {
      if (typeof key !== 'string' || !capabilities.has(key))
        invalid('unknown capability override');
      unique(seen, key, 'capability override');
      result.push(key);
    }
    return result;
  };
  const overrides = value as ProjectCapabilityOverrides;
  const enable = read(
    Object.hasOwn(overrides, 'enable') ? overrides.enable : undefined,
  );
  const disable = read(
    Object.hasOwn(overrides, 'disable') ? overrides.disable : undefined,
  );
  return {
    ...(enable.length ? { enable } : {}),
    ...(disable.length ? { disable } : {}),
  };
}

/**
 * Build a host-local registry from trusted declarations. Host permission
 * callbacks apply to every projection and operation, including overrides.
 */
export function createProjectTypeRegistry(
  declarations: ProjectTypeDeclarations = {},
) {
  const capabilities = new Map<string, Required<ProjectCapability>>();
  const types = new Map<string, ProjectType>();
  const tabKeys = new Set<string>();
  const recipeIds = new Set<string>();

  for (const value of list(declarations.capabilities, 'capabilities')) {
    if (!value || typeof value !== 'object') invalid('invalid capability');
    const { key, permission } = value;
    checkKey(key, 'capability key');
    if (capabilities.has(key)) invalid('duplicate capability key');
    checkKey(permission, 'permission', OPERATION);
    const tabs = entries(
      value.tabs,
      ({ key, label, permission }) => ({
        key,
        entry: { key, label, permission },
      }),
      tabKeys,
      'tab key',
    );
    for (const tab of tabs) checkLabel(tab.label);
    capabilities.set(
      key,
      Object.freeze({
        key,
        permission,
        tabs,
        recipes: entries(
          value.recipes,
          ({ id, permission }) => ({ key: id, entry: { id, permission } }),
          recipeIds,
          'recipe ID',
        ),
        operations: entries(
          value.operations,
          ({ name, permission }) => ({
            key: name,
            entry: { name, permission },
          }),
          new Set(),
          'operation name',
          OPERATION,
        ),
      }),
    );
  }

  for (const value of list(declarations.types, 'types')) {
    if (!value || typeof value !== 'object') invalid('invalid project type');
    const { key, label } = value;
    checkKey(key, 'project type key');
    if (types.has(key)) invalid('duplicate project type key');
    checkLabel(label);
    const members = new Set<string>();
    if (!Array.isArray(value.capabilities))
      invalid('invalid preset capabilities');
    for (const member of value.capabilities) {
      if (!capabilities.has(member)) invalid('unknown preset capability');
      unique(members, member, 'preset capability');
    }
    types.set(
      key,
      Object.freeze({ key, label, capabilities: Object.freeze([...members]) }),
    );
  }

  function validateSelection(
    selection: ProjectTypeSelection,
  ): ProjectTypeConfiguration {
    const projectTypeKey = selection.projectTypeKey ?? null;
    if (
      projectTypeKey !== null &&
      (typeof projectTypeKey !== 'string' || !types.has(projectTypeKey))
    )
      invalid('unknown project type key');
    return {
      projectTypeKey,
      capabilityOverrides: readOverrides(
        selection.capabilityOverrides,
        capabilities,
      ),
    };
  }

  function selected(selection: ProjectTypeSelection) {
    try {
      const { projectTypeKey, capabilityOverrides } =
        validateSelection(selection);
      const projectType =
        projectTypeKey === null ? null : (types.get(projectTypeKey) ?? null);
      const keys = new Set([
        ...(projectType?.capabilities ?? []),
        ...(capabilityOverrides?.enable ?? []),
      ]);
      for (const key of capabilityOverrides?.disable ?? []) keys.delete(key);
      return { projectType, keys };
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
      return { projectType: null, keys: new Set<string>() };
    }
  }

  async function allowed(
    permit: ProjectTypePermit | undefined,
    capability: ProjectCapability,
    kind: ProjectTypeAccess['kind'] = 'capability',
    key = capability.key,
    permission = capability.permission,
  ): Promise<boolean> {
    return (
      (await permit?.({
        kind,
        capabilityKey: capability.key,
        key,
        permission,
      })) === true
    );
  }

  return {
    validateSelection,

    /** Resolve navigation and advertised operations for the current viewer. */
    async resolve(
      selection: ProjectTypeSelection,
      permit?: ProjectTypePermit,
    ): Promise<ResolvedProjectType> {
      const { projectType, keys } = selected(selection);
      const visible: Required<ProjectCapability>[] = [];
      for (const [key, capability] of capabilities) {
        if (!keys.has(key) || !(await allowed(permit, capability))) continue;
        const tabs: ProjectTab[] = [];
        const recipes: ProjectRecipeMount[] = [];
        const operations: ProjectCapabilityOperation[] = [];
        for (const tab of capability.tabs)
          if (await allowed(permit, capability, 'tab', tab.key, tab.permission))
            tabs.push(tab);
        for (const recipe of capability.recipes)
          if (
            await allowed(
              permit,
              capability,
              'recipe',
              recipe.id,
              recipe.permission,
            )
          )
            recipes.push(recipe);
        for (const operation of capability.operations)
          if (
            await allowed(
              permit,
              capability,
              'operation',
              operation.name,
              operation.permission,
            )
          )
            operations.push(operation);
        visible.push({ ...capability, tabs, recipes, operations });
      }
      return {
        projectType: projectType
          ? { key: projectType.key, label: projectType.label }
          : null,
        capabilities: visible,
      };
    },

    /** Use inside the host's operation-surface permit hook on every call. */
    async permitOperation(
      selection: ProjectTypeSelection,
      capabilityKey: string,
      operation: ProjectCapabilityOperation,
      permit?: ProjectTypePermit,
    ): Promise<boolean> {
      const capability = capabilities.get(capabilityKey);
      if (!capability || !selected(selection).keys.has(capabilityKey))
        return false;
      const declared = capability.operations.find(
        ({ name }) => name === operation.name,
      );
      if (!declared || declared.permission !== operation.permission)
        return false;
      return (
        (await allowed(permit, capability)) &&
        (await allowed(
          permit,
          capability,
          'operation',
          declared.name,
          declared.permission,
        ))
      );
    },
  };
}

export type ProjectTypeRegistry = ReturnType<typeof createProjectTypeRegistry>;

export const PROJECT_QUESTIONS_RECIPE_ID = 'projects.questions';

const questions: ProjectCapability = {
  key: 'questions',
  permission: 'projectquestions.list',
  tabs: [
    {
      key: 'questions',
      label: 'Questions',
      permission: 'projectquestions.list',
    },
  ],
  recipes: [
    { id: PROJECT_QUESTIONS_RECIPE_ID, permission: 'projectquestions.list' },
  ],
  operations: PROJECT_QUESTION_OPERATIONS.map(({ name, permission }) => ({
    name,
    permission,
  })),
};

function jobCapability(key: string, label: string): ProjectCapability {
  const permission = `projects.${key}.read`;
  return { key, permission, tabs: [{ key, label, permission }] };
}

const JOB_CAPABILITIES = [
  questions,
  jobCapability('work-orders', 'Work orders'),
  jobCapability('materials', 'Materials'),
  jobCapability('supplier-rfqs', 'Supplier RFQs'),
  jobCapability('time', 'Time'),
  jobCapability('job-costing', 'Job costing'),
];

/** A trades-neutral preset. Hosts supply the domain data and mount handlers. */
export const JOB_PROJECT_TYPE: ProjectType = Object.freeze({
  key: 'job',
  label: 'Job',
  capabilities: Object.freeze(JOB_CAPABILITIES.map(({ key }) => key)),
});

/** Add host declarations alongside the job preset. */
export function createDefaultProjectTypeRegistry(
  declarations: ProjectTypeDeclarations = {},
) {
  return createProjectTypeRegistry({
    capabilities: [...JOB_CAPABILITIES, ...(declarations.capabilities ?? [])],
    types: [JOB_PROJECT_TYPE, ...(declarations.types ?? [])],
  });
}
