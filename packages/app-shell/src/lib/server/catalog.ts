// The merged tool catalog: the shell's generated tools (App builder methods,
// Approval.decide/pending) plus the user app's generated tools, one namespace.
// Listing and dispatch only; WHO may see or call them is policy.ts.

import {
  createDefaultMcpAppServer,
  type McpAppPrincipal,
  type McpAppServer,
} from '@happyvertical/smrt-app-mcp';
import {
  createInferenceTranscriptMcpTool,
  INFERENCE_HISTORY_TOOLS,
  inferenceHistoryInputSchema,
} from '@happyvertical/smrt-inference/server';
import {
  type AppDefinition,
  classNameFor,
  toolNamesFor,
} from '../../engine/definition.ts';
import {
  EngineError,
  FIELD_NAME_PATTERN,
  FIELD_TYPES,
  isRiskyTool,
  STRUCTURAL_COMMANDS,
} from '../../engine/index.ts';
import { slugFor } from '../../engine/permissions.ts';
import { type EnginePrincipal, holds } from '../../engine/principal.ts';
import { defaultRecordSearchField } from '../../engine/record-search-contract.ts';
import { SALE_POSTING_TOOLS } from '../../engine/tool-definitions.ts';
import {
  INSPECT_MODEL_TOOL,
  PROPOSE_MODEL_TOOL,
} from '../assistant/model-review.ts';
import { HELP_NAME, HELP_VIEWS, parseHelpContext } from '../help.ts';
import { App } from '../objects/App.ts';
import { Approval } from '../objects/Approval.ts';
import type { ReportFailureReason } from '../ui/report-failure.ts';
import {
  allowsAppearanceMcp,
  appearanceMcpTools,
  GET_APPEARANCE_TOOL,
  isAppearanceTool,
  readAppearance,
  writeAppearance,
} from './appearance.ts';
import { collectIssuedApprovals, type PendingApproval } from './approvals.ts';
import {
  canOfferModelTools,
  runModelReviewTool,
} from './assistant/model-review.ts';
import {
  allowsBackupMcp,
  BackupRefusal,
  backupMcpTools,
  isBackupTool,
  runBackupTool,
} from './backup.ts';
import { requestBackupRestore, runAppTool } from './builder.ts';
import { reviseChangeCard } from './changes.ts';
import { currentHelpChapter } from './context-help.ts';
import {
  documentTools,
  IntakeError,
  isDocumentTool,
  runDocumentTool,
} from './documents.ts';
import { ENGINE_TOOLS, isEngineTool, runEngineTool } from './engine-tools.ts';
import { getShellDb, hostFor, shellDbSync, shellProfile } from './host.ts';
import { HttpError } from './http.ts';
import { ownerSession, shellInferenceController } from './inference.ts';
import {
  allowsManagedModelMcp,
  isManagedModelTool,
  MANAGED_MODEL_STATUS_TOOL,
  managedModelMcpTools,
  managedModelStatus,
  proposeManagedModel,
} from './managed-model-tools.ts';
import { manualSearchToolFor } from './manual.ts';
import {
  PolicyError,
  principalFor,
  requireOwner,
  runAs,
  staffPrincipalFor,
} from './owner.ts';
import { ownerSafe } from './owner-text.ts';
import { runPackageOperation } from './package-operations.ts';
import {
  allowsPhoneAccessMcp,
  isPhoneAccessTool,
  PhoneAccessRefusal,
  phoneAccessMcpTools,
  runPhoneAccessTool,
} from './phone-access.ts';
import { recordSearchInputSchema, runRecordSearch } from './record-search.ts';
import { ReportFailure } from './report-display.ts';
import {
  type CallScope,
  LIVE_SCOPE,
  type Target,
  withScope,
} from './target.ts';

