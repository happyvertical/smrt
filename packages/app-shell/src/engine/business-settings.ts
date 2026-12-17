/** Confirmed app defaults. A missing value has no authority. */
import type { AppDefinition } from './definition.ts';

export type DocumentNumberingPolicy = {
  prefix: string;
  includeYear: boolean;
  padding: number;
  startAt: number;
  allowManual?: boolean;
};

export interface BusinessSettingValues {
  organizationName?: string;
  organizationAddress?: string;
  contactEmail?: string;
  invoiceTerms?: string;
  invoiceDueDays?: number;
  invoiceTax?: { mode: 'none' } | { mode: 'rate'; basisPoints: number };
  invoiceNumbering?: DocumentNumberingPolicy;
  purchaseOrderNumbering?: DocumentNumberingPolicy;
}

export type BusinessSettingKey = keyof BusinessSettingValues;
export type BusinessSettingsPatch = {
  [K in BusinessSettingKey]?: BusinessSettingValues[K] | null;
};

export interface BusinessSettings {
  version: 1;
  businessId: string;
  revision: number;
  values: BusinessSettingValues;
}

export interface SettingRecipeRef {
  id: string;
  version: number;
}

type Use =
  | 'draft-invoice'
  | 'draft-purchase-order'
  | 'issue-invoice'
  | 'issue-purchase-order';

const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const hasOnly = (value: Record<string, unknown>, keys: string[]) =>
  Object.keys(value).every((key) => keys.includes(key));
const text =
  (max: number) =>
  (value: unknown): value is string =>
    typeof value === 'string' &&
    value.trim().length > 0 &&
    value.length <= max &&
    !Array.from(value).some((char) => {
      const code = char.charCodeAt(0);
      return (
        (code < 32 && code !== 9 && code !== 10 && code !== 13) || code === 127
      );
    });
const integer = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' &&
  Number.isSafeInteger(value) &&
  value >= min &&
  value <= max;
const numbering = (value: unknown) =>
  object(value) &&
  hasOnly(value, [
    'prefix',
    'includeYear',
    'padding',
    'startAt',
    'allowManual',
  ]) &&
  typeof value.prefix === 'string' &&
  /^[A-Za-z0-9][A-Za-z0-9-]{0,19}$/u.test(value.prefix) &&
  typeof value.includeYear === 'boolean' &&
  (value.allowManual === undefined || typeof value.allowManual === 'boolean') &&
  integer(value.padding, 1, 12) &&
  integer(value.startAt, 1, 999_999_999_999);

export const BUSINESS_SETTING_FIELDS = {
  organizationName: { input: 'text', validate: text(160) },
  organizationAddress: { input: 'address', validate: text(500) },
  contactEmail: {
    input: 'email',
    validate: (value: unknown) =>
      text(254)(value) && /^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(value),
  },
  invoiceTerms: { input: 'text', validate: text(500) },
  invoiceDueDays: {
    input: 'days',
    validate: (value: unknown) => integer(value, 0, 365),
  },
  invoiceTax: {
    input: 'tax',
    validate: (value: unknown) =>
      object(value) &&
      ((value.mode === 'none' && hasOnly(value, ['mode'])) ||
        (value.mode === 'rate' &&
          hasOnly(value, ['mode', 'basisPoints']) &&
          integer(value.basisPoints, 0, 10_000))),
  },
  invoiceNumbering: { input: 'numbering', validate: numbering },
  purchaseOrderNumbering: { input: 'numbering', validate: numbering },
} as const satisfies Record<
  BusinessSettingKey,
  { input: string; validate: (value: unknown) => boolean }
>;

export function isBusinessSettingKey(key: string): key is BusinessSettingKey {
  return Object.hasOwn(BUSINESS_SETTING_FIELDS, key);
}

export const BUSINESS_SETTING_KEYS = Object.keys(
  BUSINESS_SETTING_FIELDS,
).filter(isBusinessSettingKey);

export interface BusinessSettingRequirement {
  key: BusinessSettingKey;
  scope: 'app';
  owner: 'owner';
  requiredAt: 'apply' | 'issue' | 'optional';
  sources: readonly ['owner', 'confirmed-setting'];
  uses: readonly Use[];
}

function requirement(
  key: BusinessSettingKey,
  requiredAt: BusinessSettingRequirement['requiredAt'],
  ...uses: Use[]
): BusinessSettingRequirement {
  return {
    key,
    scope: 'app',
    owner: 'owner',
    requiredAt,
    sources: ['owner', 'confirmed-setting'],
    uses,
  };
}

