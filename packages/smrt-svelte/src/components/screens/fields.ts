/**
 * Pure derivation of list / view / edit fields from a manifest-derived
 * collection definition and its resolved field policy (#3718).
 *
 * Mirrors smrt-fields' `ObjectForm` selection rule: a field renders only when
 * it is in BOTH the generated web definition and the resolved policy, so
 * sensitive, transient and read-permission-gated fields (which the policy
 * resolver omits) can never appear on a generated screen. Without a policy the
 * code seed applies: the manifest `ui` hints and the cold-start rule (no
 * `basic` markers anywhere => everything basic; any marker => unmarked fields
 * advanced).
 */

import {
  fieldLabelMessageKey,
  modelLabelMessageKey,
  modelPluralLabelMessageKey,
} from '@happyvertical/smrt-core/ui-metadata';
import { M } from '../../i18n/strings.screens.js';
import { screenReferenceTarget } from './references.js';
import {
  deriveFieldRoles,
  type FieldRole,
  isCalculatedTotal,
} from './roles.js';
import type {
  ScreenCollectionDefinition,
  ScreenField,
  ScreenFieldDefinition,
  ScreenInputKind,
  ScreenMode,
  ScreenPolicy,
  ScreenReferenceSources,
} from './types.js';

/** Managed by the platform; never editable and never a default column. */
const SYSTEM_FIELDS: ReadonlySet<string> = new Set([
  'id',
  'tenantId',
  'createdAt',
  'updatedAt',
  'createdBy',
  'updatedBy',
  // Shared-table models list the timestamp columns by their stored names.
  'created_at',
  'updated_at',
]);

/** System timestamps that are informative (read-only) on a record view. */
const META_TIMESTAMP_FIELDS: readonly string[] = ['createdAt', 'updatedAt'];

/** Columns shown by default on a list when the policy marks many basic. */
export const DEFAULT_MAX_LIST_COLUMNS = 6;

export interface DeriveScreenFieldsOptions {
  translate?: (key: string) => string;
  hasMessage?: (key: string) => boolean;
  mode: ScreenMode;
  /** Navigable references available in this app; inline prerequisites stay inline. */
  references?: ScreenReferenceSources;
  /**
   * Explicit field names, in the order given. Hidden fields, fields outside
   * the policy, and non-editable system fields are still dropped.
   */
  include?: readonly string[];
  /** Field names to drop. */
  exclude?: readonly string[];
  /** List mode only: cap on default columns (`include` is never capped). */
  maxListColumns?: number;
}