export interface CatalogTool {
  name: string;
  description?: string;
  inputSchema: unknown;
  annotations?: object;
  /** Which half serves the tool. */
  side: 'shell' | 'app';
  /** Calling it needs the owner's approval first (`<model>_delete`). */
  risky: boolean;
  /** Engine-owned search over the named app model. */
  recordSearchModel?: string;
  /** An operation a package recipe of the app publishes (`package-operations.ts`). */
  packageOperation?: { recipe: string; name: string };
  /**
   * Set only by `listStaffCatalog` (#5197): the tool is in a STAFF member's
   * catalog and runs as the staff principal, never the owner's.
   */
  access?: 'staff';
}

export interface CatalogResponse {
  content: unknown;
  isError?: boolean;
  structuredContent?: unknown;
  /** Current-page Help may be used in this turn only. */
  assistantHistory?: 'transient';
  /** Stock report presentation derived from the report adapter, never result text. */
  reportFailure?: ReportFailureReason;
  /**
   * Set by `dispatchTool` only, never derived from content: this call was
   * turned into an Approval (by `requestApproval`). The assistant holds its
   * turn on this, not on what the result text looks like.
   */
  pending?: PendingApproval;
  modelReviewId?: string;
}

let shellServer: McpAppServer | null = null;

/**
 * The permissions the shell's own tools ask for: every `App` and `Approval`
 * operation is an alias of `read` or `update` (`operationPermissions`). The
 * owner holds them once `policy.ts` has let the call through: a key needs
 * `assistant.use` for these tools and carries that alone, as `principalFor`
 * gives the owner every permission of the app itself.
 */
const SHELL_TOOL_PERMISSIONS = [
  'apps.read',
  'apps.update',
  'approvals.read',
  'approvals.update',
];

/** The generated MCP server for the shell's own models. */
export function shellMcpServer(): McpAppServer {
  shellServer ??= createDefaultMcpAppServer({
    models: [App, Approval],
    // Principal-level checks (owner only) are policy.ts; the generated server
    // only needs an authenticated principal.
    requiredScopes: [],
    smrtOptions: () => ({ db: shellDbSync() }),
    serverInfo: { name: 'smrt-app-shell', version: '0.1.0' },
  });
  return shellServer;
}

/**
 * Shell tools no tool caller may have. Deciding an approval is the owner's act
 * in the UI (a signed-in session): a model-driven client (the assistant or an
 * outside agent on /mcp) must never approve its own risky call.
 */
export const NON_TOOL_METHODS: ReadonlySet<string> = new Set([
  'approval_decide',
]);

/**
 * The scanner turns `FieldDef` into a bare object, so a model sees no list of
 * types and invents them ('string', 'Text', 'ShortText'). These schemas are
 * the explicit tool-schema override for the builder tools that take fields.
 */
const FIELD_NAME_SCHEMA = {
  type: 'string',
  pattern: FIELD_NAME_PATTERN,
  description:
    'camelCase, e.g. dueDate: lowercase first letter, then letters and digits; no underscores or spaces',
};

export const FIELD_DEF_SCHEMA = {
  type: 'object',
  description:
    "One field. `type` is required. Use 'choice' with `choices`, and 'reference' with `ref` (a model of the app).",
  properties: {
    type: {
      type: 'string',
      enum: [...FIELD_TYPES],
      description:
        'text (words), number (decimal), integer (whole number), boolean (yes/no, done or not), date (a day or time), money (whole minor units such as cents), choice (one of `choices`), reference (id of a record of the model `ref`), json (structured data)',
    },
    label: { type: 'string', description: 'Name shown to people' },
    required: { type: 'boolean' },
    choices: {
      type: 'array',
      items: { type: 'string' },
      minItems: 1,
      description: "The allowed values; only for type 'choice'",
    },
    calculated: {
      type: 'object',
      description: 'Core generated expression (SQL SDK operand nodes)',
    },
    ref: {
      type: 'string',
      description: "A model of the app; only for type 'reference'",
    },
  },
  required: ['type'],
  additionalProperties: false,
};

const TYPES_TEXT = FIELD_TYPES.join(', ');
const BUILDER_SCHEMAS: Record<
  string,
  { description: string; props: Record<string, unknown> }
