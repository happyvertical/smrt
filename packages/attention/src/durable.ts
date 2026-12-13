export const DURABLE_ATTENTION_SCOPE = 'attention.read';
export const DURABLE_ATTENTION_RESOURCE_PATH = '/api/attention/v2';
export const DEFAULT_DURABLE_ATTENTION_ACTION_PREFIX = '/app/attention/open';
export const DURABLE_ATTENTION_MAX_FEED_BYTES = 1024 * 1024;
export const DURABLE_ATTENTION_MAX_ITEMS = 500;

const MAX_ID_LENGTH = 128;
const MAX_NAME_LENGTH = 512;
const MAX_TITLE_LENGTH = 1024;
const MAX_ORIGIN_LENGTH = 300;
const MAX_PREFIX_LENGTH = 256;
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._~-]*$/;
const SOURCE_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const EXPIRY_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

export interface DurableAttentionAuthority {
  readonly subject: string;
  readonly grantId: string;
  readonly expiresAt: string;
}

export interface DurableAttentionItem {
  readonly sourceId: string;
  readonly id: string;
  readonly projectId: string;
  readonly projectName: string;
  readonly title: string;
  readonly href: string;
}

export interface DurableAttentionFeed {
  readonly authority: DurableAttentionAuthority;
  readonly company: { readonly id: string; readonly name: string };
  readonly items: readonly DurableAttentionItem[];
}

export interface DurableAttentionActionConfig {
  readonly origin: string;
  readonly actionPathPrefix?: string;
}

export interface DurableAttentionActionCoordinates {
  readonly companyId: string;
  readonly projectId: string;
  readonly id: string;
}

export function isDurableAttentionId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= MAX_ID_LENGTH &&
    ID_PATTERN.test(value)
  );
}

export function isDurableAttentionSourceId(value: unknown): value is string {
  return typeof value === 'string' && SOURCE_ID_PATTERN.test(value);
}

function actionBase({
  origin,
  actionPathPrefix = DEFAULT_DURABLE_ATTENTION_ACTION_PREFIX,
}: DurableAttentionActionConfig): string | null {
  if (
    typeof origin !== 'string' ||
    origin.length > MAX_ORIGIN_LENGTH ||
    typeof actionPathPrefix !== 'string' ||
    actionPathPrefix.length > MAX_PREFIX_LENGTH ||
    !actionPathPrefix.startsWith('/') ||
    !actionPathPrefix.slice(1).split('/').every(isDurableAttentionId)
  ) {
    return null;
  }
  try {
    const url = new URL(origin);
    return url.protocol === 'https:' && url.origin === origin
      ? `${origin}${actionPathPrefix}/`
      : null;
  } catch {
    return null;
  }
}

function actionHref(
  base: string,
  { companyId, projectId, id }: DurableAttentionActionCoordinates,
): string {
  return `${base}${companyId}/${projectId}/${id}`;
}

/** Build a canonical same-origin action URL, or return null for invalid input. */
export function durableAttentionActionHref(
  config: DurableAttentionActionConfig,
  coordinates: DurableAttentionActionCoordinates,
): string | null {
  const base = actionBase(config);
  const { companyId, projectId, id } = coordinates;
  return base &&
    isDurableAttentionId(companyId) &&
    isDurableAttentionId(projectId) &&
    isDurableAttentionId(id)
    ? actionHref(base, coordinates)
    : null;
}

/** Parse only an exact canonical action URL at the configured origin and path. */
export function parseDurableAttentionActionHref(
  href: unknown,
  config: DurableAttentionActionConfig,
): DurableAttentionActionCoordinates | null {
  const base = actionBase(config);
  if (
    !base ||
    typeof href !== 'string' ||
    href.length > base.length + 3 * MAX_ID_LENGTH + 2 ||
    !href.startsWith(base)
  ) {
    return null;
  }
  const [companyId, projectId, id, extra] = href.slice(base.length).split('/');
  return extra === undefined &&
    isDurableAttentionId(companyId) &&
    isDurableAttentionId(projectId) &&
    isDurableAttentionId(id)
    ? { companyId, projectId, id }
    : null;
}

function hasFields<K extends string>(
  value: unknown,
  fields: readonly K[],
): value is Record<K, unknown> {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length === fields.length &&
    fields.every((field) => Object.hasOwn(value, field))
  );
}

function isDisplayText(value: unknown, maxLength: number): value is string {
  return (
    typeof value === 'string' && value.length <= maxLength && !!value.trim()
  );
}

function isExpiry(value: unknown): value is string {
  if (typeof value !== 'string' || !EXPIRY_PATTERN.test(value)) return false;
  const epoch = Date.parse(value);
  return Number.isFinite(epoch) && new Date(epoch).toISOString() === value;
}

/** Validate a decoded v2 JSON feed and return a copy containing its wire fields. */
export function parseDurableAttentionFeed(
  input: unknown,
  config: DurableAttentionActionConfig,
): DurableAttentionFeed {
  const base = actionBase(config);
  if (!base || !hasFields(input, ['authority', 'company', 'items'])) {
    throw new TypeError('Invalid durable attention feed');
  }
  const { authority, company, items } = input;
  if (
    !hasFields(authority, ['subject', 'grantId', 'expiresAt']) ||
    !hasFields(company, ['id', 'name']) ||
    !isDurableAttentionId(authority.subject) ||
    !isDurableAttentionId(authority.grantId) ||
    !isExpiry(authority.expiresAt) ||
    !isDurableAttentionId(company.id) ||
    !isDisplayText(company.name, MAX_NAME_LENGTH) ||
    !Array.isArray(items) ||
    items.length > DURABLE_ATTENTION_MAX_ITEMS
  ) {
    throw new TypeError('Invalid durable attention feed');
  }

  const validated: DurableAttentionItem[] = [];
  const seenHrefs = new Set<string>();
  for (const item of items) {
    if (
      !hasFields(item, [
        'sourceId',
        'id',
        'projectId',
        'projectName',
        'title',
        'href',
      ])
    ) {
      throw new TypeError('Invalid durable attention feed');
    }
    const { sourceId, id, projectId, projectName, title, href } = item;
    if (
      !isDurableAttentionSourceId(sourceId) ||
      !isDurableAttentionId(id) ||
      !isDurableAttentionId(projectId) ||
      !isDisplayText(projectName, MAX_NAME_LENGTH) ||
      !isDisplayText(title, MAX_TITLE_LENGTH) ||
      href !== actionHref(base, { companyId: company.id, projectId, id }) ||
      seenHrefs.has(href)
    ) {
      throw new TypeError('Invalid durable attention feed');
    }
    seenHrefs.add(href);
    validated.push({ sourceId, id, projectId, projectName, title, href });
  }

  return {
    authority: {
      subject: authority.subject,
      grantId: authority.grantId,
      expiresAt: authority.expiresAt,
    },
    company: { id: company.id, name: company.name },
    items: validated,
  };
}
