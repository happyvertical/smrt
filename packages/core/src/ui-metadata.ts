/**
 * Presentation metadata helpers (#3599): `@field({ ui: { widget } })` hints,
 * the own-field display label, and selector-slot lookup.
 *
 * Pure and dependency-free so it is safe in browser bundles
 * (`@happyvertical/smrt-core/ui-metadata`). The manifest generator, the MCP /
 * WebMCP tool descriptors, the knowledge projection and host UIs all read the
 * same rules from here.
 */

import type {
  ManifestUISelector,
  QualifiedClassName,
  SmartObjectManifest,
} from './scanner/types.js';

/** Widget hints a field may declare via `@field({ ui: { widget } })`. */
export const FIELD_UI_WIDGETS = [
  'textarea',
  'currency',
  'email',
  'url',
  'phone',
] as const;

export type FieldUIWidget = (typeof FIELD_UI_WIDGETS)[number];

/** Manifest field types each widget may be applied to. */
export const FIELD_UI_WIDGET_TYPES: Readonly<
  Record<FieldUIWidget, readonly string[]>
> = {
  textarea: ['text'],
  email: ['text'],
  url: ['text'],
  phone: ['text'],
  // Canonical presentation hint (#6627):
  // - on `text`: ISO 4217 currency code picker (e.g. `currency: string = 'USD'`)
  // - on `integer`: monetary amount in integer minor units (replaces deprecated
  //   `ui: { format: 'money' }`; `decimal` remains rejected because money is
  //   never floating-point/decimal).
  currency: ['text', 'integer'],
};

export function isFieldUIWidget(value: unknown): value is FieldUIWidget {
  return (
    typeof value === 'string' &&
    (FIELD_UI_WIDGETS as readonly string[]).includes(value)
  );
}

/**
 * Presentation formats a field may declare via `@field({ ui: { format } })`.
 *
 * @deprecated For monetary minor-unit integer fields, prefer
 *   `ui: { widget: 'currency' }` (#6627). `format: 'money'` remains supported
 *   as a backwards-compatible alias during the transition cycle.
 */
export const FIELD_UI_FORMATS = [
  'money',
  'date',
  'datetime',
  'percent',
] as const;

export type FieldUIFormat = (typeof FIELD_UI_FORMATS)[number];

/**
 * Manifest field types each format may be applied to. Money is integer
 * minor units only (rates and confidences are the only decimals).
 */
export const FIELD_UI_FORMAT_TYPES: Readonly<
  Record<FieldUIFormat, readonly string[]>
> = {
  money: ['integer'],
  date: ['datetime'],
  datetime: ['datetime'],
  percent: ['decimal', 'integer'],
};

export function isFieldUIFormat(value: unknown): value is FieldUIFormat {
  return (
    typeof value === 'string' &&
    (FIELD_UI_FORMATS as readonly string[]).includes(value)
  );
}

/**
 * True when an `integer` field's UI metadata declares minor-unit money
 * presentation via either ratified `ui: { widget: 'currency' }` (#6627) or the
 * deprecated `ui: { format: 'money' }` compatibility alias.
 */
export function isMoneyFieldUI(
  fieldType: string | undefined,
  ui: { widget?: unknown; format?: unknown } | undefined,
): boolean {
  if (fieldType !== 'integer' || !ui || typeof ui !== 'object') {
    return false;
  }
  return ui.widget === 'currency' || ui.format === 'money';
}

/** Relationship roles a `foreignKey` / `crossPackageRef` may declare. */
export const RELATIONSHIP_ROLES = ['items'] as const;

export type RelationshipRole = (typeof RELATIONSHIP_ROLES)[number];

export function isRelationshipRole(value: unknown): value is RelationshipRole {
  return (
    typeof value === 'string' &&
    (RELATIONSHIP_ROLES as readonly string[]).includes(value)
  );
}

/**
 * Fields tried, in order, when a model declares no
 * `@smrt({ display: { label } })`.
 */
export const DEFAULT_DISPLAY_LABEL_FIELDS = [
  'name',
  'title',
  'label',
  'code',
] as const;

/** Field kinds that can never be a record's label (they are not its own value). */
const NON_LABEL_FIELD_TYPES = new Set([
  'foreignKey',
  'crossPackageRef',
  'oneToMany',
  'manyToMany',
  'json',
  'meta',
]);