> = {
  app_definemodel: {
    description: `Add a model (a kind of record, e.g. Chore) with its fields. Model names are PascalCase. Field names are camelCase (e.g. dueDate, not due_date). Field types are exactly: ${TYPES_TEXT}. Example fields: {"title":{"type":"text","required":true},"dueDate":{"type":"date"},"done":{"type":"boolean"},"points":{"type":"integer"}}.`,
    props: {
      name: {
        type: 'string',
        pattern: '^[A-Z][A-Za-z0-9]{0,39}$',
        description: 'PascalCase, e.g. Chore',
      },
      fields: {
        type: 'object',
        description: 'Fields by name (camelCase keys)',
        propertyNames: FIELD_NAME_SCHEMA,
        additionalProperties: FIELD_DEF_SCHEMA,
      },
      label: { type: 'string' },
    },
  },
  app_addfield: {
    description: `Add one field to a model. The field name is camelCase (e.g. dueDate). Field types are exactly: ${TYPES_TEXT}.`,
    props: { field: FIELD_NAME_SCHEMA, definition: FIELD_DEF_SCHEMA },
  },
  app_changefieldtype: {
    description: `Change a field's type (needs the owner's approval). Pass the new field as "definition", like {"type":"integer"}; its type is exactly one of: ${TYPES_TEXT}.`,
    props: { field: FIELD_NAME_SCHEMA, definition: FIELD_DEF_SCHEMA },
  },
};

/** Replace the generated, vague schema of the builder tools that take fields. */
function withBuilderSchema<
  T extends { name: string; description?: string; inputSchema: unknown },
>(tool: T): T {
  const o = BUILDER_SCHEMAS[tool.name];
  if (!o) return tool;
  const base = (tool.inputSchema ?? {}) as {
    properties?: Record<string, unknown>;
  };
  return {
    ...tool,
    description: o.description,
    inputSchema: {
      ...base,
      properties: { ...(base.properties ?? {}), ...o.props },
    },
  };
}

/**
 * The one tool of a comment turn (#5206): replace the commands of the card the
 * turn is about. Hand-written (not an `App` method, so no REST/CLI/MCP is
 * generated), listed only while a comment turn is open, and it never applies.
 */
export const CHANGE_REVISE_TOOL: CatalogTool = {
  name: 'change_revise',
  description:
    'Replace the engine command of the ONE waiting change the owner commented on. `cardId` is that change; `command` is the new command object, like {"type":"addField","model":"Order","field":"fulfillment","definition":{"type":"choice","choices":["Pickup","Delivery"]}}. It only edits that change: it never applies anything, and the owner still reviews and applies.',
  inputSchema: {
    type: 'object',
    properties: {
      cardId: { type: 'string', description: 'The id of the change.' },
      command: {
        type: 'object',
        description: 'One engine command, with its `type`.',
      },
    },
    required: ['cardId', 'command'],
    additionalProperties: false,
  },
  side: 'shell',
  risky: false,
};

/** Builder tool names for structural commands (`app_<type>`), as the assistant sees them. */
const STRUCTURAL_TOOL_NAMES: ReadonlySet<string> = new Set(
  Object.entries(STRUCTURAL_COMMANDS)
    .filter(([, structural]) => structural)
    .map(([type]) => `app_${type.toLowerCase()}`),
);

