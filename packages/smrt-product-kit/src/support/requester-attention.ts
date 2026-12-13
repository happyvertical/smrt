import type {
  AttentionScope,
  AttentionSource,
  AttentionSourceItem,
} from '@happyvertical/smrt-attention';
import {
  createSupportClient,
  isSupportExternalUserId,
  SUPPORT_LIMITS,
} from '@happyvertical/smrt-support-contract';
import type { SupportConfig } from './config.js';
import type { SupportCallerIdentity } from './guest.js';
import { listSupportRequests } from './service.js';

export interface SupportRequesterAttentionOptions {
  /** The product's authenticated tenant and recipient for this request. */
  scope: AttentionScope;
  /** The same authenticated product identity used by the My Requests route. */
  caller: SupportCallerIdentity;
  /** Bind this signed Work registration to its configured product tenant. */
  config: SupportConfig & { readonly attentionTenantId: string };
  /** A fixed, site-local My Requests destination configured by the host. */
  myRequestsHref: string;
  fetch?: typeof fetch;
}

export interface SupportRequesterAttentionData {
  caseNumber: string;
}

const MAX_REQUEST_PAGES = 20;
const LEADING_SEPARATOR = /^\/(?:\/|%(?:25)*(?:2f|5c))/i;

function isNonBlank(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isLocalHref(href: string): boolean {
  if (
    !href.startsWith('/') ||
    LEADING_SEPARATOR.test(href) ||
    /[\\\p{Cc}]/u.test(href)
  ) {
    return false;
  }
  // Also reject leading separators after URL dot-segment normalization.
  const path = new URL(href, 'https://support.invalid').pathname;
  return !LEADING_SEPARATOR.test(path);
}

/** Bind a source to a single authenticated product request. */
export function createSupportRequesterAttentionSource({
  scope,
  caller,
  config,
  myRequestsHref,
  fetch,
}: SupportRequesterAttentionOptions): AttentionSource<SupportRequesterAttentionData> {
  const tenantId = scope?.tenantId;
  const personId = scope?.recipient?.id;
  const externalUserId = caller?.externalUserId;
  if (
    !isNonBlank(tenantId) ||
    scope.recipient?.type !== 'human' ||
    !isNonBlank(personId) ||
    caller?.isAnonymous !== false ||
    !isNonBlank(externalUserId) ||
    !isSupportExternalUserId(externalUserId) ||
    externalUserId.startsWith('guest:')
  ) {
    throw new Error('Authenticated product support identity required');
  }
  if (config?.attentionTenantId !== tenantId) {
    throw new Error('Support registration is not bound to the active tenant');
  }
  if (typeof myRequestsHref !== 'string' || !isLocalHref(myRequestsHref)) {
    throw new Error('My Requests requires a site-local URL');
  }

  const identity = Object.freeze({ externalUserId, isAnonymous: false });
  const recipient = Object.freeze({ type: 'human' as const, id: personId });
  const client = createSupportClient({
    baseUrl: config.baseUrl,
    productKey: config.productKey,
    secret: config.secret,
    fetch,
  });

  return {
    id: 'product.support-requester',
    async list(requested) {
      if (
        requested?.tenantId !== tenantId ||
        requested.recipient?.type !== recipient.type ||
        requested.recipient?.id !== recipient.id
      ) {
        return [];
      }

      const items: AttentionSourceItem<SupportRequesterAttentionData>[] = [];
      const seenCursors = new Set<string>();
      const query = new URLSearchParams({
        limit: String(SUPPORT_LIMITS.pageSizeMax),
      });
      for (let pageNumber = 0; pageNumber < MAX_REQUEST_PAGES; pageNumber++) {
        const page = await listSupportRequests(client, identity, query);
        if (page?.ok !== true || !Array.isArray(page.submissions)) {
          throw new Error('Invalid support requests page');
        }
        for (const row of page.submissions) {
          if (typeof row?.status !== 'string') {
            throw new Error('Invalid support request summary');
          }
          if (row.status !== 'waiting_on_you') continue;
          if (
            !isNonBlank(row.submissionId) ||
            !isNonBlank(row.caseNumber) ||
            !isNonBlank(row.subject)
          ) {
            throw new Error('Invalid support request summary');
          }
          items.push({
            id: row.submissionId,
            tenantId,
            recipient,
            title: row.subject,
            status: 'pending',
            href: myRequestsHref,
            data: { caseNumber: row.caseNumber },
          });
        }
        const cursor = page.nextCursor;
        if (cursor === null) return items;
        if (
          !isNonBlank(cursor) ||
          cursor !== cursor.trim() ||
          seenCursors.has(cursor)
        ) {
          throw new Error('Invalid support requests cursor');
        }
        seenCursors.add(cursor);
        query.set('cursor', cursor);
      }
      throw new Error('Support requests page limit exceeded');
    },
  };
}
