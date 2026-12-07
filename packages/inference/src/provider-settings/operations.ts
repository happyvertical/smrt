/**
 * The one list of text-provider settings operations. REST routes, MCP tools,
 * CLI commands, WebMCP tools and permission slugs derive from it.
 * Browser-safe. No result of any operation carries a key.
 */
import type {
  HostOperationDefinition,
  OperationSchema,
} from '@happyvertical/smrt-core/operation-surface';

export const INFERENCE_SETTINGS_READ_PERMISSION = 'inference.read';
/** Same slugs as `INFERENCE_PERMISSION_DEFINITIONS`. */
export const INFERENCE_SETTINGS_PERSONALIZE_PERMISSION =
  'inference.personalize';
export const INFERENCE_SETTINGS_CUSTOMIZE_PERMISSION = 'inference.customize';

/** The provider choice for an endpoint the application operator allows. */
export const OPENAI_COMPATIBLE_PROVIDER = 'openai-compatible';

export type InferenceSettingsOperationName =
  | 'get'
  | 'setMine'
  | 'removeMine'
  | 'testMine'
  | 'setTenant'
  | 'removeTenant'
  | 'testTenant';

export interface InferenceProviderChoice {
  id: string;
  label: string;
  requiresApiKey: boolean;
  /** Present for the compatible choice: the endpoints that may be used. */
  baseUrls?: string[];
}

/** One stored binding without its key. */
export interface InferenceProviderView {
  provider: string;
  model: string | null;
  /** Set only for the compatible choice. */
  baseUrl: string | null;
  hasApiKey: boolean;
  /** False when the application no longer allows this endpoint. */
  usable: boolean;
  /** Provisioned by the platform: read-only here. */
  managed: boolean;
  /** Inference is switched off by this level. */
  off: boolean;
}

export interface InferenceSettingsView {
  providers: InferenceProviderChoice[];
  mine: InferenceProviderView | null;
  tenant: InferenceProviderView | null;
  /** Which setting answers this caller's calls. */
  effective: 'mine' | 'tenant' | 'application' | 'off';
}

export interface InferenceProviderTestResult {
  reachable: boolean;
  status: number | null;
  durationMs: number;
  detail: string;
}

const object = (
  properties: Record<string, OperationSchema>,
  required: string[] = [],
): OperationSchema => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});

const binding = object(
  {
    provider: { type: 'string', minLength: 1, maxLength: 100 },
    model: { type: 'string', minLength: 1, maxLength: 200 },
    baseUrl: { type: 'string', minLength: 1, maxLength: 500 },
    apiKey: {
      type: 'string',
      minLength: 1,
      maxLength: 4096,
      description:
        'Write-only. Omit to keep the stored key of the same endpoint.',
    },
  },
  ['provider', 'model'],
);

type Level = {
  suffix: 'Mine' | 'Tenant';
  slug: 'mine' | 'tenant';
  whose: string;
  permission: string;
};

const operations = ({
  suffix,
  slug,
  whose,
  permission,
}: Level): HostOperationDefinition<InferenceSettingsOperationName>[] => [
  {
    name: `set${suffix}`,
    tool: `inference_settings_set_${slug}`,
    description: `Save ${whose} text provider, model and API key.`,
    permission,
    effect: 'write',
    idempotent: true,
    openWorld: false,
    http: { method: 'POST', path: `/inference-settings/${slug}` },
    cli: { command: ['inference-settings', `set-${slug}`] },
    inputSchema: binding,
    secretFields: ['apiKey'],
  },
  {
    name: `remove${suffix}`,
    tool: `inference_settings_remove_${slug}`,
    description: `Remove ${whose} stored text provider and API key.`,
    permission,
    effect: 'destructive',
    idempotent: true,
    openWorld: false,
    http: { method: 'POST', path: `/inference-settings/${slug}/remove` },
    cli: { command: ['inference-settings', `remove-${slug}`] },
    inputSchema: object({}),
  },
  {
    name: `test${suffix}`,
    tool: `inference_settings_test_${slug}`,
    description: `Check that ${whose} stored provider answers with its key.`,
    permission,
    // Sends the stored key out, so an agent asks the person first.
    effect: 'write',
    idempotent: true,
    openWorld: true,
    http: { method: 'POST', path: `/inference-settings/${slug}/test` },
    cli: { command: ['inference-settings', `test-${slug}`] },
    inputSchema: object({}),
  },
];

export const INFERENCE_SETTINGS_OPERATIONS: readonly HostOperationDefinition<InferenceSettingsOperationName>[] =
  [
    {
      name: 'get',
      tool: 'inference_settings_get',
      description:
        'Read the text provider settings. Keys are never returned, only whether one is stored.',
      permission: INFERENCE_SETTINGS_READ_PERMISSION,
      effect: 'read',
      idempotent: true,
      openWorld: false,
      http: { method: 'GET', path: '/inference-settings' },
      cli: { command: ['inference-settings', 'get'] },
      inputSchema: object({}),
    },
    ...operations({
      suffix: 'Mine',
      slug: 'mine',
      whose: 'your own',
      permission: INFERENCE_SETTINGS_PERSONALIZE_PERMISSION,
    }),
    ...operations({
      suffix: 'Tenant',
      slug: 'tenant',
      whose: "the organisation's",
      permission: INFERENCE_SETTINGS_CUSTOMIZE_PERMISSION,
    }),
  ];