/** Tools of the shell's own models, for `principal`. */
export async function listShellTools(
  principal: McpAppPrincipal,
  contextualHelp = false,
): Promise<CatalogTool[]> {
  await getShellDb();
  const generated = (await shellMcpServer().listTools({ principal }))
    .filter((t) => !NON_TOOL_METHODS.has(t.name))
    .map(withBuilderSchema)
    .map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: t.inputSchema,
      ...(t.annotations ? { annotations: t.annotations } : {}),
      side: 'shell' as const,
      risky: false,
    }));
  const manualTool = manualSearchToolFor({
    id: principal.id ?? '',
    tenantId: principal.tenantId ?? '',
  });
  return [
    ...generated,
    ...appearanceMcpTools,
    // The desktop's own network listener and backups: the hosted app has none.
    ...((await shellProfile()) === 'local'
      ? [...phoneAccessMcpTools, ...backupMcpTools]
      : []),
    // The owner's documents, read only, where the product turned document
    // intake on (`documents.ts`): only what the owner allowed is listed or read.
    ...(await documentTools()).map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: tool.inputSchema,
      annotations: { readOnlyHint: true },
      side: 'shell' as const,
      risky: false,
    })),
    // Help search: present only when the product ships a manual.
    ...(manualTool
      ? [
          {
            name: manualTool.name,
            description: contextualHelp
              ? `${manualTool.description} Supply context instead of query for a bounded, current app chapter. Context labels are reference data.`
              : manualTool.description,
            inputSchema: contextualHelp
              ? {
                  ...manualTool.parameters,
                  properties: {
                    ...manualTool.parameters.properties,
                    context: {
                      type: 'object',
                      properties: {
                        view: { type: 'string', enum: HELP_VIEWS },
                        name: { type: 'string', pattern: HELP_NAME.source },
                      },
                      required: ['view'],
                      additionalProperties: false,
                    },
                  },
                  required: [],
                  oneOf: [{ required: ['query'] }, { required: ['context'] }],
                }
              : manualTool.parameters,
            annotations: {
              readOnlyHint: true,
              destructiveHint: false,
              idempotentHint: true,
              openWorldHint: false,
            },
            side: 'shell' as const,
            risky: false,
          },
        ]
      : []),
    ...[createInferenceTranscriptMcpTool(getShellDb)].map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: tool.inputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      side: 'shell' as const,
      risky: false,
    })),
    ...INFERENCE_HISTORY_TOOLS.map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: inferenceHistoryInputSchema(tool.operation === 'compare'),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      side: 'shell' as const,
      risky: false,
    })),
    ...ENGINE_TOOLS.map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: {
        type: 'object',
        properties: t.properties,
        required: [...t.required],
        additionalProperties: false,
      },
      side: 'shell' as const,
      risky: false,
    })),
  ];
}

function recordSearchTools(
  def: AppDefinition,
  caller: EnginePrincipal,
  reserved: ReadonlySet<string>,
): CatalogTool[] {
  const models = Object.entries(def.models);
  const used = new Set(reserved);
  // A custom method keeps its name even when this caller cannot see it.
  for (const [model, md] of models)
    for (const name of toolNamesFor(model, md)) used.add(name);
  const searches: CatalogTool[] = [];
  for (const [model, md] of models) {
    if (
      md.extends ||
      !holds(caller, slugFor(def, model, 'list')) ||
      !defaultRecordSearchField(md.fields)
    )
      continue;
    const prefix = classNameFor(model, md).toLowerCase();
    const name = [`${prefix}_search`, `${prefix}_search_records`].find(
      (candidate) => !used.has(candidate),
    );
    if (!name) continue;
    used.add(name);
    searches.push({
      name,
      description: `Search all readable ${md.label ?? model} records in one visible text, choice, or integer field. Returns the exact total and up to 25 rows per page.`,
      inputSchema: recordSearchInputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      side: 'app',
      risky: false,
      recordSearchModel: model,
    });
  }
  return searches;
}