/** `dueDate` -> `Due date`; reference fields drop a trailing `Id`. */
export function humanizeFieldName(name: string): string {
  const spaced = name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim();
  if (spaced === '') return name;
  const lower = spaced.toLowerCase();
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

/** Default label of a field: reference fields drop a trailing `Id`. */
export function humanizeLabel(
  name: string,
  definition: ScreenFieldDefinition,
): string {
  if (
    (definition.type === 'foreignKey' ||
      definition.type === 'crossPackageRef') &&
    /.[a-z]Id$/.test(name)
  ) {
    return humanizeFieldName(name.slice(0, -2));
  }
  return humanizeFieldName(name);
}

/** Conservative English label fallback; cookbook singularLabel wins for irregular nouns. */
export function singularScreenLabel(label: string): string {
  if (/(?:series|species|news|status)$/i.test(label)) return label;
  if (/ies$/i.test(label)) return `${label.slice(0, -3)}y`;
  if (/(?:sses|xes|zes|ches|shes)$/i.test(label)) return label.slice(0, -2);
  if (/[^s]s$/i.test(label)) return label.slice(0, -1);
  return label;
}

/** Literal captions win; known qualified stock captions use the current translator. */
export function screenTitles(
  definition: ScreenCollectionDefinition,
  options: Pick<DeriveScreenFieldsOptions, 'translate' | 'hasMessage'> = {},
): { singular: string; plural: string } {
  const fallbackSingular = humanizeFieldName(definition.className);
  const last = fallbackSingular.slice(-1);
  const fallbackPlural = /(s|x|z|ch|sh)$/i.test(fallbackSingular)
    ? `${fallbackSingular}es`
    : /[^aeiou]y$/i.test(fallbackSingular)
      ? `${fallbackSingular.slice(0, -1)}ies`
      : last === ''
        ? fallbackSingular
        : `${fallbackSingular}s`;
  const localized = (key: string | undefined, fallback: string) =>
    key && options.translate && options.hasMessage?.(key)
      ? options.translate(key)
      : fallback;
  const literalPlural =
    typeof definition.label === 'string' ? definition.label : undefined;
  return {
    singular:
      typeof definition.singularLabel === 'string'
        ? definition.singularLabel
        : typeof literalPlural === 'string'
          ? singularScreenLabel(literalPlural)
          : localized(
              modelLabelMessageKey(definition.objectRef),
              fallbackSingular,
            ),
    plural:
      typeof literalPlural === 'string'
        ? definition.label!
        : localized(
            modelPluralLabelMessageKey(definition.objectRef),
            fallbackPlural,
          ),
  };
}

const stockActionTitles = new WeakMap<
  ScreenCollectionDefinition,
  { singular: boolean; plural: boolean }
>();

/** Retain server-generated cookbook caption provenance outside the definition. */
export function registerStockScreenTitles(
  definition: ScreenCollectionDefinition,
  stock: { singular: boolean; plural: boolean },
): ScreenCollectionDefinition {
  stockActionTitles.set(definition, stock);
  return definition;
}

/** Action templates keep caller captions exact and retain the stock noun forms. */
export function screenActionName(
  definition: ScreenCollectionDefinition,
  caption: string,
  count: 'singular' | 'plural',
): string {
  const authored =
    typeof definition.label === 'string' ||
    (count === 'singular' && typeof definition.singularLabel === 'string');
  return authored && !stockActionTitles.get(definition)?.[count]
    ? caption
    : caption.toLowerCase();
}

/** Only an actual owning enum member may use its supplied presentation hint. */
export function screenEnumLabel(
  value: string,
  field: Pick<ScreenFieldDefinition, 'enum' | 'enumLabels' | 'enumLabelKeys'>,
  options: Pick<DeriveScreenFieldsOptions, 'translate' | 'hasMessage'> = {},
  fallback: (value: string) => string = (value) => value,
): string {
  if (!field.enum && !field.enumLabels && !field.enumLabelKeys)
    return fallback(value);
  const member = field.enum
    ? field.enum.some((choice) => String(choice) === value)
    : (field.enumLabels && Object.hasOwn(field.enumLabels, value)) ||
      (field.enumLabelKeys && Object.hasOwn(field.enumLabelKeys, value));
  if (!member) return value;
  if (
    field.enumLabels &&
    Object.hasOwn(field.enumLabels, value) &&
    typeof field.enumLabels[value] === 'string'
  )
    return field.enumLabels[value];
  const key =
    field.enumLabelKeys && Object.hasOwn(field.enumLabelKeys, value)
      ? field.enumLabelKeys[value]
      : undefined;
  return typeof key === 'string' &&
    options.translate &&
    options.hasMessage?.(key)
    ? options.translate(key)
    : fallback(value);
}

/**
 * Which control renders a field, from its wire type, its `enum`, its widget
 * hint and its roles (`deriveFieldRoles`): a text or number field with an
 * `enum` is a `select`; an INTEGER field with the `money` role (an explicit role, a
 * `format: 'money'` hint, the legacy `ui.widget: 'currency'`, or a money
 * name like `totalAmount`) is `money`. Without `roles`, only the
 * definition's own hints count.
 */
export function inputKindFor(
  definition: ScreenFieldDefinition,
  roles?: readonly FieldRole[],
): ScreenInputKind {
  const widget = definition.ui?.widget;
  if (
    ['text', 'integer', 'decimal'].includes(definition.type) &&
    definition.enum?.length
  )
    return 'select';
  if (definition.type === 'text') {
    if (widget === 'textarea') return 'textarea';
    if (widget === 'email') return 'email';
    if (widget === 'url') return 'url';
    if (widget === 'phone') return 'tel';
    return 'text';
  }
  // Money is integer minor units only; a currency hint on a decimal is a
  // plain decimal (rates and confidences are the only decimals).
  if (definition.type === 'integer') {
    const money =
      roles?.includes('money') ??
      (widget === 'currency' ||
        (definition.format ?? definition.ui?.format) === 'money');
    return money ? 'money' : 'integer';
  }
  switch (definition.type) {
    case 'decimal':
      return 'decimal';
    case 'boolean':
      return 'boolean';
    case 'datetime':
      return 'datetime';
    case 'json':
      return 'json';
    default:
      return 'reference';
  }
}

function isRequired(
  definition: ScreenFieldDefinition,
  policyRequired: boolean | undefined,
): boolean {
  if (policyRequired !== undefined) return policyRequired;
  return definition.required === true && definition.nullable !== true;
}

/**
 * Mismatch between a definition and a policy, or `null` when they belong
 * together. Components surface this instead of rendering the wrong object.
 */
export function screenSourceError(
  definition: ScreenCollectionDefinition,
  policy: ScreenPolicy | undefined | null,
): string | null {
  if (policy && policy.objectRef !== definition.objectRef) {
    return `Field policy is for '${policy.objectRef}', not '${definition.objectRef}'.`;
  }
  return null;
}

/** Presentation for the existing structural mismatch guard. */
export function screenPolicyErrorText(
  definition: ScreenCollectionDefinition,
  policy: ScreenPolicy | undefined | null,
  translate: (key: string, variables: Record<string, string>) => string,
): string | null {
  return policy && screenSourceError(definition, policy)
    ? translate(M['ui.screens.policy_mismatch'], {
        policyObject: policy.objectRef,
        screenObject: definition.objectRef,
      })
    : null;
}

interface Candidate {
  name: string;
  definition: ScreenFieldDefinition;
  index: number;
}

function isDeclaredName(name: string): boolean {
  return !name.startsWith('_') && !name.startsWith('$');
}

function seedBasicSet(candidates: readonly Candidate[]): ReadonlySet<string> {
  const hasMarkers = candidates.some((c) => c.definition.ui?.basic === true);
  const basic = new Set<string>();
  for (const c of candidates) {
    if (c.definition.ui?.hidden === true) continue;
    if (c.definition.ui?.basic === true) basic.add(c.name);
    else if (c.definition.ui?.basic !== false && !hasMarkers) basic.add(c.name);
  }
  return basic;
}

/** Order by explicit `order` (nulls last), then declaration order. */
function byOrder(
  a: { order: number | null; index: number },
  b: { order: number | null; index: number },
): number {
  return (
    (a.order ?? Number.MAX_SAFE_INTEGER) -
      (b.order ?? Number.MAX_SAFE_INTEGER) || a.index - b.index
  );
}

/**
 * Select and decorate the fields one screen shows.
 *
 * - `edit`: basic and advanced tiers, system fields never.
 * - `view`: basic and advanced tiers, then `createdAt`/`updatedAt` as
 *   read-only advanced meta when the definition has them.
 * - `list`: basic tier only, without long text, JSON columns,
 *   capped at {@link DEFAULT_MAX_LIST_COLUMNS}; `include` overrides all of it.
 */
export function deriveScreenFields(
  definition: ScreenCollectionDefinition,
  policy: ScreenPolicy | undefined | null,
  options: DeriveScreenFieldsOptions,
): ScreenField[] {
  const { mode, include, exclude } = options;
  const excluded = new Set(exclude ?? []);

  const inlineLinks = new Set(
    Object.values(definition.fields).flatMap((field) =>
      field.writeThrough ? [field.writeThrough] : [],
    ),
  );
  const candidates: Candidate[] = Object.entries(definition.fields)
    .map(([name, fieldDefinition], index) => ({
      name,
      definition: fieldDefinition,
      index,
    }))
    .filter(
      (c) =>
        isDeclaredName(c.name) &&
        !SYSTEM_FIELDS.has(c.name) &&
        c.name !== definition.idField &&
        !(
          inlineLinks.has(c.name) &&
          options.references &&
          !screenReferenceTarget(
            definition,
            { name: c.name },
            options.references,
          )
        ),
    );

  const seedBasic = policy ? null : seedBasicSet(candidates);
  const roles = deriveFieldRoles(definition);

  const decorate = (c: Candidate): ScreenField | null => {
    const policyField = policy?.fields[c.name];
    if (policy && !policyField) return null;
    const tier = policyField
      ? policyField.visibility
      : c.definition.ui?.hidden === true
        ? 'hidden'
        : seedBasic?.has(c.name)
          ? 'basic'
          : 'advanced';
    if (tier === 'hidden') return null;
    const label =
      typeof policyField?.label === 'string'
        ? policyField.label.trim()
        : undefined;
    const definitionLabel =
      typeof c.definition.label === 'string' ? c.definition.label : undefined;
    const help = policyField?.help ?? c.definition.description ?? null;
    const fallbackLabel =
      label ??
      definitionLabel ??
      (c.name === definition.displayLabelField &&
      definition.displayLabelProjection
        ? 'Name'
        : humanizeLabel(c.name, c.definition));
    const labelKey =
      label !== undefined
        ? policyField?.labelKey
        : definitionLabel !== undefined
          ? undefined
          : Object.hasOwn(c.definition, 'labelKey')
            ? (c.definition.labelKey ?? undefined)
            : c.name === definition.displayLabelField &&
                definition.displayLabelProjection
              ? 'ui.screens.name'
              : fieldLabelMessageKey(definition.objectRef, c.name);
    const helpKey =
      policyField?.help != null
        ? policyField.helpKey
        : (c.definition.descriptionKey ?? undefined);
    const localized = (key: string | undefined, fallback: string | null) =>
      key && options.translate && options.hasMessage?.(key)
        ? options.translate(key)
        : fallback;
    const fieldRoles = roles[c.name] ?? [];
    const kind = inputKindFor(c.definition, fieldRoles);
    // The server refuses a read-only field, so a form leaves it out. A total
    // it calculates stays, so nobody looks for where to type it.
    if (
      mode === 'edit' &&
      c.definition.readonly === true &&
      !isCalculatedTotal({ kind, definition: c.definition, roles: fieldRoles })
    )
      return null;
    return {
      name: c.name,
      readOnly:
        c.definition.readonly === true || policyField?.readOnly === true,
      label: localized(labelKey, fallbackLabel) ?? fallbackLabel,
      help: help && help.trim() !== '' ? localized(helpKey, help) : null,
      type: c.definition.type,
      kind,
      // A record named through a linked contact is nameless without this one.
      // Choosing an existing contact instead lifts it (see `parseDraft`). A
      // resolved policy always says `required: false` here, so it cannot lift it.
      required:
        isRequired(c.definition, policyField?.required) ||
        (!!c.definition.writeThrough &&
          c.definition.writeThrough ===
            definition.displayLabelProjection?.via &&
          c.name === definition.displayLabelProjection.field),
      tier,
      group: policyField?.group ?? c.definition.ui?.group ?? null,
      order: policyField?.order ?? c.definition.ui?.order ?? null,
      definition: c.definition,
      roles: fieldRoles,
      ...(kind === 'select'
        ? { options: (c.definition.enum ?? []).map(String) }
        : {}),
    };
  };

  const decorated = candidates
    .map((c) => ({ c, field: decorate(c) }))
    .filter((e): e is { c: Candidate; field: ScreenField } => e.field !== null)
    .filter((e) => !excluded.has(e.c.name));

  const meta = (name: string): ScreenField | null => {
    const fieldDefinition = definition.fields[name];
    if (!fieldDefinition || excluded.has(name)) return null;
    const policyField = policy?.fields[name];
    if (policyField?.visibility === 'hidden') return null;
    const policyLabel =
      typeof policyField?.label === 'string'
        ? policyField.label.trim()
        : undefined;
    const definitionLabel =
      typeof fieldDefinition.label === 'string'
        ? fieldDefinition.label
        : undefined;
    const fallbackLabel =
      policyLabel ?? definitionLabel ?? humanizeFieldName(name);
    const labelKey =
      policyLabel !== undefined
        ? policyField?.labelKey
        : definitionLabel !== undefined
          ? undefined
          : Object.hasOwn(fieldDefinition, 'labelKey') &&
              typeof fieldDefinition.labelKey === 'string'
            ? fieldDefinition.labelKey
            : undefined;
    return {
      name,
      label:
        labelKey && options.translate && options.hasMessage?.(labelKey)
          ? options.translate(labelKey)
          : fallbackLabel,
      help: null,
      type: fieldDefinition.type,
      kind: 'datetime',
      required: false,
      tier: 'advanced',
      group: null,
      order: null,
      definition: fieldDefinition,
      roles: roles[name] ?? [],
    };
  };

  if (include) {
    const byName = new Map(decorated.map((e) => [e.c.name, e.field]));
    const picked: ScreenField[] = [];
    for (const name of include) {
      if (excluded.has(name)) continue;
      if (mode !== 'edit' && META_TIMESTAMP_FIELDS.includes(name)) {
        const metaField = meta(name);
        if (metaField) picked.push(metaField);
        continue;
      }
      const field = byName.get(name);
      if (field) picked.push(field);
    }
    return picked;
  }

  const ordered = decorated
    .map((e) => e.field)
    .map((field, position) => ({
      field,
      order: field.order,
      index:
        mode === 'list' && field.name === definition.displayLabelField
          ? -1
          : position,
    }))
    .sort(byOrder)
    .map((e) => e.field);

  if (mode === 'list') {
    const declared = definition.listFields;
    const safe = ordered.filter(
      (f) =>
        f.kind !== 'json' &&
        f.kind !== 'textarea' &&
        !/(?:hash|json|authority|provenance|external|synced|revision|metadata|historical|credited|backend|journal)/i.test(
          f.name,
        ) &&
        !(f.type === 'text' && /Id$/.test(f.name)),
    );
    const byName = new Map(safe.map((f) => [f.name, f]));
    const humanName =
      definition.displayLabelField ??
      safe.find((f) => f.roles?.includes('title'))?.name ??
      safe.find((f) => f.roles?.includes('identifier'))?.name ??
      safe.find((f) => f.kind === 'reference')?.name;
    const preferred = [humanName, ...(declared ?? [])].filter(
      (name): name is string => !!name,
    );
    const selected = preferred.flatMap((name) =>
      byName.has(name) ? [byName.get(name)!] : [],
    );
    const remaining = declared
      ? []
      : safe.filter((f) => !preferred.includes(f.name) && f.tier === 'basic');
    const cap = options.maxListColumns ?? DEFAULT_MAX_LIST_COLUMNS;
    return [...new Set(selected), ...remaining].slice(0, Math.max(0, cap));
  }

  if (mode === 'view') {
    const metas = META_TIMESTAMP_FIELDS.map(meta).filter(
      (f): f is ScreenField => f !== null,
    );
    return [...ordered, ...metas];
  }

  if (mode === 'edit') {
    for (const field of ordered) {
      if (
        field.required ||
        field.roles?.includes('title') ||
        field.roles?.includes('identifier')
      )
        field.tier = 'basic';
    }
    if (!ordered.some((f) => f.tier === 'basic') && ordered.length)
      ordered[0].tier = 'basic';
  }
  return ordered;
}

/** Group fields preserving first-seen group order; ungrouped is `null`. */
export function groupScreenFields(
  fields: readonly ScreenField[],
): Array<[string | null, ScreenField[]]> {
  const groups = new Map<string | null, ScreenField[]>();
  for (const field of fields) {
    const bucket = groups.get(field.group) ?? [];
    bucket.push(field);
    groups.set(field.group, bucket);
  }
  return [...groups.entries()];
}
