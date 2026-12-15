import type { ExternalProjectRef } from '@happyvertical/smrt-types';
import {
  hasFields,
  isDurableAttentionId,
  isDurableAttentionSourceId,
  MAX_ID_LENGTH,
} from './durable-wire-values.js';
import { parseExternalProjectRef } from './external-project-ref.js';

export const DURABLE_ATTENTION_SCOPE = 'attention.read';
export const DURABLE_ATTENTION_RESOURCE_PATH = '/api/attention/v2';
export const DEFAULT_DURABLE_ATTENTION_ACTION_PREFIX = '/app/attention/open';
export const DURABLE_ATTENTION_MAX_FEED_BYTES = 1024 * 1024;
export const DURABLE_ATTENTION_MAX_ITEMS = 500;

const MAX_NAME_LENGTH = 512;
const MAX_TITLE_LENGTH = 1024;
const MAX_ORIGIN_LENGTH = 300;
const MAX_PREFIX_LENGTH = 256;
const TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const URGENCY_VALUES = ['low', 'normal', 'high', 'critical'] as const;

export type DurableAttentionUrgency = (typeof URGENCY_VALUES)[number];

export interface DurableAttentionAuthority {
  readonly subject: string;
  readonly grantId: string;
  readonly expiresAt: string;
}

export interface DurableAttentionItem {
  readonly sourceId: string;
  readonly id: string;
  /** Include both native project fields, or omit both for a projectless item. */
  readonly projectId?: string;
  readonly projectName?: string;
  readonly title: string;
  readonly href: string;
  readonly externalProjectRef?: ExternalProjectRef;
  readonly kind?: string;
  readonly raisedAt?: string;
  readonly dueAt?: string;
  readonly urgency?: DurableAttentionUrgency;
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
  readonly projectId?: string;
  readonly id: string;
}

type DurableAttentionActionParseConfig = DurableAttentionActionConfig & {
  /** Enable only in a handler that authorizes native projectless records. */
  readonly allowProjectless?: boolean;
};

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
  const projectPath = projectId === undefined ? '' : `${projectId}/`;
  return `${base}${companyId}/${projectPath}${id}`;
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
    (projectId === undefined || isDurableAttentionId(projectId)) &&
    isDurableAttentionId(id)
    ? actionHref(base, coordinates)
    : null;
}

/** Parse an exact canonical action URL. Projectless paths require opt-in. */
export function parseDurableAttentionActionHref(
  href: unknown,
  config: DurableAttentionActionConfig & { readonly allowProjectless?: false },
): (DurableAttentionActionCoordinates & { readonly projectId: string }) | null;
export function parseDurableAttentionActionHref(
  href: unknown,
  config: DurableAttentionActionParseConfig,
): DurableAttentionActionCoordinates | null;
export function parseDurableAttentionActionHref(
  href: unknown,
  config: DurableAttentionActionParseConfig,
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
  const segments = href.slice(base.length).split('/');
  const [companyId, second, third] = segments;
  if (!isDurableAttentionId(companyId) || !isDurableAttentionId(second)) {
    return null;
  }
  if (segments.length === 2 && config.allowProjectless === true) {
    return { companyId, id: second };
  }
  return segments.length === 3 && isDurableAttentionId(third)
    ? { companyId, projectId: second, id: third }
    : null;
}

function isDisplayText(value: unknown, maxLength: number): value is string {
  return (
    typeof value === 'string' && value.length <= maxLength && !!value.trim()
  );
}

function isTimestamp(value: unknown): value is string {
  if (typeof value !== 'string' || !TIMESTAMP_PATTERN.test(value)) return false;
  const epoch = Date.parse(value);
  return Number.isFinite(epoch) && new Date(epoch).toISOString() === value;
}

function isUrgency(value: unknown): value is DurableAttentionUrgency {
  return URGENCY_VALUES.some((urgency) => urgency === value);
}

function parseItem(
  item: unknown,
  base: string,
  companyId: string,
): DurableAttentionItem {
  if (
    !hasFields(
      item,
      ['sourceId', 'id', 'title', 'href'],
      [
        'projectId',
        'projectName',
        'externalProjectRef',
        'kind',
        'raisedAt',
        'dueAt',
        'urgency',
      ],
    )
  ) {
    throw new TypeError('Invalid durable attention feed');
  }
  const {
    sourceId,
    id,
    projectId,
    projectName,
    title,
    href,
    externalProjectRef,
    kind,
    raisedAt,
    dueAt,
    urgency,
  } = { ...item };
  if (
    !isDurableAttentionSourceId(sourceId) ||
    !isDurableAttentionId(id) ||
    !isDisplayText(title, MAX_TITLE_LENGTH) ||
    (projectId !== undefined && !isDurableAttentionId(projectId)) ||
    (projectName !== undefined &&
      !isDisplayText(projectName, MAX_NAME_LENGTH)) ||
    (projectId === undefined) !== (projectName === undefined) ||
    (kind !== undefined && !isDurableAttentionSourceId(kind)) ||
    (raisedAt !== undefined && !isTimestamp(raisedAt)) ||
    (dueAt !== undefined && !isTimestamp(dueAt)) ||
    (urgency !== undefined && !isUrgency(urgency))
  ) {
    throw new TypeError('Invalid durable attention feed');
  }
  const project = projectId === undefined ? {} : { projectId, projectName };
  if (href !== actionHref(base, { companyId, id, ...project })) {
    throw new TypeError('Invalid durable attention feed');
  }
  return {
    sourceId,
    id,
    ...project,
    title,
    href,
    ...(kind !== undefined && { kind }),
    ...(raisedAt !== undefined && { raisedAt }),
    ...(dueAt !== undefined && { dueAt }),
    ...(urgency !== undefined && { urgency }),
    ...(Object.hasOwn(item, 'externalProjectRef') && {
      externalProjectRef: parseExternalProjectRef(externalProjectRef),
    }),
  };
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
    !isTimestamp(authority.expiresAt) ||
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
    const parsed = parseItem(item, base, company.id);
    if (seenHrefs.has(parsed.href)) {
      throw new TypeError('Invalid durable attention feed');
    }
    seenHrefs.add(parsed.href);
    validated.push(parsed);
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