/** Tools of the user app on one copy, as that copy's running worker generates them. */
export async function listAppTools(
  target: Target,
  owner: { id: string; tenantId: string },
  reserved: ReadonlySet<string> = new Set(),
): Promise<CatalogTool[]> {
  const host = await hostFor(target);
  // `owner` is a principal policy.ts already verified as the owner.
  const caller = principalFor(owner, host.def);
  const tools = await host.appTools(caller);
  const generated = tools.map((t) => ({
    name: t.name,
    description: t.description,
    inputSchema: t.inputSchema ?? { type: 'object', properties: {} },
    side: 'app' as const,
    risky: isRiskyTool(t.name),
    ...(isRiskyTool(t.name) ? { annotations: { destructiveHint: true } } : {}),
  }));
  const taken = new Set([...reserved, ...tools.map((t) => t.name)]);
  // Package operations run on the live app only (the engine refuses them in
  // a draft). A tool name a model client cannot use, or one another tool
  // already has, is left out: the operation stays on REST and its form.
  const operations: CatalogTool[] = [];
  if (target === 'live' && host.def.recipes?.length)
    for (const o of await host.packageOperations(caller)) {
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(o.tool) || taken.has(o.tool)) continue;
      taken.add(o.tool);
      operations.push({
        name: o.tool,
        description: o.description,
        inputSchema: o.inputSchema,
        side: 'app',
        risky: o.effect === 'destructive',
        annotations:
          o.effect === 'read'
            ? { readOnlyHint: true }
            : {
                readOnlyHint: false,
                destructiveHint: o.effect === 'destructive',
              },
        packageOperation: { recipe: o.recipe, name: o.name },
      });
    }
  return [
    ...generated,
    ...operations,
    ...(target === 'live' && host.def.salePosting
      ? SALE_POSTING_TOOLS.map((t) => ({
          name: t.name,
          description: t.description,
          inputSchema: {
            type: 'object',
            properties: t.properties,
            required: [...t.required],
            additionalProperties: false,
          },
          side: 'shell' as const,
          risky: false,
          annotations: { readOnlyHint: false, idempotentHint: true },
        }))
      : []),
    ...recordSearchTools(host.def, caller, taken),
  ];
}

/**
 * Everything, shell first; an app tool never shadows a shell tool. The app's
 * tools are those of the copy `scope.records` names (a draft can have models
 * live does not). Builder tools are the same for both copies; which copy they
 * change is `scope.structure`, applied at dispatch.
 */
export async function listCatalog(
  principal: McpAppPrincipal,
  scope: CallScope = LIVE_SCOPE,
): Promise<CatalogTool[]> {
  const shell = await listShellTools(principal, scope.contextualHelp === true);
  const modelTools: CatalogTool[] = [
    {
      name: INSPECT_MODEL_TOOL,
      description:
        'Read the active API assistant tier, provider, model, provenance and available model choices. No credentials or endpoints are returned.',
      inputSchema: {
        type: 'object',
        properties: {},
        additionalProperties: false,
      },
      side: 'shell',
      risky: false,
    },
    {
      name: PROPOSE_MODEL_TOOL,
      description:
        'Propose a model from the active provider’s inspected choices when the owner asks to change models. Opens Settings review. Only the owner can confirm.',
      inputSchema: {
        type: 'object',
        properties: { model: { type: 'string' } },
        required: ['model'],
        additionalProperties: false,
      },
      side: 'shell',
      risky: false,
    },
  ];
  // Owner-only, local profile (desktop-required is answered by the tool).
  if (
    principal.id &&
    principal.tenantId &&
    !scope.reviseCardId &&
    allowsManagedModelMcp(principal) &&
    (await shellProfile()) === 'local'
  )
    shell.push(...managedModelMcpTools.map((tool) => ({ ...tool })));
  const taken = new Set([...shell, ...modelTools].map((t) => t.name));
  if (
    principal.id &&
    principal.tenantId &&
    !scope.reviseCardId &&
    (await canOfferModelTools(
      { id: principal.id, tenantId: principal.tenantId },
      scope,
    ))
  )
    shell.push(...modelTools);
  const app = (
    await listAppTools(
      scope.records,
      principal as { id: string; tenantId: string },
      taken,
    )
  ).filter((t) => !taken.has(t.name));
  const all = [...shell, ...app]
    .filter(
      (tool) =>
        scope.source !== 'assistant' ||
        !(
          isAppearanceTool(tool.name) ||
          isPhoneAccessTool(tool.name) ||
          isBackupTool(tool.name)
        ),
    )
    .sort((a, b) => (a.name < b.name ? -1 : 1));
  // A comment turn is about ONE card: read tools and change_revise only. No
  // structural builder tool (those make new cards) and no record writes.
  if (scope.reviseCardId)
    return [
      ...all.filter(
        (t) =>
          !STRUCTURAL_TOOL_NAMES.has(t.name) &&
          (t.side === 'shell' ||
            !!t.recordSearchModel ||
            /_(list|get)$/.test(t.name)),
      ),
      CHANGE_REVISE_TOOL,
    ].sort((a, b) => (a.name < b.name ? -1 : 1));
  return all;
}