interface LabelCandidate {
  type?: string;
  sensitive?: boolean;
  transient?: boolean;
  _meta?: { sensitive?: unknown; transient?: unknown } | undefined;
}

/**
 * Why `fieldName` cannot label a record of this model, or `null` when it can.
 * Used both to validate an explicit declaration and to filter the default
 * candidates.
 */
export function displayLabelFieldProblem(
  fields: Record<string, LabelCandidate>,
  fieldName: string,
): string | null {
  const field = fields[fieldName];
  if (!field) return `it is not a field of this model`;
  if (field.sensitive === true || field._meta?.sensitive === true) {
    return `it is a sensitive field`;
  }
  if (field.transient === true || field._meta?.transient === true) {
    return `it is a transient field`;
  }
  if (field.type && NON_LABEL_FIELD_TYPES.has(field.type)) {
    return `a ${field.type} field is not the record's own value`;
  }
  return null;
}

/** One declared FK hop; the result is read-only, never a persisted name copy. */
export interface DisplayLabelProjection {
  via: string;
  field: string;
  fallback: string;
  /** Shipped presentation key, only used with explicit fallback provenance. */
  fallbackKey?: string;
}

/** Reserved DTO field for a declared linked display label. */
export const DISPLAY_LABEL_FIELD = 'displayLabel';

/** Shared validation for scanner, runtime collections and web definitions. */
export function resolveDisplayLabelProjection(
  label: unknown,
): DisplayLabelProjection | undefined {
  if (label === undefined || typeof label === 'string') return undefined;
  if (
    !label ||
    typeof label !== 'object' ||
    Array.isArray(label) ||
    !('via' in label) ||
    typeof label.via !== 'string' ||
    !/^[a-zA-Z][a-zA-Z0-9_]*$/.test(label.via) ||
    !('field' in label) ||
    typeof label.field !== 'string' ||
    !/^[a-zA-Z][a-zA-Z0-9_]*$/.test(label.field) ||
    !('fallback' in label) ||
    typeof label.fallback !== 'string' ||
    !label.fallback.trim() ||
    ('fallbackKey' in label &&
      (typeof label.fallbackKey !== 'string' || !label.fallbackKey.trim())) ||
    Object.keys(label).some(
      (key) => !['via', 'field', 'fallback', 'fallbackKey'].includes(key),
    )
  ) {
    throw new Error(
      'display.label must be an own field name or { via, field, fallback } with one relationship hop and a non-empty fallback.',
    );
  }
  return {
    via: label.via,
    field: label.field,
    fallback: label.fallback,
    ...('fallbackKey' in label
      ? { fallbackKey: label.fallbackKey as string }
      : {}),
  };
}

/**
 * The own field generic pickers and assistants use to label a record: the
 * declared `display.label` when present, otherwise the first of
 * {@link DEFAULT_DISPLAY_LABEL_FIELDS} that is a usable own field. `undefined`
 * when the model has none (it should then ship a selector).
 */
export function resolveDisplayLabelField(
  fields: Record<string, LabelCandidate>,
  declared?: string | DisplayLabelProjection,
): string | undefined {
  if (resolveDisplayLabelProjection(declared)) return DISPLAY_LABEL_FIELD;
  if (typeof declared === 'string') {
    return displayLabelFieldProblem(fields, declared) === null
      ? declared
      : undefined;
  }
  return DEFAULT_DISPLAY_LABEL_FIELDS.find(
    (name) => displayLabelFieldProblem(fields, name) === null,
  );
}

/**
 * Sentence appended to generated tool descriptions (#3599), including its
 * leading separator; empty when the model has no label field.
 */
export function describeDisplayLabel(labelField: string | undefined): string {
  return labelField
    ? `. Records are identified by their \`${labelField}\` field.`
    : '';
}

type SelectorHost = Pick<SmartObjectManifest, 'uiSelectors'>;

/**
 * The selector slot registered for a model, or `undefined`. Hosts render the
 * package-owned component registered under `slot.slotId` for any
 * `@foreignKey` / `@crossPackageRef` field whose target is `qualifiedName`, and
 * fall back to a generic picker labelled by the model's display label field.
 *
 * Pass every manifest in scope; the first selector found wins.
 */