const invoice = [
  requirement('organizationName', 'apply', 'draft-invoice', 'issue-invoice'),
  requirement('organizationAddress', 'apply', 'draft-invoice', 'issue-invoice'),
  requirement('contactEmail', 'optional', 'draft-invoice'),
  requirement('invoiceTerms', 'optional', 'draft-invoice'),
  requirement('invoiceDueDays', 'optional', 'draft-invoice'),
  requirement('invoiceTax', 'issue', 'issue-invoice'),
  requirement('invoiceNumbering', 'issue', 'issue-invoice'),
];
const purchase = [
  requirement(
    'organizationName',
    'apply',
    'draft-purchase-order',
    'issue-purchase-order',
  ),
  requirement(
    'organizationAddress',
    'apply',
    'draft-purchase-order',
    'issue-purchase-order',
  ),
  requirement('contactEmail', 'optional', 'draft-purchase-order'),
  requirement('purchaseOrderNumbering', 'issue', 'issue-purchase-order'),
];

/** Only these shipped, versioned fragments can ask for business settings. */
const declarations: Readonly<
  Record<string, readonly BusinessSettingRequirement[]>
> = {
  'commerce.sales@1': invoice,
  'commerce.invoice@1': invoice,
  'commerce.purchase-order@1': purchase,
};

export function documentSettingFragments(
  def: AppDefinition,
): SettingRecipeRef[] {
  return (def.transactions ?? []).flatMap(({ kind }) =>
    kind === 'invoice' || kind === 'purchase-order' || kind === 'sale'
      ? [{ id: `commerce.${kind === 'sale' ? 'sales' : kind}`, version: 1 }]
      : [],
  );
}

/** Keys share one value and validation. Requirement conflicts must be resolved in the recipe. */
export function businessSettingRequirements(
  refs: readonly SettingRecipeRef[],
): BusinessSettingRequirement[] {
  const merged = new Map<BusinessSettingKey, BusinessSettingRequirement>();
  for (const { id, version } of refs) {
    for (const field of declarations[`${id}@${version}`] ?? []) {
      const prior = merged.get(field.key);
      if (!prior) {
        merged.set(field.key, structuredClone(field));
        continue;
      }
      if (prior.requiredAt !== field.requiredAt)
        throw new Error(
          `Conflicting business setting requirements for ${field.key}.`,
        );
      merged.set(field.key, {
        ...prior,
        uses: [...new Set([...prior.uses, ...field.uses])],
      });
    }
  }
  return [...merged.values()];
}

export function getBusinessSettings(
  def: AppDefinition,
): BusinessSettings | undefined {
  return def.businessSettings;
}

/** A patch distinguishes leaving a field unchanged from explicitly clearing it. */
export function isBusinessSettingsPatch(
  input: unknown,
): input is BusinessSettingsPatch {
  return (
    object(input) &&
    Object.entries(input).every(
      ([key, value]) =>
        isBusinessSettingKey(key) &&
        (value === null || BUSINESS_SETTING_FIELDS[key].validate(value)),
    )
  );
}

export function mergeBusinessSettingValues(
  previous: BusinessSettingValues = {},
  patch: BusinessSettingsPatch,
): BusinessSettingValues {
  const entries = BUSINESS_SETTING_KEYS.flatMap((key) => {
    const value = Object.hasOwn(patch, key) ? patch[key] : previous[key];
    return value == null
      ? []
      : [[key, typeof value === 'string' ? value.trim() : value]];
  });
  return Object.fromEntries(entries);
}

export function missingApplySettings(
  requirements: readonly BusinessSettingRequirement[],
  values: BusinessSettingValues = {},
): BusinessSettingKey[] {
  return requirements
    .filter(
      ({ key, requiredAt }) =>
        requiredAt === 'apply' && values[key] === undefined,
    )
    .map(({ key }) => key);
}

export function validBusinessSettings(
  input: unknown,
): input is BusinessSettings {
  return (
    object(input) &&
    hasOnly(input, ['version', 'businessId', 'revision', 'values']) &&
    input.version === 1 &&
    typeof input.businessId === 'string' &&
    /^business-[a-f0-9]{32}$/u.test(input.businessId) &&
    integer(input.revision, 1, Number.MAX_SAFE_INTEGER) &&
    isBusinessSettingsPatch(input.values) &&
    Object.values(input.values).every((value) => value !== null)
  );
}

/** Older in-progress workbook reviews have no business setup contract. */
export function workbookSettingRequirements(detail: unknown) {
  if (
    !object(detail) ||
    detail.businessSetupVersion !== 1 ||
    !object(detail.proposal)
  )
    return [];
  const refs = detail.proposal.recipeRefs;
  if (!Array.isArray(refs)) return [];
  return businessSettingRequirements(
    refs.filter(
      (ref): ref is SettingRecipeRef =>
        object(ref) &&
        typeof ref.id === 'string' &&
        typeof ref.version === 'number',
    ),
  );
}