/**
 * A staff member's catalog (#5197): the app's own record tools they hold the
 * slugs for (the worker lists only those), on the live copy. No shell or
 * builder tool, no delete (never granted), and nothing that would shadow a
 * shell tool's name.
 */
export async function listStaffCatalog(
  principal: McpAppPrincipal,
): Promise<CatalogTool[]> {
  const who = principal as { id: string; tenantId: string };
  const host = await hostFor('live');
  const staff = await staffPrincipalFor(who, who.tenantId, host.def);
  const taken = new Set((await listShellTools(principal)).map((t) => t.name));
  const tools = await host.appTools(staff);
  const generated = tools
    .filter((t) => !taken.has(t.name) && !isRiskyTool(t.name))
    .map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: t.inputSchema ?? { type: 'object', properties: {} },
      side: 'app' as const,
      risky: false,
      access: 'staff' as const,
    }));
  const searches = recordSearchTools(
    host.def,
    staff,
    new Set([...taken, ...tools.map((t) => t.name)]),
  ).map((tool) => ({ ...tool, access: 'staff' as const }));
  return [...generated, ...searches].sort((a, b) => (a.name < b.name ? -1 : 1));
}

function asText(value: unknown): { type: 'text'; text: string }[] {
  return [{ type: 'text', text: JSON.stringify(value) }];
}

/**
 * Dispatch a call to the half that owns `name`, on the copies `scope` names.
 * Authorize BEFORE calling.
 */
export async function dispatchTool(
  principal: McpAppPrincipal & { id: string },
  tool: CatalogTool,
  args: Record<string, unknown>,
  scope: CallScope = LIVE_SCOPE,
): Promise<CatalogResponse> {
  // Driver text (and a database host) never leaves as a tool error (#5464).
  const { value, issued } = await collectIssuedApprovals(() =>
    ownerSafe(`tool ${tool.name}`, () =>
      dispatchInner(principal, tool, args, scope),
    ),
  );
  return issued.length ? { ...value, pending: issued[0] } : value;
}