export function findSelectorFor(
  manifests: SelectorHost | readonly SelectorHost[],
  qualifiedName: QualifiedClassName | string,
): ManifestUISelector | undefined {
  const list = Array.isArray(manifests)
    ? (manifests as readonly SelectorHost[])
    : [manifests as SelectorHost];
  for (const manifest of list) {
    for (const selector of Object.values(manifest.uiSelectors ?? {})) {
      if (selector.selects === qualifiedName) return selector;
    }
  }
  return undefined;
}

/** Ephemeral read provenance, never read from model fields or request JSON. */
const displayLabelOrigins = new WeakMap<object, boolean>();

/** @internal Owning collection hydration only. */
export function setDisplayLabelProjectionOrigin(
  value: object,
  isFallback: boolean,
): void {
  displayLabelOrigins.set(value, isFallback);
}

/** Explicit opt-in presentation sidecar for a hydrated computed label. */
export function getDisplayLabelProjectionOrigin(
  value: unknown,
): boolean | undefined {
  return value !== null && typeof value === 'object'
    ? displayLabelOrigins.get(value)
    : undefined;
}

/** Conventional key for shipped package field labels; callers check availability.
 * Explicit labelKey metadata wins. This never identifies app or user copy.
 */
export function fieldLabelMessageKey(
  objectRef: string,
  fieldName: string,
): string | undefined {
  const match =
    /^@happyvertical\/(?:smrt-([a-z0-9-]+)|(smrter)):([A-Za-z_$][A-Za-z0-9_$]*)$/.exec(
      objectRef,
    );
  const pkg = match?.[1] ?? match?.[2];
  if (!match || !pkg || !/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(fieldName))
    return undefined;
  return `${pkg.replaceAll('-', '_')}.fields.${match[3]}.${fieldName}.label`;
}

/** Conventional key for shipped code-owned field descriptions. Explicit
 * descriptionKey metadata wins; consumers also require code provenance.
 */
export function fieldDescriptionMessageKey(
  objectRef: string,
  fieldName: string,
): string | undefined {
  return fieldLabelMessageKey(objectRef, fieldName)?.replace(
    /\.label$/,
    '.description',
  );
}

/** Convention for a shipped model's caption, using its actual qualified identity.
 * A matching convention is not catalog availability or user-copy provenance.
 */
export function modelLabelMessageKey(objectRef: string): string | undefined {
  const match =
    /^@happyvertical\/(?:smrt-([a-z0-9-]+)|(smrter)):([A-Za-z_$][A-Za-z0-9_$]*)$/.exec(
      objectRef,
    );
  const pkg = match?.[1] ?? match?.[2];
  return match && pkg
    ? `${pkg.replaceAll('-', '_')}.models.${match[3]}.label`
    : undefined;
}

/** Authored plural display text; this never inflects a translated singular.
 * Consumers require known catalog membership and preserve supplied labels.
 */
export function modelPluralLabelMessageKey(
  objectRef: string,
): string | undefined {
  return modelLabelMessageKey(objectRef)?.replace(/\.label$/, '.plural_label');
}

/** Only attach this hint when the model actually supplies a sourced description. */
export function modelDescriptionMessageKey(
  objectRef: string,
): string | undefined {
  return modelLabelMessageKey(objectRef)?.replace(/\.label$/, '.description');
}

/** Exact canonical enum token convention; not enum membership or catalog availability.
 * Numeric values and blank sentinels stay literal. Call only from an owning
 * qualified manifest factory, and retain the original canonical option value.
 */
export function enumValueLabelMessageKey(
  objectRef: string,
  fieldName: string,
  canonicalValue: unknown,
): string | undefined {
  if (
    typeof objectRef !== 'string' ||
    typeof fieldName !== 'string' ||
    typeof canonicalValue !== 'string' ||
    !/^[A-Za-z0-9_-]+$/.test(canonicalValue)
  )
    return undefined;
  const fieldKey = fieldLabelMessageKey(objectRef, fieldName);
  return fieldKey
    ? `${fieldKey.slice(0, -'.label'.length)}.values.${canonicalValue}.label`
    : undefined;
}
