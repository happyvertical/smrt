/**
 * `@happyvertical/smrt-product-kit/support/operations`: the one list of in-app
 * support operations. REST routes, MCP tools, CLI commands, WebMCP tools and
 * permission slugs derive from it. Browser-safe: types only from core.
 *
 * @packageDocumentation
 */
import type {
  HostOperationDefinition,
  OperationSchema,
} from '@happyvertical/smrt-core/operation-surface';

export const SUPPORT_READ_PERMISSION = 'support.read';
export const SUPPORT_REPORT_PERMISSION = 'support.report';

export type SupportOperationName =
  | 'status'
  | 'list'
  | 'get'
  | 'report'
  | 'reply';

const text = (maxLength: number, description?: string): OperationSchema => ({
  type: 'string',
  minLength: 1,
  maxLength,
  ...(description ? { description } : {}),
});
const object = (
  properties: Record<string, OperationSchema>,
  required: string[] = [],
): OperationSchema => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});

const id = text(100);

export const SUPPORT_OPERATIONS: readonly HostOperationDefinition<SupportOperationName>[] =
  [
    {
      name: 'status',
      tool: 'support_status',
      description: 'Whether this application accepts support requests.',
      permission: SUPPORT_READ_PERMISSION,
      effect: 'read',
      idempotent: true,
      openWorld: false,
      http: { method: 'GET', path: '/status' },
      cli: { command: ['support', 'status'] },
      inputSchema: object({}),
    },
    {
      name: 'list',
      tool: 'support_requests_list',
      description: 'List your own support requests and their status.',
      permission: SUPPORT_READ_PERMISSION,
      effect: 'read',
      idempotent: true,
      openWorld: true,
      http: { method: 'GET', path: '/requests' },
      cli: { command: ['support', 'list'] },
      inputSchema: object({
        limit: { type: 'number' },
        cursor: text(500),
        since: text(100),
      }),
    },
    {
      name: 'get',
      tool: 'support_requests_get',
      description: 'Read one of your own support requests and its replies.',
      permission: SUPPORT_READ_PERMISSION,
      effect: 'read',
      idempotent: true,
      openWorld: true,
      http: { method: 'GET', path: '/requests/:submissionId' },
      cli: { command: ['support', 'get'] },
      inputSchema: object({ submissionId: id }, ['submissionId']),
    },
    {
      name: 'report',
      tool: 'support_requests_report',
      description: 'Report a problem or ask support a question.',
      permission: SUPPORT_REPORT_PERMISSION,
      effect: 'write',
      idempotent: false,
      openWorld: true,
      http: { method: 'POST', path: '/requests' },
      cli: { command: ['support', 'report'] },
      inputSchema: object(
        {
          description: text(20_000),
          category: text(40),
          severity: text(40),
          subject: text(500),
          submissionId: {
            ...id,
            description: 'Repeat it to send the same report only once.',
          },
          clientInfo: object({
            version: text(200),
            platform: text(200),
            build: text(200),
          }),
          diagnostics: { type: 'object', additionalProperties: true },
          logExcerpt: text(100_000),
          screenshot: object(
            { mimeType: text(100), base64: text(14 * 1024 * 1024) },
            ['mimeType', 'base64'],
          ),
        },
        ['description'],
      ),
    },
    {
      name: 'reply',
      tool: 'support_requests_reply',
      description: 'Reply on one of your own support requests.',
      permission: SUPPORT_REPORT_PERMISSION,
      effect: 'write',
      idempotent: false,
      openWorld: true,
      http: { method: 'POST', path: '/requests/:submissionId/messages' },
      cli: { command: ['support', 'reply'] },
      inputSchema: object(
        {
          submissionId: id,
          body: text(20_000),
          messageId: {
            ...id,
            description: 'Repeat it to send the same reply only once.',
          },
        },
        ['submissionId', 'body'],
      ),
    },
  ];

/** A cookbook `links` entry. */
export interface SupportCookbookLink {
  id: string;
  label: string;
  href: string;
  icon?: string;
}

/**
 * The Help entry of the navigation: one link when support is configured,
 * none otherwise. Add it to the cookbook's `links` on the server.
 */
export function supportCookbookLinks(
  enabled: boolean,
  options: { href?: string; label?: string; icon?: string } = {},
): SupportCookbookLink[] {
  return enabled === true
    ? [
        {
          id: 'support-help',
          label: options.label ?? 'Help',
          href: options.href ?? '/help',
          ...(options.icon ? { icon: options.icon } : {}),
        },
      ]
    : [];
}