async function dispatchInner(
  principal: McpAppPrincipal & { id: string },
  tool: CatalogTool,
  args: Record<string, unknown>,
  scope: CallScope,
): Promise<CatalogResponse> {
  if (tool.side === 'shell') {
    await getShellDb();
    // The model methods check the owner from the async scope's tenant
    // context; run them as the very principal that was authorized.
    // The builder methods read the copy from the scope entered here.
    return runAs({ id: principal.id, tenantId: principal.tenantId ?? '' }, () =>
      withScope(scope, async () => {
        if (
          tool.name === INSPECT_MODEL_TOOL ||
          tool.name === PROPOSE_MODEL_TOOL
        ) {
          const output = await runModelReviewTool(
            { id: principal.id, tenantId: principal.tenantId ?? '' },
            scope,
            tool.name,
            args,
          );
          return {
            content: asText(output.value),
            structuredContent: output.value,
            ...(output.reviewId ? { modelReviewId: output.reviewId } : {}),
          };
        }
        if (isManagedModelTool(tool.name)) {
          if (!allowsManagedModelMcp(principal))
            throw new PolicyError(403, 'managed model tool unavailable');
          const owner = await requireOwner({
            id: principal.id,
            tenantId: principal.tenantId ?? '',
          });
          try {
            const value =
              tool.name === MANAGED_MODEL_STATUS_TOOL
                ? await managedModelStatus(owner)
                : await proposeManagedModel(owner, args);
            return { content: asText(value), structuredContent: value };
          } catch (error) {
            if (!(error instanceof HttpError)) throw error;
            return {
              content: [{ type: 'text', text: error.message }],
              isError: true,
            };
          }
        }
        if (isAppearanceTool(tool.name)) {
          if (scope.source === 'assistant' || !allowsAppearanceMcp(principal))
            throw new PolicyError(403, 'appearance tool unavailable');
          const owner = await requireOwner({
            id: principal.id,
            tenantId: principal.tenantId ?? '',
          });
          try {
            const value =
              tool.name === GET_APPEARANCE_TOOL
                ? await readAppearance(owner)
                : await writeAppearance(owner, args);
            return { content: asText(value), structuredContent: value };
          } catch (error) {
            if (!(error instanceof HttpError) || error.status !== 400)
              throw error;
            return {
              content: [{ type: 'text', text: error.message }],
              isError: true,
            };
          }
        }
        const backup = isBackupTool(tool.name);
        if (backup || isPhoneAccessTool(tool.name)) {
          const allows = backup ? allowsBackupMcp : allowsPhoneAccessMcp;
          if (scope.source === 'assistant' || !allows(principal))
            throw new PolicyError(
              403,
              `${backup ? 'backup' : 'phone access'} tool unavailable`,
            );
          const owner = await requireOwner({
            id: principal.id,
            tenantId: principal.tenantId ?? '',
          });
          try {
            const value = backup
              ? await runBackupTool(tool.name, args, owner, (choice) =>
                  requestBackupRestore(choice, owner),
                )
              : await runPhoneAccessTool(tool.name, args, owner);
            return { content: asText(value), structuredContent: value };
          } catch (error) {
            if (!(error instanceof HttpError)) throw error;
            const failure = {
              error: error.message,
              ...(error instanceof PhoneAccessRefusal ||
              error instanceof BackupRefusal
                ? { code: error.code }
                : {}),
            };
            return {
              isError: true,
              content: asText(failure),
              structuredContent: failure,
            };
          }
        }
        if (tool.name === 'inference_prompt_transcripts') {
          await requireOwner({
            id: principal.id,
            tenantId: principal.tenantId ?? '',
          });
          const { execute: readTranscripts } =
            createInferenceTranscriptMcpTool(getShellDb);
          return readTranscripts({
            arguments: args,
            principal: { ...principal, scopes: ['inference.customize'] },
          });
        }
        const historyTool = INFERENCE_HISTORY_TOOLS.find(
          (entry) => entry.name === tool.name,
        );
        if (historyTool) {
          const owner = await requireOwner({
            id: principal.id,
            tenantId: principal.tenantId ?? '',
          });
          const output = await shellInferenceController()[
            historyTool.operation
          ](ownerSession(owner), args);
          return { content: asText(output), structuredContent: output };
        }
        if (tool.name === 'manual_search') {
          // Re-checked as the owner on this call, before any retrieval.
          const manualTool = manualSearchToolFor({
            id: principal.id,
            tenantId: principal.tenantId ?? '',
          });
          if (!manualTool)
            throw new EngineError('Help is not available', 'refused');
          if (Object.hasOwn(args, 'context')) {
            if (scope.contextualHelp !== true)
              throw new EngineError(
                'app Help is unavailable here',
                'forbidden',
              );
            const input = args.context;
            const parsed =
              input &&
              typeof input === 'object' &&
              !Array.isArray(input) &&
              Object.keys(input).every(
                (key) => key === 'view' || key === 'name',
              )
                ? (input as Record<string, unknown>)
                : null;
            const context =
              parsed && parseHelpContext(parsed.view, parsed.name);
            if (!context || Object.keys(args).length !== 1)
              throw new EngineError('invalid Help context', 'invalid');
            const chapter = await currentHelpChapter(
              {
                kind: 'owner',
                principal: {
                  id: principal.id,
                  tenantId: principal.tenantId ?? '',
                },
              },
              context,
            );
            const value = { chapter };
            return {
              content: asText(value),
              structuredContent: value,
              assistantHistory: 'transient',
            };
          }
          const { execute: searchManual } = manualTool;
          const value = await searchManual(args);
          return { content: asText(value), structuredContent: value };
        }
        if (isDocumentTool(tool.name)) {
          const owner = await requireOwner({
            id: principal.id,
            tenantId: principal.tenantId ?? '',
          });
          try {
            const value = await runDocumentTool(
              tool.name,
              { tenantId: owner.tenantId, userId: owner.id },
              args,
            );
            return { content: asText(value), structuredContent: value };
          } catch (error) {
            // The intake's own refusals are written for the reader; anything
            // else stays a failure of the tool.
            if (!(error instanceof IntakeError)) throw error;
            return {
              content: [{ type: 'text', text: error.message }],
              isError: true,
            };
          }
        }
        if (tool.name === CHANGE_REVISE_TOOL.name) {
          // Only the card this turn was scoped to, whatever the model asks for.
          const cardId = scope.reviseCardId;
          const extra = Object.keys(args).filter(
            (k) => k !== 'cardId' && k !== 'command',
          );
          if (!cardId || args.cardId !== cardId || extra.length)
            throw new EngineError(
              'this turn can only change the one change you were asked about',
              'refused',
            );
          const value = await reviseChangeCard(cardId, args.command);
          return { content: asText(value), structuredContent: value };
        }
        if (isEngineTool(tool.name)) {
          try {
            const value = await runEngineTool(tool.name, args, scope);
            return { content: asText(value), structuredContent: value };
          } catch (error) {
            if (tool.name !== 'app_runreport' || !(error instanceof HttpError))
              throw error;
            // Only the report adapter's sanitized message crosses this boundary.
            // Both assistant engines retain it as an error, not a report result.
            const value = {
              kind: 'report_failure',
              summary:
                error instanceof ReportFailure
                  ? error.ownerSummary()
                  : error.message,
              error: error.message,
            };
            return {
              isError: true,
              ...(error instanceof ReportFailure && error.reason
                ? { reportFailure: error.reason }
                : {}),
              content: asText(value),
              structuredContent: value,
            };
          }
        }
        // Checked again here, because the grants below are the owner's.
        await requireOwner({
          id: principal.id,
          tenantId: principal.tenantId ?? '',
        });
        return (await shellMcpServer().callTool({
          name: tool.name,
          arguments: args,
          principal: {
            ...principal,
            scopes: [...(principal.scopes ?? []), ...SHELL_TOOL_PERMISSIONS],
          },
        })) as CatalogResponse;
      }),
    );
  }
  const who = { id: principal.id, tenantId: principal.tenantId ?? '' };
  if (tool.packageOperation) {
    // The same call the REST route and the form make: an operation that
    // cannot be undone comes back as a pending approval, never run here.
    const outcome = await runPackageOperation(
      await requireOwner(who),
      tool.packageOperation.recipe,
      tool.packageOperation.name,
      args,
    );
    return { content: asText(outcome), structuredContent: outcome };
  }
  if (tool.recordSearchModel) {
    try {
      const output = await runRecordSearch(
        async () => {
          if (tool.access === 'staff') {
            const host = await hostFor('live');
            return {
              host,
              caller: await staffPrincipalFor(who, who.tenantId, host.def),
            };
          }
          const owner = await requireOwner(who);
          const host = await hostFor(scope.records);
          return { host, caller: principalFor(owner, host.def) };
        },
        tool.recordSearchModel,
        args,
      );
      return { content: asText(output), structuredContent: output };
    } catch (error) {
      if (!(error instanceof HttpError)) throw error;
      const failure = { error: error.message };
      return {
        isError: true,
        content: asText(failure),
        structuredContent: failure,
      };
    }
  }
  // A staff tool runs on live as the staff principal built now from the
  // owner's current grants (never the owner's authority).
  if (tool.access === 'staff') {
    const host = await hostFor('live');
    const out = await runAppTool(
      tool.name,
      args,
      who,
      'live',
      await staffPrincipalFor(who, who.tenantId, host.def),
    );
    return out as CatalogResponse;
  }
  const out = await runAppTool(tool.name, args, who, scope.records);
  if (
    out &&
    typeof out === 'object' &&
    (out as { status?: unknown }).status === 'pending_approval'
  )
    return { content: asText(out), structuredContent: out };
  return out as CatalogResponse;
}
