import { localizeRecipeDefinition } from '@happyvertical/smrt-core/cookbook/engine';
/** Documented local SvelteKit composition over the existing runtime and cookbook APIs. */

import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  executeAsPrincipal,
  type PrincipalTool,
} from '@happyvertical/smrt-agents';
import type {
  McpAppPrincipal,
  McpWorkflowToolDefinition,
} from '@happyvertical/smrt-app-mcp';
import { toMcpWorkflowTool } from '@happyvertical/smrt-app-mcp/host-operations';
import { mountMcpAppRoute } from '@happyvertical/smrt-app-mcp/sveltekit';
import {
  createSqliteOwnerApprovalStore,
  isApprovalOwner,
  OwnerApprovalAuthority,
  OwnerApprovalContinuations,
  readOriginFile,
} from '@happyvertical/smrt-app-runtime';
import {
  createOwnerLinkHandler,
  createSessionLayoutLoad,
  createSmrtSvelteKitRuntime,
  isLoopbackAddress,
  type SmrtRuntimeLocals,
  type SmrtSvelteKitRuntime,
  type SmrtSvelteKitRuntimeOptions,
} from '@happyvertical/smrt-app-runtime/sveltekit';
import {
  buildManifestToolCatalog,
  chatUnconfiguredBody,
  describeAssistantTool,
  invokeManifestTool,
  isMoneyField,
  type ManifestTool,
  manifestToolToAITool,
  requiresOwnerApproval,
} from '@happyvertical/smrt-chat';
import { readAssistantTurnStream } from '@happyvertical/smrt-chat/assistant-turn';
import {
  type AgentCliChatBinding,
  createAgentCliTurnDriver,
  createChatGPTAssistantAI,
  createInferenceAssistantAdapters,
} from '@happyvertical/smrt-chat/engines';
import {
  type AssistantModelSelection,
  type AssistantRequestContext,
  AssistantRouteError,
  type AssistantService,
  configuredAssistantAI,
  configuredServiceConnection,
  type MountAssistantRoutesOptions,
  mountAssistantRoutes,
  prepareAssistantApiTarget,
  resolveAssistantPrincipalFromLocals,
  resolveChatAssistantTier,
} from '@happyvertical/smrt-chat/sveltekit';
import {
  type AiRunBudget,
  type AiRunContext,
  apiPrincipalFromLocals,
  configuredAiProvider,
  type InferenceTier,
  linkedWritePermissions,
  ObjectRegistry,
  resolveOperationPermissionAlias,
  toSnakeCase,
  withEmbeddedWriteTransaction,
} from '@happyvertical/smrt-core';
import {
  type ActivationCoordinator,
  type ActivationManifest,
  createActivationCoordinator,
} from '@happyvertical/smrt-core/activation';
import {
  type AppModelSnapshot,
  cookbookModelCatalog,
  createAppModelEditor,
  createSqliteAppModelHistory,
} from '@happyvertical/smrt-core/app-models';
import {
  APP_TOOL_NAMES,
  validateCookbook,
} from '@happyvertical/smrt-core/cookbook';
import {
  BUNDLED_COOKBOOK_TEMPLATES,
  COOKBOOK_TOOL_NAMES,
  CookbookToolError,
  type CookbookToolOptions,
  createCookbookToolService,
  setCookbookToolService,
} from '@happyvertical/smrt-core/cookbook/tools';
import {
  isCrudToolAction,
  resolveApiMethodExposure,
} from '@happyvertical/smrt-core/generators/custom-action';
import {
  MCPGenerator,
  type MCPTool,
} from '@happyvertical/smrt-core/generators/mcp';
import { APIGenerator } from '@happyvertical/smrt-core/generators/rest';
import {
  OperationError,
  type OperationSchema,
  validateOperationInput,
} from '@happyvertical/smrt-core/operation-surface';
import {
  createCookbookRuntimeExposure,
  filterRuntimeCookbookSnapshot,
  filterRuntimeExposure,
  isRuntimeModelEnabled,
  type RuntimeExposureModel,
  setRuntimeExposureGate,
} from '@happyvertical/smrt-core/runtime-exposure';
import type { LocalTextProvider } from '@happyvertical/smrt-desktop/local-inference';
import {
  type DesktopManagedLocalModel,
  desktopManagedLocalModel,
  mountManagedLocalModelRoutes,
} from '@happyvertical/smrt-desktop/managed-local-model';
import { createAppleFoundationModelsProvider } from '@happyvertical/smrt-inference/local-apple';
import {
  type AssistantSettings,
  type ChatGPTPlanConnection,
  createAgentCliService,
  createChatGPTPlanConnection,
  createInferenceHistoryMcpTools,
  createInferencePreferences,
  createInferenceSettingsController,
  createInferenceSettingsHost,
  createInferenceTranscriptMcpTool,
  engineTierModel,
  INFERENCE_PERMISSION_DEFINITIONS,
  type InferenceControllerSession,
  type InferenceEngineId,
  type InferenceSettingsHost,
  inferenceHistoryResponse,
  inferencePreferenceKind,
  inferenceTranscriptResponse,
  locateCli,
  nextEngineModel,
  resolveEngineEffort,
  tokenCredentials,
} from '@happyvertical/smrt-inference/server';
import { TaskRunner } from '@happyvertical/smrt-jobs';
import {
  createAssistantSettingsPreference,
  createPrebuiltComponentsPreference,
  createPreferenceStore,
  getPreferencePrincipal,
  registerPreferenceKind,
} from '@happyvertical/smrt-preferences';
import type { ResolvedPrompt } from '@happyvertical/smrt-prompts';
import type { ApiKeyChange } from '@happyvertical/smrt-svelte/connect-ai';
import {
  apiKeyMatchesService,
  apiKeyWithService,
  connectionMatchesService,
  listApiKeyModels,
  mountConnectAiRoutes,
  refuseServiceWithoutKey,
  saveApiKeyChoice,
} from '@happyvertical/smrt-svelte/connect-ai/server';
import {
  buildCookbookShell,
  type CookbookAppData,
  catalogFromManifests,
  readInstalledManifests,
} from '@happyvertical/smrt-svelte/cookbook/server';
import type { OnboardingState } from '@happyvertical/smrt-svelte/onboarding';
import { applyShellLayout } from '@happyvertical/smrt-svelte/workspace/layout';
import { withTenant } from '@happyvertical/smrt-tenancy';
import type { Cookbook } from '@happyvertical/smrt-types';
import {
  DEFAULT_ROLE_PERMISSION_PATTERNS,
  PermissionCatalogService,
  PermissionResolver,
  RolePermissionCollection,
  registerPermissionDefinitions,
  UserCollection,
} from '@happyvertical/smrt-users';
import type { RequestEvent, ServerLoad } from '@sveltejs/kit';
import { error, redirect } from '@sveltejs/kit';
import type { Handle } from '@sveltejs/kit/hooks';
import { approvalDetails, changeProblem } from './approval-details.js';
import {
  AttentionAccessError,
  type AttentionPrincipal,
  approvalAttentionSource,
  approvalRevision,
  createCookbookAttention,
  DOCUMENT_ATTENTION_TITLE,
  workbookAttentionSource,
} from './attention.js';
import {
  BUILT_IN_ERRORS,
  BUILT_IN_LIMITS,
  BUILT_IN_MODEL,
  BUILT_IN_NO_CHANGES,
  builtInFailure,
  builtInTooLong,
  createBuiltInModel,
} from './built-in-model.js';
import {
  type CookbookCollectionDefinition,
  compiledCookbookCollectionModels,
  createCompositionAdmission,
  projectCookbookCollections,
} from './composition-admission.js';
import {
  hostCompositionIdentity,
  hostCookbookLibrary,
} from './cookbook-library.js';
import {
  createDictationRoutes,
  desktopSpeechHelper,
  type MacSpeechHelper,
} from './dictation.js';
import {
  createDocumentTools,
  DOCUMENT_TOOLS,
  DOCUMENTS_PERMISSION,
} from './document-tools.js';
import {
  HELP_PERMISSION,
  helpInstruction,
  helpTool,
  readProductHelp,
} from './help.js';
import { withoutHostOwned } from './host-owned.js';
import { createCookbookIntake, IntakeError, readPdfUpload } from './intake.js';
import { createIntakeApi, intakeFailureResponse } from './intake-api.js';
import { INTAKE_MODEL_IDS } from './intake-models.js';
import {
  createListTools,
  LISTS_CHANGE,
  LISTS_DESCRIBE,
  listChangeDetails,
} from './list-tools.js';
import {
  COOKBOOK_OLLAMA_URL,
  cookbookOllamaModels,
  createCookbookLocalSelection,
} from './local-inference.js';
import { localSessionSeconds, renewingOwnerLink } from './local-session.js';
import {
  LOCAL_TOO_LONG,
  localTooLong,
  MANAGED_INPUT_BYTES,
  MANAGED_OUTPUT_TOKENS,
  managedCookbookAI,
  managedDesktopSession,
  plainAmountsAI,
  type SavedRecord,
} from './managed-local-model.js';
import { localRecordsPrompt } from './managed-tools.js';
import {
  type DirectChanges,
  directChanges,
  gradeOf,
  type ModelGrade,
  ollamaWeights,
} from './model-grades.js';
import {
  createNativeCookbookRecipes,
  isFieldHidden,
  type NativeCookbookRecipeOptions,
  OPERATION_MONEY,
} from './native-recipes.js';
import { createCookbookOnboarding } from './onboarding.js';
import { asPageRead } from './page-read.js';
import {
  createPluginMode,
  PLUGIN_CLIENTS,
  PLUGIN_PERMISSION,
  type PluginModeState,
} from './plugin-mode.js';
import { createCookbookQa, QA_PERMISSION } from './qa.js';
import {
  createCookbookQuestions,
  QUESTION_MODEL_IDS,
  QuestionsError,
  type QuestionsRaiser,
  runWaitingTool,
  WAITING_TOOLS,
} from './questions.js';
import { createRecordSources } from './record-sources.js';
import { createRecordTools, isRecordTool } from './record-tools.js';
import type { ApiKeySettingsController } from './settings.js';
import { requireSettingsSession } from './settings.js';
import {
  type CookbookManagedTarget,
  createCookbookHostState,
  readCookbookEngineBinding,
} from './state.js';
import { adviseWorkbook } from './workbook-advisor.js';
import { createWorkbookApply } from './workbook-apply.js';
import { initializeWorkbookApplyStore } from './workbook-apply-store.js';
import {
  COOKBOOK_CHANGE_WORKFLOW,
  createCookbookWorkflowRuns,
  isCookbookApplyStep,
  readInput as readWorkflowInput,
  WORKFLOW_RUN_BUDGET,
  type WorkflowRunBudget,
  type WorkflowRunExecution,
} from './workflow-runs.js';

/**
 * The assistant turn's limits (#5005): its budget (stored on the turn's AI
 * run, enforced by core and the loop) and the per-call output cap and kept
 * tool result size, which stay loop options.
 */
const ASSISTANT_TURN_LIMITS = Object.freeze({
  budget: Object.freeze({
    maxSteps: 24,
    maxTokens: 160_000,
    maxDurationMs: 600_000,
    callTimeoutMs: 180_000,
  }) satisfies AiRunBudget,
  maxTokens: 16_384,
  toolResultChars: 40_000,
});

const describePublicAssistantTool: typeof describeAssistantTool = (
  name,
  _args,
  outcome,
) =>
  describeAssistantTool(
    outcome ? name : 'change',
    undefined,
    outcome ? { ok: outcome.ok, observation: undefined } : undefined,
    { recordLabels: 'generic' },
  );

// Only the core editor's bounded human command captions may become public.
// Labels containing implementation syntax fall back without altering the ledger.
const personChangeSummary = (
  value: unknown,
  prospective = false,
): string | undefined => {
  if (
    typeof value !== 'string' ||
    value.length > 180 ||
    !/^(Added|Renamed|Removed|Hid|Showed|Undid|Use|Used|Configured|Enabled|Disabled) [\p{L}\p{N} ’'(),-]+\.?$/u.test(
      value,
    ) ||
    /[a-z][A-Z]/.test(value) ||
    /\b(?:revision|cookbook|smrt|profile|tenant|identity|schema|namespace|class|package)\b/i.test(
      value,
    )
  )
    return undefined;
  if (!prospective) return value.replace(/^Use /, 'Used ');
  const verbs: Record<string, string> = {
    added: 'Add',
    renamed: 'Rename',
    removed: 'Remove',
    hid: 'Hide',
    showed: 'Show',
    use: 'Use',
    used: 'Use',
    configured: 'Configure',
    enabled: 'Enable',
    disabled: 'Disable',
  };
  return value
    .replace(
      /^(Added|Renamed|Removed|Hid|Showed|Use|Used|Configured|Enabled|Disabled) /,
      (verb) => `${verbs[verb.trim().toLowerCase()]} `,
    )
    .replace(/ and kept its data(\.?)$/, ' and keep its data$1');
};

export type {
  NativeCookbookRecipeOptions,
  NativeRecipeSettings,
  NativeStockLevelsRead,
  NativeStockLevelsReader,
} from './native-recipes.js';

export interface CookbookHostOptions {
  runtime: SmrtSvelteKitRuntime;
  packageName?: string;
  application?: string;
  activation?: () => ActivationCoordinator;
  root?: string;
  /** Inject a validated installed catalog/document in tests or generated hosts. */
  app?: {
    cookbook: Cookbook;
    catalog: CookbookToolOptions['catalog'];
    /** Exact compiled provider and profile fingerprint for template reviews. */
    compositionIdentity?: string;
    /** Compiled provider models for an explicit production composition. */
    hostedModels?: readonly string[];
  };
  /** The generated collection definitions used by the stock model page. */
  compiledCollections?: readonly CookbookCollectionDefinition[];
  title?: string;
  /** Optional statically compiled recipe operations and their approved settings. */
  nativeRecipes?: NativeCookbookRecipeOptions;
  /** A lower known context limit for the native cookbook's local Ollama model. */
  localOllamaContextLength?: number;
  /** Trusted in-process service override. Desktop startup owns the default registration. */
  managedLocalModel?: DesktopManagedLocalModel;
  /**
   * Trusted in-process override of the AI built into this Mac. The default
   * runs the desktop app's helper and is unavailable without it.
   */
  builtInModel?: LocalTextProvider;
  /**
   * Trusted in-process override of this Mac's own speech recognition. The
   * default runs the desktop app's helper and is unavailable without it.
   */
  macSpeech?: MacSpeechHelper;
  /** Opt-in first-run composition; owner sign-in remains runtime-owned. */
  onboarding?: boolean;
  assistant?: Pick<
    MountAssistantRoutesOptions,
    'ai' | 'systemPrompt' | 'onError'
  >;
  /** In-process test/host seams; inference still owns vendor discovery and credentials. */
  cli?: ReturnType<typeof createAgentCliService>;
  chatgpt?: ChatGPTPlanConnection;
  /**
   * The app's setting for the cookbook change workflow's budget (#5005);
   * unset keys keep {@link WORKFLOW_RUN_BUDGET}. `steps` is the workflow
   * definition's step count.
   */
  workflowBudget?: Partial<WorkflowRunBudget>;
  /**
   * Test seams for document intake. Server-side construction only: the clock
   * its deadlines read, an extraction adapter standing in for the default
   * (unpdf, text only), and how often repair and retention maintenance runs.
   */
  intake?: {
    now?: () => Date;
    adapter?: import('@happyvertical/smrt-ingestion/server').ExtractionAdapter;
    recognizePages?: import('./page-text-recognition.js').PageTextRecognizer;
    maintenanceMs?: number;
    /**
     * Whether documents waiting on the owner join the attention queue
     * (default true). Off only for a unit host with no intake tables, where
     * the source could only ever read as unavailable.
     */
    attention?: boolean;
  };
}

/** What these write tools need on the models they write linked records of. */
async function linkedPermissionsOf(
  tools: readonly ManifestTool[],
): Promise<string[]> {
  const needed = await Promise.all(
    tools.map((tool) =>
      linkedWritePermissions(tool.qualifiedName ?? tool.className, tool.action),
    ),
  );
  return needed.flat();
}

async function readHostApp(
  options: Pick<CookbookHostOptions, 'root' | 'app'>,
): Promise<NonNullable<CookbookHostOptions['app']>> {
  const root = options.root ?? process.cwd();
  return (
    options.app ??
    (await (async () => {
      const manifests = withoutHostOwned(await readInstalledManifests(root));
      const catalog = catalogFromManifests(manifests, true);
      const packageJson = JSON.parse(
        await readFile(join(root, 'package.json'), 'utf8'),
      );
      const checked = validateCookbook(
        JSON.parse(await readFile(join(root, 'smrt.cookbook.json'), 'utf8')),
        { recipes: catalog.recipes.map((r) => r.id) },
      );
      if (!checked.ok) throw new Error(checked.errors.join('; '));
      const cookbooks = hostCookbookLibrary(
        packageJson.smrtNativeProfile,
        checked.cookbook,
      );
      // The catalog keeps search/help while dropping full model declarations.
      return {
        cookbook: checked.cookbook,
        compositionIdentity: hostCompositionIdentity(
          manifests,
          packageJson.smrtNativeProfile,
        ),
        catalog: {
          ...catalog,
          ...(cookbooks ? { cookbooks } : {}),
          recipes: catalog.recipes.map((r) => ({
            ...r,
            requires: r.requires ?? [],
          })),
        },
      };
    })())
  );
}

/** Normal local runtime, with fixed-graph SQLite activation before owner bootstrap. */
export function createCookbookApplication(
  options: Omit<
    CookbookHostOptions,
    'runtime' | 'activation' | 'packageName'
  > & {
    packageName: string;
    lazyActivation: {
      manifest: ActivationManifest;
      loaders: Record<string, () => Promise<unknown>>;
      scope: string;
      alwaysOn?: string[];
    };
    runtimeOptions?: Omit<
      SmrtSvelteKitRuntimeOptions,
      'createSchema' | 'prepareDatabase'
    >;
  },
) {
  let activation: ActivationCoordinator;
  const runtime = createSmrtSvelteKitRuntime({
    sessionTtlSeconds: localSessionSeconds(),
    ...options.runtimeOptions,
    createSchema: false,
    prepareDatabase: async (db, context) => {
      if (context.profile !== 'local')
        throw new Error('Cookbook host requires the local SQLite runtime');
      const app = await readHostApp(options);
      const state = await createCookbookHostState(
        db,
        app.catalog,
        app.cookbook,
      );
      const graph = options.lazyActivation;
      activation = createActivationCoordinator({
        scope: graph.scope,
        packageName: options.packageName!,
        db,
        // The only schema step this local app has: after boot() the startup
        // check accepts this handle without a `smrt db:migrate` record.
        provisionsDatabase: true,
        manifest: graph.manifest,
        loaders: graph.loaders,
        alwaysOn: [
          ...(graph.alwaysOn ??
            Object.keys(graph.manifest.models).filter((id) =>
              /^@happyvertical\/smrt-(users|profiles|tenancy|chat|approvals|preferences|inference|secrets|jobs|languages):/.test(
                id,
              ),
            )),
          // The narrow questions set behind owner questions: five models, no
          // other part of smrt-projects. Additive; boot creates what is missing.
          ...QUESTION_MODEL_IDS.filter((id) =>
            Object.hasOwn(graph.manifest.models, id),
          ),
          // Document intake's records and the stored originals behind them:
          // host-owned, never recipes, REST or MCP. Additive like the above.
          ...INTAKE_MODEL_IDS.filter((id) =>
            Object.hasOwn(graph.manifest.models, id),
          ),
        ],
        readEnabled: () =>
          state.enabledModelUnion(
            async (tenantId) =>
              (
                await (
                  await createSqliteAppModelHistory({
                    db,
                    tenantId,
                    application: options.application ?? options.packageName,
                  })
                ).read()
              ).at(-1)?.after,
          ),
      });
      setRuntimeExposureGate({ isEnabled: () => false });
      await activation.boot();
    },
  });
  // `vite dev` evaluates the app's server module again after an edit, in the
  // same process. Job handlers are process-wide, so the application it replaces
  // has to stop first; until then the new one only waits.
  const running = globalThis as { [APPLICATION]?: () => Promise<void> };
  const replaced = running[APPLICATION]?.().catch(() => {});
  const { retire, ...host } = createHost(
    { ...options, runtime, activation: () => activation },
    replaced,
  );
  running[APPLICATION] = retire;
  return host;
}
/** A century: until the owner decides. The approval store needs an end date. */
const APPROVAL_LIFETIME_MS = 100 * 365 * 24 * 60 * 60_000;
const APPLICATION = Symbol.for(
  '@happyvertical/smrt-template-sveltekit/cookbook-application',
);

function isNativeReadOnly(
  model: RuntimeExposureModel | undefined,
  protectedModels: ReadonlySet<string>,
): boolean {
  return (
    !!model &&
    (protectedModels.has(model.qualifiedName ?? '') ||
      model.replacedQualifiedNames?.some((name) =>
        protectedModels.has(name),
      ) === true)
  );
}

/** One local owner host per process. Construct before runtime.init seeds permissions. */
export function createCookbookHost(options: CookbookHostOptions) {
  const { retire: _, ...host } = createHost(options);
  return host;
}

function createHost(options: CookbookHostOptions, after?: Promise<void>) {
  const { runtime } = options;
  const managedControl = () =>
    options.nativeRecipes && !options.assistant?.ai
      ? (options.managedLocalModel ?? desktopManagedLocalModel())
      : null;
  // The same hosts that can use a downloaded model can use the Mac's own.
  const builtIn =
    options.nativeRecipes && !options.assistant?.ai
      ? createBuiltInModel(
          options.builtInModel ?? createAppleFoundationModelsProvider(),
        )
      : null;
  const isBuiltIn = (target?: CookbookManagedTarget) =>
    target?.id === BUILT_IN_MODEL.id;
  /** The one on-device provider a saved choice names; never a substitute. */
  const onDeviceProvider = async (target: CookbookManagedTarget) => {
    const { id, revision } = target;
    const provider = isBuiltIn(target)
      ? await builtIn?.selected(id, revision)
      : await managedControl()?.selected(id, revision);
    return provider?.target.id === id &&
      provider.target.kind === (isBuiltIn(target) ? 'system' : 'managed')
      ? provider
      : null;
  };
  /** Once the choice has changed, free the downloaded model it left running. */
  const freeUnchosenModel = async (tenantId: string, userId: string) => {
    const control = managedControl();
    if (!control?.unload) return;
    // The saved choice stands whatever happens here: a model still running is
    // stopped at quit.
    try {
      const { managedTarget } = await readCookbookEngineBinding(
        await runtime.database(),
        tenantId,
        userId,
      );
      // Not awaited: an answer in progress ends first.
      control.unload(managedTarget?.id).catch(() => {});
    } catch {}
  };
  const protectedModels = new Set(options.nativeRecipes?.readOnlyModels);
  registerPreferenceKind(inferencePreferenceKind, { replace: true });
  const history = options.nativeRecipes?.workbook?.history;
  const help = readProductHelp();
  const helpSearch = help && helpTool(help);
  registerPermissionDefinitions([
    ...(help
      ? [
          {
            slug: HELP_PERMISSION,
            category: 'app',
            name: 'Look things up in Help',
            description: 'Search this app’s Help to answer how to use it',
          },
        ]
      : []),
    ...INFERENCE_PERMISSION_DEFINITIONS,
    {
      slug: QA_PERMISSION,
      category: 'app',
      name: 'Local QA reports',
      description:
        'Explicitly inspect and export safe local QA bookmarks while enabled',
    },
    ...(history ? [history.permission, history.readPermission] : []),
    {
      slug: 'app.approvals',
      category: 'app',
      name: 'Read your tool approval outcomes',
      description:
        'Read the existing owner continuation outcome under the original tool scope',
    },
    {
      slug: 'app.waiting',
      category: 'app',
      name: 'Raise decisions for the owner',
      description:
        'Raise a decision for the owner, and read the outcome of the ones you raised. Answering stays with the owner in the app',
    },
    {
      slug: DOCUMENTS_PERMISSION,
      category: 'app',
      name: 'Read the documents you added',
      description:
        'Find and read documents with your AI. An online AI reads only the ones you let it read',
    },
    {
      slug: PLUGIN_PERMISSION,
      category: 'app',
      name: 'Use the app with your own AI',
      description:
        'Delegate the current enabled app tool surface to a local AI client; destructive calls still require owner approval',
    },
  ]);
  const qa = createCookbookQa(runtime);
  const preferenceStore = async () =>
    createPreferenceStore({ db: await runtime.database() });
  const readInferenceDefaults = async () =>
    createInferencePreferences(await preferenceStore()).read();
  const localSelectionHost = {
    isLocal: async () => (await runtime.resolvedRuntime()).profile === 'local',
    isOwner: (tenantId: string, userId: string) => isOwner(tenantId, userId),
  };
  const allowUnselectedApiProbe = new AsyncLocalStorage<boolean>();
  const resolveLocalChoice = async (
    principal: Parameters<ReturnType<typeof createCookbookLocalSelection>>[0],
  ) => {
    // Check the verified identity before reading its preferences. Reuse the
    // same snapshot for the resolver target and its opaque revision.
    let snapshot: Awaited<ReturnType<typeof readInferenceDefaults>> | undefined;
    const selection = await createCookbookLocalSelection({
      ...localSelectionHost,
      readDefaults: async () => {
        snapshot = await readInferenceDefaults();
        return snapshot.choices;
      },
    })(principal);
    const revision =
      snapshot &&
      selection?.mode === 'local' &&
      selection.target?.provider === 'ollama'
        ? createHash('sha256')
            .update(
              JSON.stringify([
                snapshot.revisions,
                selection.target.baseUrl,
                selection.target.model,
              ]),
            )
            .digest('hex')
        : undefined;
    return { selection, revision, choices: snapshot?.choices };
  };
  const localChoiceRevision = (principal: {
    tenantId: string;
    userId: string;
  }) =>
    withTenant(
      { tenantId: principal.tenantId, userId: principal.userId },
      async () => (await resolveLocalChoice(principal)).revision,
    );
  const nativeEngine = async (principal: {
    tenantId: string;
    userId: string;
  }) => {
    const binding = await readCookbookEngineBinding(
      await runtime.database(),
      principal.tenantId,
      principal.userId,
    );
    if (
      binding.engine === 'api' &&
      !binding.managedTarget &&
      binding.localRevision !== (await localChoiceRevision(principal))
    )
      return null;
    return binding;
  };
  const serviceOf = (
    choices: Parameters<typeof connectionMatchesService>[1],
  ): AssistantService => ({
    provider: choices.provider,
    accepts: (connection) => connectionMatchesService(connection, choices),
  });
  /** Set while the assistant brings the chosen service's own connection. */
  const broughtConnection = new AsyncLocalStorage<true>();
  const connectionFor = (
    choices: Parameters<typeof connectionMatchesService>[1],
  ) => {
    try {
      return configuredServiceConnection(serviceOf(choices))?.connection;
    } catch {
      return undefined; // Nothing is configured.
    }
  };
  /** The assistant on the configured connection of the service on screen. */
  const chosenAssistantAI = (context: AssistantRequestContext) =>
    broughtConnection.run(true, () =>
      configuredAssistantAI(context, async () => {
        const { tenantId, userId } = context.principal;
        const { choices } = await withTenant({ tenantId, userId }, () =>
          resolveLocalChoice({ tenantId, userId }),
        );
        return choices && serviceOf(choices);
      }),
    );
  const readLocalSelection: ReturnType<
    typeof createCookbookLocalSelection
  > = async (principal) => {
    const actor = getPreferencePrincipal();
    if (
      !principal.userId ||
      actor?.userId !== principal.userId ||
      actor.tenantId !== principal.tenantId
    )
      return undefined;
    const probing = allowUnselectedApiProbe.getStore();
    const { localRevision, managedTarget, stopped } = probing
      ? {}
      : await readCookbookEngineBinding(
          await runtime.database(),
          principal.tenantId,
          principal.userId,
        );
    // "Stop using this" holds for every caller: a job, an import or a record's
    // own AI action may not fall back to a key that is still saved.
    if (stopped) return { mode: 'off' };
    if (managedTarget) return { mode: 'local' };
    const { selection, revision, choices } =
      await resolveLocalChoice(principal);
    // A key answers only for the service the person sees named, whether it is
    // stored or comes with the process's own connection.
    if (!selection && choices) {
      const { user } = await inference.userResolver().resolveBindings();
      const configured =
        (user as { hasApiKey?: boolean } | undefined)?.hasApiKey ||
        broughtConnection.getStore()
          ? undefined
          : configuredAiProvider();
      if (
        !apiKeyMatchesService(user, choices) ||
        (configured && !connectionMatchesService(configured, choices))
      )
        return { mode: 'local' };
    }
    // A configured client can only come from the same accepted local snapshot.
    // This terminal result blocks vault, tier and environment fallbacks.
    if (localRevision && localRevision !== revision) return { mode: 'local' };
    if (
      options.nativeRecipes &&
      !probing &&
      !localRevision &&
      selection?.mode === 'local'
    )
      return { mode: 'local' };
    if (
      options.nativeRecipes &&
      selection?.mode === 'local' &&
      selection.target
    ) {
      return {
        ...selection,
        target: {
          ...selection.target,
          params: {
            ...selection.target.params,
            cookbookLocalOllamaContext:
              probing || localRevision
                ? (options.localOllamaContextLength ?? 32_768)
                : false,
          },
        },
      };
    }
    return selection;
  };
  const inference: InferenceSettingsHost = createInferenceSettingsHost({
    database: () => runtime.database(),
    masterKeyProvider: () => runtime.secretMasterKey(),
    readLocalSelection,
    overrides: () => runtime.classOptions('InferenceOverride'),
    // This host runs only on the single-owner local profile (see initialize).
    applicationScope: () => true,
  });
  inference.install();
  const settingsController = createInferenceSettingsController({
    host: inference,
    preferenceStore,
  });
  /** One API key change in one transaction; `use` also makes it the AI in use. */
  const saveApiKey = async (
    session: InferenceControllerSession,
    change: ApiKeyChange,
    use: boolean,
  ) => {
    const { userId, tenantId } = session;
    const allowed = !!userId && (await isOwner(tenantId, userId));
    const state = use && allowed ? (await ready()).state : undefined;
    const database = await runtime.database();
    const result = await saveApiKeyChoice({
      session: allowed ? session : { ...session, can: () => false },
      change,
      resolver: inference.userResolver(),
      // Its assistant names the exact model to the person before it answers.
      needsModel: !!options.nativeRecipes && !options.assistant?.ai,
      transaction: (work) =>
        withEmbeddedWriteTransaction(database, true, (tx) =>
          work({
            resolver: createInferenceSettingsHost({
              database: async () => tx,
              masterKeyProvider: () => runtime.secretMasterKey(),
              overrides: () => ({ db: tx }),
            }).userResolver(),
            preferences: createPreferenceStore({ db: tx }),
            ...(state && userId
              ? {
                  select: () =>
                    state.select(tenantId, userId, 'api', undefined, tx),
                }
              : {}),
          }),
        ),
    });
    if (result.ok && userId) await freeUnchosenModel(tenantId, userId);
    return result;
  };
  const inferenceSettings: ApiKeySettingsController = {
    ...settingsController,
    connectKey: (session, change) => saveApiKey(session, change, true),
    listModels: async (session, change) =>
      listApiKeyModels({
        session:
          session.userId && (await isOwner(session.tenantId, session.userId))
            ? session
            : { ...session, can: () => false },
        change,
        resolver: inference.userResolver(),
      }),
    saveDefaults: async (session, change) =>
      (await refuseServiceWithoutKey({
        change,
        saved: (await readInferenceDefaults()).choices,
        stored: async () =>
          (
            await inference.userResolver().resolveBindings()
          ).user,
        // A native host never answers with the process's own connection.
        configured: () =>
          options.nativeRecipes ? undefined : connectionFor(change),
        translate: session.translate,
      })) ?? settingsController.saveDefaults(session, change),
    // The service named on screen follows the key: there is one stored key.
    saveKey: async (session, change: ApiKeyChange) => {
      const together = settingsController.canCustomize(session)
        ? apiKeyWithService(change, (await readInferenceDefaults()).choices)
        : null;
      if (!together)
        return settingsController.saveKey(session, {
          ...change,
          key: change.key ?? '',
        });
      // A service chosen with its key answers where the local AI did; another
      // AI in use stays the one in use.
      const { engine } =
        change.mode === 'byo' && session.userId
          ? await readCookbookEngineBinding(
              await runtime.database(),
              session.tenantId,
              session.userId,
            )
          : { engine: null };
      return saveApiKey(session, together, engine === 'api');
    },
    load: async (session, by) => {
      const page = await settingsController.load(session, by);
      const { user } = await inference
        .userResolver()
        .resolveBindings()
        .catch(() => ({ user: undefined }));
      return {
        ...page,
        defaults: {
          ...page.defaults,
          keySet:
            page.defaults.keySet && apiKeyMatchesService(user, page.defaults),
        },
      };
    },
  };
  const cli = options.cli ?? createAgentCliService();
  let connection: ChatGPTPlanConnection;
  let current: Awaited<ReturnType<typeof initialize>>;
  let starting: Promise<typeof current> | undefined;
  /**
   * The workflow step a detached assistant turn runs (#4994). Its turn is a
   * child run of the workflow run (chat's internal turn `step`), so its
   * calls count in the workflow's totals and budget; the turn's own budget
   * holds its tool-loop steps and call timeout.
   */
  const workflowSteps = new WeakMap<
    Request,
    {
      execution: WorkflowRunExecution;
      limits: {
        maxSteps: number;
        callTimeoutMs: number;
        maxTurnTokens: number;
        maxTurnMs: number;
      };
      schema: Record<string, unknown>;
      content: string;
      step: {
        parent: AiRunContext;
        prompt: ResolvedPrompt;
        stepIndex: number;
        name: string;
      };
    }
  >();
  const workflowBudget: WorkflowRunBudget = {
    ...WORKFLOW_RUN_BUDGET,
    ...options.workflowBudget,
  };
  /** A workflow step turn's run budget, else the assistant turn's. */
  const turnBudget = (context: AssistantRequestContext): AiRunBudget => {
    const step = workflowSteps.get(context.event.request);
    return step
      ? {
          maxSteps: step.limits.maxSteps,
          callTimeoutMs: step.limits.callTimeoutMs,
        }
      : ASSISTANT_TURN_LIMITS.budget;
  };
  /** The turn's wall time: a workflow step's own, else the assistant budget's. */
  const turnMaxMs = (context: AssistantRequestContext): number =>
    workflowSteps.get(context.event.request)?.limits.maxTurnMs ??
    ASSISTANT_TURN_LIMITS.budget.maxDurationMs;
  const toolResultChars = (context: AssistantRequestContext): number =>
    workflowSteps.has(context.event.request)
      ? workflowBudget.toolResultChars
      : ASSISTANT_TURN_LIMITS.toolResultChars;
  let origin: string | undefined;
  let taskRunner: TaskRunner | undefined;
  let disposeWorkflowRuns: (() => void) | undefined;
  const turns = new Map<
    string,
    {
      id: string;
      toolCalls: number;
      startedAt: number;
      approvalRequired(id: string): void;
      context: AssistantRequestContext;
      turn: Parameters<
        Parameters<typeof createAgentCliTurnDriver>[0]['bind']
      >[0];
    }
  >();
  const digest = (token: string) =>
    createHash('sha256').update(token).digest('hex');
  const wireName = (slug: string) =>
    toSnakeCase(slug).replace(/[^a-z0-9_]/g, '_');
  const isManifestToolEnabled = (tool: ManifestTool, tenantId: string) =>
    isRuntimeModelEnabled(
      ObjectRegistry.getExposureModel(tool.qualifiedName ?? tool.className),
      { surface: 'assistant', tenantId },
    );
  const json = (value: unknown, status = 200) =>
    Response.json(value, { status, headers: { 'cache-control': 'no-store' } });
  const isOwner = async (tenantId?: string | null, id?: string | null) =>
    !!tenantId &&
    !!id &&
    isApprovalOwner(await runtime.database(), { tenantId, id });
  // Document intake: PDF text, kept on this machine. Owner session only.
  const intake = createCookbookIntake({
    database: () => runtime.database(),
    // Ingestion authorizes inside its own transactions, where only the handed
    // executor may be read.
    isOwner: async (tenantId, id, tx) =>
      !!tenantId &&
      !!id &&
      isApprovalOwner(tx ?? (await runtime.database()), { tenantId, id }),
    assetsDirectory: async () => (await runtime.localRuntime()).paths.assets,
    ...(options.intake?.now ? { now: options.intake.now } : {}),
    ...(options.intake?.adapter ? { adapter: options.intake.adapter } : {}),
    ...(options.intake?.recognizePages
      ? { recognizePages: options.intake.recognizePages }
      : {}),
  });
  const currentModelOwner = async (principal: {
    userId: string;
    tenantId: string;
  }) =>
    (await isOwner(principal.tenantId, principal.userId)) &&
    (
      await (
        await PermissionResolver.create({ db: await runtime.database() })
      ).resolvePermissions(principal.userId, principal.tenantId)
    ).permissions.has('inference.customize');
  const canManageModel = async (
    event: RequestEvent,
    principal: { userId: string; tenantId: string },
  ) =>
    !event.request.signal.aborted &&
    (await managedDesktopSession(runtime, event, principal)) &&
    (await currentModelOwner(principal));

  /**
   * May the model on this computer answer this turn? A workflow step runs in
   * the background, on a request only this host makes, for a run its owner
   * started from that desktop session: it is held to the ownership, not to a
   * browser session it cannot have.
   */
  const mayUseModel = async (context: AssistantRequestContext) =>
    workflowSteps.has(context.event.request)
      ? !context.event.request.signal.aborted &&
        (await currentModelOwner(context.principal))
      : canManageModel(context.event as RequestEvent, context.principal);

  async function initialize() {
    await runtime.init();
    if ((await runtime.resolvedRuntime()).profile !== 'local')
      throw new Error(
        'Cookbook host currently requires the local SQLite runtime',
      );
    const db = await runtime.database();
    const loaded = await readHostApp(options);
    // Fork only the writable envelope; compiled catalog records are immutable
    // and shared with activation. Model editing replaces its models array.
    const app = { ...loaded, catalog: { ...loaded.catalog } };
    if (options.onboarding)
      app.catalog = {
        ...app.catalog,
        cookbooks: [
          {
            id: 'fresh',
            name: 'Fresh',
            document: {
              $schema:
                'https://smrt.happyvertical.com/schemas/cookbook/v1.json',
              version: 1,
              recipes: [],
              features: [],
              policies: [],
            },
          },
          ...(app.catalog.cookbooks ?? BUNDLED_COOKBOOK_TEMPLATES),
        ],
      };
    const compiledCollections = () =>
      compiledCookbookCollectionModels(
        app.hostedModels,
        options.compiledCollections,
        (ref) => ObjectRegistry.getExposureModel(ref)?.collection,
      );
    const admitComposition = createCompositionAdmission(
      app.catalog,
      app.hostedModels,
      compiledCollections,
    );
    const state = await createCookbookHostState(db, app.catalog, app.cookbook);
    if (options.nativeRecipes?.workbook) await initializeWorkbookApplyStore(db);
    const authority = new OwnerApprovalAuthority(
      await createSqliteOwnerApprovalStore(db),
      (actor) => isApprovalOwner(db, actor),
      Date.now,
      // The owner answers when they get to it. A change that no longer fits the
      // app by then is refused when it runs, not by a clock.
      { ttlMs: APPROVAL_LIFETIME_MS },
    );
    const preferences = createPrebuiltComponentsPreference({
      store: createPreferenceStore({ db }),
      isOwner: (p) => isOwner(p.tenantId, p.userId),
    });
    const assistantSettings = createAssistantSettingsPreference({
      store: createPreferenceStore({ db }),
      isOwner: (p) => isOwner(p.tenantId, p.userId),
    });
    /** A saved run, or null when it is not this owner's cookbook change run. */
    async function savedWorkflowRun(
      ownerId: string,
      tenantId: string,
      runId: string,
    ) {
      try {
        const saved = await workflowRuns.forOwner(ownerId, tenantId).get(runId);
        return saved.definitionKey === COOKBOOK_CHANGE_WORKFLOW ? saved : null;
      } catch {
        return null;
      }
    }
    async function restoredWorkflowContext(
      record: import('@happyvertical/smrt-app-runtime').OwnerApproval,
    ) {
      const action = record.context.workflowAction as
        | Record<string, unknown>
        | undefined;
      if (!action) {
        if (typeof record.context.threadId !== 'string') return {};
        // Proposed in a conversation: only the same person's may be replayed.
        const user = await (await UserCollection.create({ db })).get({
          id: record.requestedBy,
        });
        const asked = record.context.principal as
          | Record<string, unknown>
          | undefined;
        if (!user?.profileId || asked?.profileId !== user.profileId)
          throw new Error('Saved conversation principal changed');
        return {
          threadId: record.context.threadId,
          profileId: user.profileId,
        };
      }
      if (
        action.application !== (options.application ?? options.packageName) ||
        typeof action.runId !== 'string' ||
        typeof action.actionId !== 'string' ||
        !/^(0|[1-9]\d*)$/.test(action.actionId)
      )
        throw new Error('Invalid saved workflow action');
      const user = await (await UserCollection.create({ db })).get({
        id: record.requestedBy,
      });
      const principal = record.context.principal as
        | Record<string, unknown>
        | undefined;
      const saved = await savedWorkflowRun(
        record.requestedBy,
        record.tenantId,
        action.runId,
      );
      if (
        !saved ||
        !user?.profileId ||
        principal?.profileId !== user.profileId ||
        readWorkflowInput(saved.input).threadId !== record.context.threadId
      )
        throw new Error('Saved workflow principal changed');
      await authorizeWorkflowThread(
        record.requestedBy,
        record.tenantId,
        record.context.threadId as string,
      );
      await workflowRuns
        .forOwner(record.requestedBy, record.tenantId)
        .validateAction(
          action.runId,
          action.actionId,
          record.tool,
          record.args,
        );
      return {
        workflowAction: {
          application: action.application as string,
          runId: action.runId,
          actionId: action.actionId,
        },
        threadId: record.context.threadId as string,
        profileId: user.profileId,
      };
    }
    async function authorizeWorkflowThread(
      ownerId: string,
      tenantId: string | null,
      threadId: string,
    ) {
      if (!tenantId) throw new Error('Tenant required');
      await runtime.runAsPrincipal(
        { id: ownerId, tenantId, kind: 'human' },
        async (bound) => {
          const user = await (await UserCollection.create({ db })).get({
            id: ownerId,
          });
          if (!user?.profileId || !bound) throw new Error('Owner unavailable');
          const url = new URL(
            `/api/assistant/threads/${encodeURIComponent(threadId)}/messages`,
            origin ?? 'http://127.0.0.1',
          );
          const response = await assistantRoutes.GET({
            url,
            request: new Request(url),
            params: {
              path: `threads/${encodeURIComponent(threadId)}/messages`,
            },
            locals: {
              user: { id: ownerId, profileId: user.profileId },
              tenantId,
              permissions: [...(bound.scopes ?? [])],
            },
          } as unknown as RequestEvent);
          if (!response.ok) throw new Error('Workflow thread unavailable');
        },
      );
    }
    const continuations = new OwnerApprovalContinuations(authority, {
      cookbook: async (record) => {
        const action = record.context.workflowAction as
          | { runId?: unknown }
          | undefined;
        if (typeof action?.runId === 'string') {
          const saved = await savedWorkflowRun(
            record.requestedBy,
            record.tenantId,
            action.runId,
          );
          // Native authority records the owner's decision normally. A
          // workflow-owned hold remains approved/unconsumed while Stop pauses
          // effects; explicit Resume performs the same stable action.
          if (saved?.status === 'stopped' && isCookbookApplyStep(saved))
            return {
              status: 'deferred',
              summary:
                'This work is paused. Resume it to apply the approved change.',
            };
        }
        return executeSaved(record, async () =>
          service.invoke(
            record.tool as Parameters<typeof service.invoke>[0],
            { ...record.args, approvalId: record.id },
            {
              surface: 'mcp',
              tenantId: record.tenantId,
              userId: record.requestedBy,
              ...(await restoredWorkflowContext(record)),
            },
          ),
        );
      },
      model: async (record) =>
        executeSaved(record, async (run) => {
          if (recipeSurfaces?.setupSlugs().includes(record.tool)) {
            const setup = (
              await setupTools({
                principal: {
                  userId: record.requestedBy,
                  tenantId: record.tenantId,
                  permissions: [...run.permissions],
                },
              })
            ).find(({ slug }) => slug === record.tool);
            if (!setup) throw new Error('Approved tool is no longer offered');
            return setup.execute({ run, args: record.args } as Parameters<
              PrincipalTool['execute']
            >[0]);
          }
          const offered =
            record.context.pluginMode === true || record.context.threadId
              ? (
                  await manifest(record.tenantId, record.requestedBy, [
                    ...run.permissions,
                  ])
                ).find((t) => t.slug === record.tool)
              : (
                  await mcpModels({
                    id: record.requestedBy,
                    tenantId: record.tenantId,
                    scopes: [...run.permissions],
                  })
                ).find((t) => t.tool.slug === record.tool)?.tool;
          if (!offered) throw new Error('Approved tool is no longer offered');
          if (
            typeof record.context.replaces === 'string' &&
            record.context.replaces !==
              (await replacedValues(
                {
                  tenantId: record.tenantId,
                  userId: record.requestedBy,
                  permissions: [...run.permissions],
                },
                record.tool,
                record.args,
              ))
          )
            throw new Error('The record changed after this was asked for');
          return invokeManifestTool(run, offered, record.args, {
            db: run.context.database ?? runtime.databaseConfig(),
          });
        }),
    });
    const executeSaved = async (
      record: import('@happyvertical/smrt-app-runtime').OwnerApproval,
      execute: (
        run: import('@happyvertical/smrt-agents').PrincipalRun,
      ) => Promise<unknown>,
    ) => {
      const principal = record.continuation!.principal;
      await prepare(principal.tenantId, false);
      return executeAsPrincipal(
        {
          principal: {
            runAsUserId: principal.id,
            tenantId: principal.tenantId,
            allowedTools: principal.allowedTools,
          },
          db: runtime.databaseConfig(),
          permissions: [
            ...(
              await (
                await PermissionResolver.create({
                  db: await runtime.database(),
                })
              ).resolvePermissions(principal.id, principal.tenantId)
            ).permissions,
          ].filter((permission) => principal.permissions.includes(permission)),
        },
        async (run) => {
          run.assertToolAllowed(record.tool);
          const at = record.tool.lastIndexOf('.');
          await run.assertOperation(
            record.tool.slice(0, at),
            record.tool.slice(at + 1),
          );
          return execute(run);
        },
      );
    };
    const livePermissions = async (c: {
      tenantId?: string | null;
      userId?: string | null;
    }): Promise<ReadonlySet<string>> =>
      c.tenantId && c.userId
        ? (
            await (
              await PermissionResolver.create({ db })
            ).resolvePermissions(c.userId, c.tenantId)
          ).permissions
        : new Set();
    let onboarding:
      | Awaited<ReturnType<typeof createCookbookOnboarding>>
      | undefined;
    /** Whether a list has a record. A list that cannot be read counts as one. */
    const anyRecords = (
      principal: { tenantId: string; userId?: string },
      models: Iterable<string>,
    ) =>
      withTenant(principal, async () => {
        for (const id of new Set(models)) {
          const table = ObjectRegistry.getTableName(id);
          if (!table) return true;
          if (!(await db.tableExists(table))) continue;
          const collection = await ObjectRegistry.getCollection(id, {
            ...runtime.classOptions(id),
            db,
          });
          if (await collection.count()) return true;
        }
        return false;
      });
    const service = createCookbookToolService({
      ...(admitComposition ? { admitComposition } : {}),
      ...(options.activation ? { activation: options.activation() } : {}),
      ...{
        modelEditorFor: (c: { tenantId?: string | null }) =>
          c.tenantId ? editors.get(c.tenantId) : undefined,
      },
      catalog: app.catalog,
      compositionIdentity: app.compositionIdentity,
      resolveTemplate: async (id, context) => {
        if (!onboarding || !context.tenantId || !context.userId) return null;
        return onboarding.resolveProposal(
          { tenantId: context.tenantId, userId: context.userId },
          id,
        );
      },
      engineFor: state.engineFor,
      isOwner: (c) => isOwner(c.tenantId, c.userId),
      can: async (c, slug) => (await livePermissions(c)).has(slug),
      canAll: async (c, slugs) => {
        const held = await livePermissions(c);
        return new Set(slugs.filter((slug) => held.has(slug)));
      },
      approvals: continuations.adapter('cookbook'),
      // A change proposed in a conversation, by an on-device model, always
      // waits for the owner. A workflow run keeps its own review setting.
      requiresApproval: (_tool, c) => !!c.threadId && !c.workflowAction,
      previewBeforeApply: async (context) => {
        if (context.workflowAction && context.userId && context.tenantId) {
          // The run's pinned setting, captured when it started.
          const saved = await savedWorkflowRun(
            context.userId,
            context.tenantId,
            context.workflowAction.runId,
          );
          return saved
            ? readWorkflowInput(saved.input).execution.previewBeforeApply
            : true;
        }
        return (
          (await assistantSettings.read()).settings.previewBeforeApply !== false
        );
      },
      isAppEmpty: async (context) => {
        if (!context.initialSetup || !context.tenantId) return false;
        const engine = state.engineFor(context);
        if (!engine) return false;
        const shell = buildCookbookShell({
          cookbook: engine.cookbook(),
          catalog: app.catalog,
        });
        return !(await anyRecords(
          { tenantId: context.tenantId, userId: context.userId ?? undefined },
          [...shell.entries.values()].map((entry) => entry.model.id),
        ));
      },
      commit: state.commit,
      audit: state.audit,
    });
    const cookbookGate = createCookbookRuntimeExposure({
      catalog: app.catalog,
      engineFor: state.engineFor,
      predicate: (model, c) => {
        if (isNativeReadOnly(model, protectedModels) && c.surface !== 'screen')
          return false;
        if (preferences.isEnabled(c.tenantId)) return true;
        const document = state.engineFor(c)?.cookbook();
        return (
          !!document?.models &&
          Object.keys(document.models.lists).some(
            (name) =>
              model.qualifiedName === `${document.models!.packageName}:${name}`,
          )
        );
      },
    });
    const gate = {
      ...(options.activation
        ? options.activation().gate(cookbookGate)
        : cookbookGate),
      dispose: () => cookbookGate.dispose(),
    };
    setCookbookToolService(service);
    setRuntimeExposureGate(gate);
    const workbookRevision = async (actor: {
      tenantId: string;
      userId: string;
      permissions?: readonly string[];
    }) => {
      if (
        options.assistant?.ai ||
        !actor.permissions?.includes('inference.customize')
      )
        return false;
      if (!(await isOwner(actor.tenantId, actor.userId))) return false;
      const { permissions } = await (
        await PermissionResolver.create({ db })
      ).resolvePermissions(actor.userId, actor.tenantId);
      return permissions.has('inference.customize');
    };
    type OnboardingInvoke = Parameters<
      typeof createCookbookOnboarding
    >[0]['invoke'];
    /** An owner's own cookbook change, within the session's permissions. */
    const invokeAsOwner: OnboardingInvoke = async (
      actor,
      name,
      args,
      initialSetup = false,
    ) => {
      const permissions = [
        ...(
          await (
            await PermissionResolver.create({ db })
          ).resolvePermissions(actor.userId, actor.tenantId)
        ).permissions,
      ];
      if (!actor.permissions?.includes(name))
        throw new CookbookToolError(
          'forbidden',
          'This operation is not in the session permission snapshot.',
        );
      const ceiling = permissions.filter((permission) =>
        actor.permissions!.includes(permission),
      );
      return continuations.capture(
        {
          id: actor.userId,
          tenantId: actor.tenantId,
          permissions: ceiling,
          allowedTools: [name],
        },
        () =>
          service.invoke(name, args, {
            ...actor,
            surface: 'mcp',
            initialSetup,
            requireTemplatePreview: true,
          }),
      );
    };
    /** Add features one by one. Nothing the app has is changed or removed. */
    const enableRecipes = async (
      event: RequestEvent,
      owner: { tenantId: string; actorId: string },
      recipeIds: readonly string[],
    ) => {
      const actor = {
        tenantId: owner.tenantId,
        userId: owner.actorId,
        permissions: [
          ...((event.locals as SmrtRuntimeLocals).permissions ?? []),
        ],
      };
      try {
        for (const id of recipeIds) {
          const saved = await state.nativeState(owner.tenantId);
          if (!saved || saved.cookbook.recipes.includes(id)) continue;
          await invokeAsOwner(actor, 'recipes.enable', {
            id,
            expectedRevision: saved.revision,
          });
        }
      } catch (error) {
        if (!(error instanceof CookbookToolError)) throw error;
        throw new OperationError(
          error.code === 'forbidden' ? 'forbidden' : 'conflict',
          'These features could not be added now. Your file and columns are still here. Try again, or add them in Settings.',
        );
      }
    };
    const workbookContext = async (
      event: RequestEvent | undefined,
      actor: Parameters<typeof workbookRevision>[0],
    ): Promise<AssistantRequestContext | null> => {
      if (!event?.request) return null;
      const principal = resolveAssistantPrincipalFromLocals(event.locals);
      if (
        !principal ||
        principal.userId !== actor.userId ||
        principal.tenantId !== actor.tenantId ||
        !(await workbookRevision(actor))
      )
        return null;
      return { event, principal };
    };
    onboarding = options.onboarding
      ? await createCookbookOnboarding({
          db,
          catalog: app.catalog,
          compositionIdentity: app.compositionIdentity,
          ...(workbookImport
            ? {
                aiConfigured: async (event: RequestEvent): Promise<boolean> => {
                  const response: Response = await connectAi.GET({
                    ...event,
                    request: new Request(event.url, {
                      headers: event.request.headers,
                      signal: event.request.signal,
                    }),
                  });
                  return (
                    response.ok && (await response.json()).configured === true
                  );
                },
                workbookRevisionAvailable: async (actor, event) => {
                  try {
                    const context = await workbookContext(event, actor);
                    return (
                      !!context &&
                      !!(await nativeTextRoute(context, 'best', true))
                    );
                  } catch {
                    return false;
                  }
                },
                workbookRevisionUnavailableReason: async (actor) => {
                  if (!(await workbookRevision(actor))) return null;
                  const binding = await readCookbookEngineBinding(
                    db,
                    actor.tenantId,
                    actor.userId,
                  );
                  if (
                    binding.engine === 'claude-code' ||
                    binding.engine === 'codex'
                  )
                    return 'cli_unsupported' as const;
                  return binding.engine
                    ? ('engine_unavailable' as const)
                    : null;
                },
                workbookRevisionGrant: async (event, actor) => {
                  try {
                    const context = await workbookContext(event, actor);
                    if (!context) return null;
                    const route = await nativeTextRoute(context, 'best', true);
                    if (!route) return null;
                    const ai = route.managed
                      ? managedAI(context, route)
                      : route.api
                        ? await route.api.connect()
                        : await createChatGPTAssistantAI({
                            connection: await chatgpt(),
                            model: route.selection.model,
                            toolNamespace: {
                              name: 'smrt_app',
                              description: 'Work with this app',
                            },
                          });
                    const current = await nativeTextRoute(
                      context,
                      'best',
                      true,
                    );
                    if (
                      current?.revision !== route.revision ||
                      !(await workbookRevision(actor))
                    )
                      return null;
                    return {
                      revision: route.revision,
                      ai,
                      format: route.format,
                      destination: route.destination,
                      ...(route.managed
                        ? {
                            maxInputBytes: isBuiltIn(route.managed)
                              ? BUILT_IN_LIMITS.inputBytes
                              : MANAGED_INPUT_BYTES,
                            maxOutputTokens: isBuiltIn(route.managed)
                              ? BUILT_IN_LIMITS.outputTokens
                              : MANAGED_OUTPUT_TOKENS,
                          }
                        : {}),
                    };
                  } catch {
                    return null;
                  }
                },
                workbookSource: (
                  actor: { tenantId: string; userId: string },
                  uploadId: string,
                ) =>
                  workbookImport.compositionSource(
                    { tenantId: actor.tenantId, actorId: actor.userId },
                    uploadId,
                  ),
              }
            : {}),
          authorize: async (event) => {
            const p = resolveAssistantPrincipalFromLocals(event.locals);
            return p && (await isOwner(p.tenantId, p.userId))
              ? {
                  ...p,
                  permissions: [
                    ...((event.locals as SmrtRuntimeLocals).permissions ?? []),
                  ],
                }
              : null;
          },
          appInUse: async (actor) => {
            const saved = await state.nativeState(actor.tenantId);
            if (!saved) return null;
            const withRecords: string[] = [];
            for (const recipe of app.catalog.recipes)
              if (
                saved.cookbook.recipes.includes(recipe.id) &&
                (await anyRecords(
                  { tenantId: actor.tenantId, userId: actor.userId },
                  recipe.nav.map(({ model }) => model),
                ))
              )
                withRecords.push(recipe.id);
            return { cookbook: saved.cookbook, withRecords };
          },
          invoke: invokeAsOwner,
          approval: async (actor, id) => {
            const record = await authority.get(actor.tenantId, id);
            if (!record || record.requestedBy !== actor.userId) return null;
            return {
              id: record.id,
              tool: record.tool,
              callId: record.callId,
              summary: record.summary,
              status: record.status,
              decidedBy: record.decidedBy,
              decidedAt: record.decidedAt,
            };
          },
        })
      : undefined;
    const describeWorkflowApp = async (
      ownerId: string,
      tenantId: string | null,
      optional = false,
    ) => {
      if (!tenantId) throw new Error('Tenant required');
      return runtime.runAsPrincipal(
        { id: ownerId, tenantId, kind: 'human' },
        async () => {
          await prepare(tenantId, false);
          const context = {
            surface: 'mcp' as const,
            tenantId,
            userId: ownerId,
          };
          if (
            optional &&
            !(await service.list(context)).some(
              (tool) => tool.name === 'app.describe',
            )
          )
            return undefined;
          return service.invoke(
            'app.describe',
            {},
            { surface: 'mcp', tenantId, userId: ownerId },
          );
        },
      );
    };
    // Registered before the task runner starts (it throws afterwards).
    const workflowRuns = createCookbookWorkflowRuns({
      db,
      ...(options.workflowBudget ? { budget: options.workflowBudget } : {}),
      authorizeThread: authorizeWorkflowThread,
      describeApp: (ownerId, tenantId) =>
        describeWorkflowApp(ownerId, tenantId, true),
      authorize: async (ownerId, tenantId) => {
        if (!(await isOwner(tenantId, ownerId)))
          throw new Error('Owner required');
      },
      listOperations: async (ownerId, tenantId) => {
        if (!tenantId) throw new Error('Tenant required');
        return runtime.runAsPrincipal(
          { id: ownerId, tenantId, kind: 'human' },
          async () => {
            await prepare(tenantId, false);
            return (
              await service.list({ surface: 'mcp', userId: ownerId, tenantId })
            ).filter((tool) => service.supportsWorkflowAction(tool.name));
          },
        );
      },
      executeOperation: async ({
        ownerId,
        tenantId,
        threadId,
        runId,
        actionId,
        permissions,
        operation,
        signal,
      }) => {
        if (
          !tenantId ||
          !options.packageName ||
          !service.supportsWorkflowAction(operation.tool)
        )
          throw new Error('Durable workflow operation unavailable');
        return runtime.runAsPrincipal(
          { id: ownerId, tenantId, kind: 'human', scopes: [...permissions] },
          async (bound) => {
            await prepare(tenantId, false);
            await authorizeWorkflowThread(ownerId, tenantId, threadId);
            const user = await (await UserCollection.create({ db })).get({
              id: ownerId,
            });
            if (!user?.profileId || !bound)
              throw new Error('Owner unavailable');
            signal.throwIfAborted();
            const ceiling = [...(bound.scopes ?? [])].filter((permission) =>
              permissions.includes(permission),
            );
            return executeAsPrincipal(
              {
                principal: {
                  runAsUserId: ownerId,
                  tenantId,
                  allowedTools: [operation.tool],
                },
                db: runtime.databaseConfig(),
                permissions: ceiling,
              },
              async (run) => {
                run.assertToolAllowed(operation.tool);
                const at = operation.tool.lastIndexOf('.');
                await run.assertOperation(
                  operation.tool.slice(0, at),
                  operation.tool.slice(at + 1),
                );
                await workflowRuns
                  .forOwner(ownerId, tenantId)
                  .validateAction(
                    runId,
                    actionId,
                    operation.tool,
                    operation.tool === 'cookbook.apply'
                      ? { ...operation.args, apply: true }
                      : operation.args,
                  );
                signal.throwIfAborted();
                return continuations.capture(
                  {
                    id: ownerId,
                    tenantId,
                    permissions: ceiling,
                    allowedTools: [operation.tool],
                  },
                  () =>
                    service.invoke(operation.tool, operation.args, {
                      surface: 'assistant',
                      tenantId,
                      userId: ownerId,
                      profileId: user.profileId,
                      threadId,
                      workflowAction: {
                        application:
                          options.application ?? options.packageName!,
                        runId,
                        actionId,
                      },
                    }),
                );
              },
            );
          },
        );
      },
      executeStep: async ({
        ownerId,
        tenantId,
        threadId,
        content,
        execution,
        permissions,
        prompt,
        schema,
        runContext,
        step,
        signal,
      }) => {
        if (!tenantId) throw new Error('Tenant required');
        const local = await runtime.localRuntime();
        const base = origin ?? (await readOriginFile(local.paths.root))?.origin;
        if (!base) throw new Error('The local app origin is unavailable');
        return runtime.runAsPrincipal(
          { id: ownerId, tenantId, kind: 'human' },
          async (bound) => {
            const user = await (await UserCollection.create({ db })).get({
              id: ownerId,
            });
            if (!user?.profileId || !bound)
              throw new Error('Owner unavailable');
            const url = new URL(
              `/api/assistant/threads/${threadId}/messages`,
              base,
            );
            const detached = new Request(url, {
              method: 'POST',
              headers: {
                origin: url.origin,
                'content-type': 'application/json',
              },
              body: JSON.stringify({
                content,
                clientRequestId: `${runContext.runId}-${step.index}-${randomUUID()}`,
              }),
              signal,
            });
            workflowSteps.set(detached, {
              execution,
              limits: {
                maxSteps: workflowBudget.maxTurnSteps,
                callTimeoutMs: workflowBudget.requestTimeoutMs,
                maxTurnTokens: workflowBudget.maxTurnTokens,
                maxTurnMs: workflowBudget.turnTimeoutMs,
              },
              schema,
              content,
              step: {
                parent: runContext,
                prompt,
                stepIndex: step.index - 1,
                name: step.name,
              },
            });
            const e = {
              url,
              request: detached,
              params: { path: `threads/${threadId}/messages` },
              locals: {
                user: { id: ownerId, profileId: user.profileId },
                tenantId,
                permissions: [...(bound.scopes ?? [])].filter((slug) =>
                  permissions.includes(slug),
                ),
              },
            } as unknown as RequestEvent;
            try {
              const response = await assistantRoutes.POST(e);
              if (!response.ok)
                throw new Error('The workflow step could not start');
              const outcome = await readAssistantTurnStream<{
                content?: string;
                metadata?: { workflowOutput?: unknown };
              }>(response, () => {});
              const reply = outcome.done?.message;
              if (!reply) throw new Error('The workflow step did not reply');
              return reply.metadata?.workflowOutput ?? reply.content ?? '';
            } finally {
              workflowSteps.delete(detached);
            }
          },
        );
      },
    });
    disposeWorkflowRuns = workflowRuns.dispose;
    // Claim fencing: a workflow step's every save and reservation proves the
    // worker still holds its job (smrt-workflows).
    // Registered before any runner starts (smrt-jobs closes registration then).
    intake.registerHandler();
    try {
      taskRunner = new TaskRunner({
        concurrency: 1,
        queues: ['default'],
        retention: false,
        claimFencing: true,
      });
      await taskRunner.initialize(db);
      await taskRunner.start();
      // The `ingestion` queue has a runner of its own: a long extraction must
      // not hold up the default queue, nor the default queue an extraction.
      await intake.start(db, options.intake?.maintenanceMs);
    } catch (error) {
      // The registry is process-wide: a failed init must not leave a handler
      // that points at this host's database.
      try {
        await intake.stop();
        await taskRunner?.stop();
        // Stopped here; shutdown has nothing left to stop.
        taskRunner = undefined;
      } catch {
        // Keep the original failure; release below retries what it can.
      }
      intake.release();
      throw error;
    }
    return {
      ...app,
      admitComposition,
      compiledCollections,
      onboarding,
      enableRecipes,
      state,
      authority,
      continuations,
      preferences,
      assistantSettings,
      workflowRuns,
      service,
      gate,
    };
  }
  let shutdownPromise: Promise<void> | undefined;
  let stopped = false;
  let retired = false;
  const shutdown = () =>
    (shutdownPromise ??= (async () => {
      // Adapter-node emits its lifecycle event after HTTP connections close.
      // Initialization may still be finishing; stop that same runner after it
      // starts rather than leaving newly-created polling/liveness handles alive.
      try {
        await starting;
      } catch {
        // Initialization's caller owns that failure. Teardown must still stop
        // partially-started resources without reporting the same error twice.
      }
      try {
        await intake.stop();
        await taskRunner?.stop();
      } finally {
        stopped = true;
        try {
          intake.release();
        } catch {
          // A runner is still draining; the process is shutting down anyway.
        }
        disposeWorkflowRuns?.();
        // The desktop's model control outlives a host that is only replaced.
        if (!retired) await managedControl()?.stop();
      }
    })());
  const onShutdown = () => {
    void shutdown().catch(() => {
      process.exitCode = 1;
      // biome-ignore lint/suspicious/noConsole: fixed lifecycle failure, no request or credential data
      console.error('Cookbook host shutdown failed');
    });
  };
  process.once('sveltekit:shutdown', onShutdown);
  const ready = () => {
    if (stopped || (!starting && shutdownPromise))
      return Promise.reject(new Error('Cookbook host is shutting down'));
    starting ??= Promise.resolve(after)
      .then(initialize)
      .then((value) => (current = value));
    return starting;
  };
  const recipeSurfaces = options.nativeRecipes
    ? createNativeCookbookRecipes({
        runtime,
        ready,
        installed: options.nativeRecipes,
      })
    : undefined;
  const workbookImport: ReturnType<typeof createWorkbookApply> | undefined =
    recipeSurfaces?.workbookOwner
      ? createWorkbookApply(
          recipeSurfaces.workbookOwner,
          async (owner, tx) => {
            const { onboarding } = await ready();
            return (
              (await onboarding?.isFinished(
                { tenantId: owner.tenantId, userId: owner.actorId },
                tx,
              )) === true
            );
          },
          async (inspection) =>
            adviseWorkbook(inspection, (await ready()).catalog).mappingHints,
          async (event, owner, recipeIds) =>
            (await ready()).enableRecipes(event, owner, recipeIds),
        )
      : undefined;
  const publishedDefinitions = new Map<
    string,
    AppModelSnapshot['webDefinitions']
  >();
  const editors = new Map<
    string,
    Awaited<ReturnType<typeof createAppModelEditor>>
  >();
  const editorStarts = new Map<string, Promise<void>>();
  const prepare = async (tenantId: string, recover = true) => {
    const host = await ready();
    await host.state.refresh(tenantId);
    await host.preferences.read();
    if (options.packageName && !editors.has(tenantId)) {
      let opening = editorStarts.get(tenantId);
      if (!opening) {
        opening = (async () => {
          const engine = host.state.engineFor({ tenantId });
          if (!engine) throw new Error('Cookbook unavailable');
          const editor = await createAppModelEditor({
            db: await runtime.database(),
            application: options.application ?? options.packageName!,
            tenantId,
            packageName: options.packageName!,
            cookbook: engine.cookbook(),
            catalog: host.catalog,
            ...(host.admitComposition
              ? { admitComposition: host.admitComposition }
              : {}),
            authorize: (c) => isOwner(c.tenantId, c.actor),
            publish: async (snapshot) => {
              // Reuse the users upgrade rail; only newly catalogued slugs get
              // grants: all of them for the owner, `.read` for the other default
              // roles. A list the owner made then follows the whole default matrix
              // (admin all, member read and create). That is limited to the slugs of
              // those lists this publish introduced: other models may be new to the
              // catalog too, and a slug that already had a row keeps the grants
              // an operator left it with.
              // One transaction prevents a crash between permission creation and its role grant.
              await withEmbeddedWriteTransaction(
                await runtime.database(),
                true,
                async (tx) => {
                  const grants = await RolePermissionCollection.create({
                    db: tx,
                  });
                  const introduced = new Set(
                    await grants.seedNewCatalogPermissions(),
                  );
                  const { packageName, lists = {} } =
                    snapshot.cookbook.models ?? {};
                  const ownerMade = new Set(
                    Object.keys(lists).map((name) => `${packageName}:${name}`),
                  );
                  const catalog = PermissionCatalogService.create({
                    db: tx,
                  }).getCatalog();
                  const listPermissions = catalog.permissions.filter(
                    ({ slug, qualifiedName }) =>
                      introduced.has(slug) &&
                      ownerMade.has(qualifiedName ?? ''),
                  );
                  if (listPermissions.length > 0)
                    await grants.seedRolePermissions(
                      DEFAULT_ROLE_PERMISSION_PATTERNS,
                      {
                        catalog: { ...catalog, permissions: listPermissions },
                        syncCatalog: false,
                        systemRolesOnly: true,
                      },
                    );
                },
              );
              host.catalog.models = cookbookModelCatalog(
                host.catalog,
                snapshot.cookbook.models,
              ).models;
              await host.state.publishModels(
                tenantId,
                snapshot.cookbook,
                snapshot.revision,
              );
              publishedDefinitions.set(
                tenantId,
                snapshot.webDefinitions.filter(
                  (definition) =>
                    definition.customFields.length > 0 ||
                    (definition.objectRef.startsWith(
                      `${snapshot.cookbook.models?.packageName}:`,
                    ) &&
                      Object.hasOwn(
                        snapshot.cookbook.models?.lists ?? {},
                        definition.objectRef.split(':').at(-1) ?? '',
                      )),
                ),
              );
            },
          });
          editors.set(tenantId, editor);
        })();
        editorStarts.set(tenantId, opening);
      }
      try {
        await opening;
      } finally {
        editorStarts.delete(tenantId);
      }
    }
    if (recover) {
      const actor = getPreferencePrincipal();
      if (
        actor?.tenantId === tenantId &&
        actor.userId &&
        (await isOwner(tenantId, actor.userId))
      ) {
        const owner = { id: actor.userId, tenantId };
        for (const record of await host.authority.list(owner, false)) {
          if (record.status !== 'approved' || !record.continuation) continue;
          try {
            const outcome = await host.continuations.resume(owner, record.id);
            const action = outcome.context.workflowAction as
              | { runId?: unknown }
              | undefined;
            if (typeof action?.runId === 'string')
              await host.workflowRuns
                .forOwner(outcome.requestedBy, outcome.tenantId)
                .settleHold(action.runId, outcome);
          } catch (error) {
            // A concurrent claimant or a recorded refusal is already visible to the requester.
            if (
              (await host.authority.get(tenantId, record.id))?.status ===
              'approved'
            )
              throw error;
          }
        }
      }
    }
    return host;
  };
  const chatgpt = async () => {
    if (options.chatgpt) return options.chatgpt;
    connection ??= createChatGPTPlanConnection({
      appName: options.title ?? 'smrt app',
      credentialsPath: join(
        (await runtime.localRuntime()).paths.root,
        'chatgpt-credentials.json',
      ),
    });
    return connection;
  };
  const apiStatus = async (context: AssistantRequestContext) => {
    if (options.assistant?.ai) return { configured: true };
    try {
      if (options.nativeRecipes) {
        const api = await prepareAssistantApiTarget(context);
        if (!exactNativeApiTarget(api)) return { configured: false };
        await api.connect();
      } else await chosenAssistantAI(context);
      return { configured: true };
    } catch {
      return { configured: false };
    }
  };
  const manifest = async (
    tenantId: string,
    userId?: string,
    scopes?: readonly string[],
  ): Promise<ManifestTool[]> => {
    const host = await ready();
    const document = host.state.engineFor({ tenantId })?.cookbook();
    if (!document) return [];
    const shell = buildCookbookShell({
      cookbook: document,
      catalog: host.catalog,
    });
    const engine = userId ? await host.state.engine(tenantId, userId) : null;
    const mcpSlugs =
      engine === 'claude-code' || engine === 'codex'
        ? new Set(
            (
              await mcpModels(
                {
                  id: userId,
                  tenantId,
                  scopes: scopes ? [...scopes] : undefined,
                },
                true,
              )
            ).map((t) => t.tool.slug),
          )
        : undefined;
    const names = new Set<string>();
    return buildManifestToolCatalog({ all: true }).flatMap((tool) => {
      if (
        !isManifestToolEnabled(tool, tenantId) ||
        (scopes && !scopes.includes(tool.slug)) ||
        (mcpSlugs && !mcpSlugs.has(tool.slug))
      )
        return [];
      const key = tool.qualifiedName ?? tool.className;
      // Custom methods follow the owning API declaration, using its canonical
      // exposure resolver. The CLI profile already passed the MCP resolver.
      if (
        !mcpSlugs &&
        !['read', 'create', 'update', 'delete'].includes(tool.action)
      ) {
        const method = ObjectRegistry.resolveRuntimeMethod(
          key,
          tool.action,
        ).method;
        if (
          !method ||
          !resolveApiMethodExposure({
            actionName: tool.action,
            method,
            apiConfig: ObjectRegistry.getConfig(key).api,
          }).exposed
        )
          return [];
      }
      const entry = modelPlacement(shell, key)?.entry;
      if (!entry) return [];
      const functionName = wireName(`${entry.label}_${tool.action}`).slice(
        0,
        64,
      );
      if (names.has(functionName))
        throw new Error('Conflicting app list tool names');
      names.add(functionName);
      return [
        {
          ...tool,
          functionName,
          ...(tool.action === 'delete'
            ? {
                annotations: {
                  ...tool.annotations,
                  recordDeletion: true as const,
                },
              }
            : {}),
          description: `${tool.action} records in the app list ${JSON.stringify(entry.label)}.`,
        },
      ];
    });
  };
  // Shared business vocabulary for both native and generated-MCP previews.
  const modelPlacement = (
    shell: ReturnType<typeof buildCookbookShell> | undefined,
    modelId: string,
  ) => {
    const identity = ObjectRegistry.getClass(modelId)?.qualifiedName;
    if (!identity) return undefined;
    const entry = [...(shell?.entries.values() ?? [])].find(
      (candidate) =>
        ObjectRegistry.getClass(candidate.model.id)?.qualifiedName === identity,
    );
    if (!entry) return undefined;
    return {
      entry,
      noun:
        shell?.layout?.items?.[entry.id]?.singularLabel ??
        (shell?.layout?.items?.[entry.id]?.label
          ? entry.label
          : (entry.noun ?? entry.label)),
    };
  };
  // The declared name of a generated tool's custom method (tool ids are
  // lowercased) and the action its permission is named after, as the generated
  // routes resolve it: the `operationPermissions` alias, else `read` for a
  // read-only method, else the method itself.
  const customMcpAction = async (
    model: string,
    toolAction: string,
    readOnly: boolean,
  ): Promise<{ method: string; permissionAction: string }> => {
    const method =
      [...(await ObjectRegistry.getAllMethods(model)).keys()].find(
        (name) => name.toLowerCase() === toolAction.toLowerCase(),
      ) ?? toolAction;
    const alias = resolveOperationPermissionAlias(
      ObjectRegistry.getConfig(model),
      method,
    );
    return {
      method,
      permissionAction: alias?.action ?? (readOnly ? 'read' : method),
    };
  };
  /**
   * The generated MCP tools a principal's permissions open. Saved approvals and
   * assistant turns find a tool again by its permission slug, so a custom
   * action whose permission is another operation's is left out unless
   * `sharedPermissions` asks for it; such an entry names its `customAction`.
   */
  const mcpModels = async (
    principal: McpAppPrincipal,
    placedOnly = false,
    sharedPermissions = false,
  ): Promise<
    Array<{
      customAction?: string;
      descriptor: MCPTool;
      tool: ManifestTool;
      generator: MCPGenerator;
      noun: string | undefined;
    }>
  > => {
    const host = await ready();
    const document = host.state
      .engineFor({ tenantId: principal.tenantId })
      ?.cookbook();
    const shell = document
      ? buildCookbookShell({ cookbook: document, catalog: host.catalog })
      : undefined;
    const generator = new MCPGenerator(
      {
        classNames: host.catalog.models.map((model) => model.id),
        qualifyCollidingNames: true,
        snakeCaseNames: true,
      },
      {
        db: runtime.databaseConfig(),
        tenantId: principal.tenantId,
        user: { id: principal.id! },
        permissions: principal.scopes,
      },
    );
    const manifestTools = buildManifestToolCatalog({ all: true }).filter(
      (tool) => isManifestToolEnabled(tool, principal.tenantId!),
    );
    const tools = (await generator.generateTools()).filter(
      ({ name }) => !(COOKBOOK_TOOL_NAMES as readonly string[]).includes(name),
    );
    const customActions = new Map<
      MCPTool,
      { method: string; permissionAction: string }
    >();
    if (sharedPermissions)
      for (const descriptor of tools) {
        const identity = generator.getToolIdentity(descriptor);
        if (!isCrudToolAction(identity.action))
          customActions.set(
            descriptor,
            await customMcpAction(
              identity.qualifiedName ?? identity.objectName,
              identity.action,
              descriptor.annotations?.readOnlyHint === true,
            ),
          );
      }
    return tools.flatMap((descriptor) => {
      const identity = generator.getToolIdentity(descriptor);
      const placement = modelPlacement(
        shell,
        identity.qualifiedName ?? identity.objectName,
      );
      const entry = placement?.entry;
      if (placedOnly && !entry) return [];
      if (placedOnly && entry)
        descriptor.description += ` App list label (data): ${JSON.stringify(entry.label)}.`;
      const custom = customActions.get(descriptor);
      const action = ['list', 'get'].includes(identity.action)
        ? 'read'
        : (custom?.permissionAction ?? identity.action);
      const tool = manifestTools.find(
        (t) =>
          t.action === action &&
          ObjectRegistry.getClass(t.qualifiedName ?? t.className)
            ?.qualifiedName ===
            ObjectRegistry.getClass(
              identity.qualifiedName ?? identity.objectName,
            )?.qualifiedName,
      );
      const customAction =
        custom && action !== identity.action ? custom.method : undefined;
      // An approval would be saved under the shared permission and later run
      // that operation instead, so an action that needs one is not offered.
      if (
        tool &&
        customAction &&
        requiresOwnerApproval(
          { ...tool, action: customAction },
          {},
          undefined,
          descriptor.annotations?.destructiveHint === true,
        )
      )
        return [];
      return tool && principal.scopes?.includes(tool.slug)
        ? [
            {
              ...(customAction ? { customAction } : {}),
              descriptor,
              tool:
                entry && tool.action === 'delete'
                  ? {
                      ...tool,
                      annotations: {
                        ...tool.annotations,
                        recordDeletion: true as const,
                      },
                    }
                  : tool,
              generator,
              noun: placement?.noun,
            },
          ]
        : [];
    });
  };
  /** Host-mounted read-only assistant tools (stock levels), for catalog hints. */
  const readOnlyExtras = new WeakSet<object>();
  /** Recipe operations, with the input each one accepts. */
  const recipeOperations = new WeakMap<object, OperationSchema>();
  const readOnlyExtra = (tool: PrincipalTool): PrincipalTool => {
    readOnlyExtras.add(tool);
    return tool;
  };
  const extra = async (context: {
    principal: Pick<
      AssistantRequestContext['principal'],
      'userId' | 'tenantId' | 'permissions'
    >;
    event?: AssistantRequestContext['event'];
  }) => {
    const host = await ready();
    const workflow = context.event && workflowSteps.has(context.event.request);
    const tools: PrincipalTool[] = (
      await host.service.assistantTools({
        surface: 'assistant',
        tenantId: context.principal.tenantId,
        userId: context.principal.userId,
      })
    )
      .filter((tool) => !workflow || tool.annotations?.readOnlyHint === true)
      .map((tool) => ({
        ...tool,
        aiTool: {
          ...tool.aiTool,
          function: { ...tool.aiTool.function, name: wireName(tool.slug) },
        },
        execute: (
          input: Parameters<typeof tool.execute>[0] & {
            run: import('@happyvertical/smrt-agents').PrincipalRun;
          },
        ) =>
          host.continuations.capture(
            {
              id: context.principal.userId,
              tenantId: context.principal.tenantId,
              permissions: [...input.run.permissions],
              allowedTools: [...input.run.allowedTools],
            },
            () => tool.execute(input),
          ),
      }));
    if (recipeSurfaces) {
      const { tenantId, userId } = context.principal;
      const principal = {
        tenantId,
        actor: { type: 'user' as const, id: userId },
        permissions:
          context.principal.permissions ??
          (context.event?.locals as SmrtRuntimeLocals | undefined)
            ?.permissions ??
          [],
      };
      const listed = await recipeSurfaces.mcp(principal);
      for (const operation of listed.tools) {
        const slug = listed.toolScopes[operation.name]?.[0];
        if (!slug || (workflow && operation.effect !== 'read')) continue;
        // Do not let native operation grants replace a preexisting tool alias.
        if (
          tools.some(
            (tool) =>
              tool.slug === slug ||
              tool.aiTool.function.name === operation.name,
          )
        )
          continue;
        const tool: PrincipalTool = {
          slug,
          aiTool: {
            type: 'function',
            function: {
              name: operation.name,
              description: operation.description,
              parameters: operation.inputSchema,
            },
          },
          execute: async ({ run, args }) => {
            run.assertToolAllowed(slug);
            if (
              run.context.userId !== userId ||
              run.context.tenantId !== tenantId
            )
              throw new Error('Native recipe principal changed');
            const active = await recipeSurfaces.mcp({
              ...principal,
              permissions: run.permissions,
            });
            const current = active.tools.find(
              (tool) => tool.name === operation.name,
            );
            if (!current)
              throw new Error('Native recipe operation is unavailable');
            return current.handler({
              principal: { tenantId },
              arguments: args,
            });
          },
        };
        recipeOperations.set(
          tool,
          operation.inputSchema as unknown as OperationSchema,
        );
        tools.push(operation.effect === 'read' ? readOnlyExtra(tool) : tool);
      }
      // Read-only stock levels over the approved Stock levels projection.
      const levels = await recipeSurfaces.stockLevels(principal);
      if (
        levels &&
        !tools.some(
          (tool) =>
            tool.slug === levels.slug ||
            tool.aiTool.function.name === levels.tool.name,
        )
      )
        tools.push(
          readOnlyExtra({
            slug: levels.slug,
            aiTool: {
              type: 'function',
              function: {
                name: levels.tool.name,
                description: levels.tool.description,
                parameters: levels.tool.inputSchema,
              },
            },
            execute: async ({ run, args }) => {
              run.assertToolAllowed(levels.slug);
              if (
                run.context.userId !== userId ||
                run.context.tenantId !== tenantId
              )
                throw new Error('Native recipe principal changed');
              const active = await recipeSurfaces.stockLevels({
                ...principal,
                permissions: run.permissions,
              });
              if (!active) throw new Error('Stock levels are unavailable');
              return active.tool.handler({
                principal: { tenantId },
                arguments: args,
              });
            },
          }),
        );
    }
    if (
      context.principal.permissions?.includes('app.approvals') &&
      (
        await host.authority.list(
          {
            id: context.principal.userId,
            tenantId: context.principal.tenantId,
          },
          false,
        )
      ).some((record) => record.requestedBy === context.principal.userId)
    ) {
      tools.push({
        slug: 'app.approvals',
        aiTool: {
          type: 'function',
          function: {
            name: 'owner_approval_outcome',
            description:
              'Read your pending owner approval or its recorded outcome.',
            parameters: {
              type: 'object',
              properties: { id: { type: 'string' } },
              required: ['id'],
              additionalProperties: false,
            },
          },
        },
        execute: async ({ run, args }) => {
          run.assertToolAllowed('app.approvals');
          await run.assertOperation('app', 'approvals');
          return approvalOutcome(
            {
              id: run.context.userId!,
              tenantId: run.context.tenantId!,
              scopes: [...run.permissions],
            },
            String(args.id),
          );
        },
      });
    }
    // Raise, list and read decisions for the owner. Answering is not a tool.
    if (await isOwner(context.principal.tenantId, context.principal.userId)) {
      for (const spec of WAITING_TOOLS) {
        const name = spec.name;
        const tool: PrincipalTool = {
          slug: 'app.waiting',
          aiTool: {
            type: 'function',
            function: {
              name,
              description: spec.description,
              parameters: spec.inputSchema,
            },
          },
          execute: async ({ run, args }) => {
            run.assertToolAllowed('app.waiting');
            if (
              !run.context.userId ||
              !run.context.tenantId ||
              run.context.userId !== context.principal.userId ||
              run.context.tenantId !== context.principal.tenantId
            )
              throw new Error('Waiting principal changed');
            return runWaitingTool(
              questions,
              name,
              { tenantId: run.context.tenantId, userId: run.context.userId },
              {
                surface: 'assistant',
                // Server-set by the chat turn; absent means no read-back.
                ...(typeof run.bindingMetadata?.threadId === 'string'
                  ? { threadId: run.bindingMetadata.threadId }
                  : {}),
              },
              args as Record<string, unknown>,
            );
          },
        };
        tools.push(spec.effect === 'read' ? readOnlyExtra(tool) : tool);
      }
    }
    // Planning a change needs no Help, and one more tool distracts a small model.
    if (
      helpSearch &&
      !workflow &&
      context.principal.permissions?.includes(HELP_PERMISSION)
    ) {
      const { name, description, parameters, execute } = helpSearch;
      tools.push(
        readOnlyExtra({
          slug: HELP_PERMISSION,
          aiTool: {
            type: 'function',
            function: { name, description, parameters },
          },
          execute: async ({ run, args }) => {
            run.assertToolAllowed(HELP_PERMISSION);
            return execute(args);
          },
        }),
      );
    }
    if (
      context.principal.permissions?.includes(DOCUMENTS_PERMISSION) &&
      (await isOwner(context.principal.tenantId, context.principal.userId))
    )
      for (const { name, description, inputSchema } of DOCUMENT_TOOLS)
        tools.push(
          readOnlyExtra({
            slug: DOCUMENTS_PERMISSION,
            aiTool: {
              type: 'function',
              function: { name, description, parameters: inputSchema },
            },
            execute: async ({ run, args }) => {
              run.assertToolAllowed(DOCUMENTS_PERMISSION);
              await run.assertOperation('app', 'documents');
              const { userId, tenantId } = context.principal;
              if (
                run.context.userId !== userId ||
                run.context.tenantId !== tenantId
              )
                throw new Error('Documents principal changed');
              const request = context.event?.request;
              const offDevice = leavesComputer(request);
              const found = await documents.run(
                name,
                { tenantId, userId },
                args as Record<string, unknown>,
                offDevice,
              );
              if (request && !offDevice)
                noteDocuments(
                  request,
                  Array.isArray(found.documents)
                    ? found.documents.map(({ id }) => String(id))
                    : [String(found.id)],
                );
              return found;
            },
          }),
        );
    const records = await recordLookups(context);
    tools.push(...records.tools.map(readOnlyExtra));
    if (!workflow)
      tools.push(
        ...(await setupTools(context)).filter(
          ({ slug }) => !tools.some((tool) => tool.slug === slug),
        ),
      );
    return tools;
  };
  /** Adding a product or supplier: always held for the owner, on any AI. */
  const setupTools = async (context: {
    principal: Pick<
      AssistantRequestContext['principal'],
      'userId' | 'tenantId' | 'permissions'
    >;
    event?: AssistantRequestContext['event'];
  }): Promise<PrincipalTool[]> => {
    const { userId, tenantId } = context.principal;
    if (!recipeSurfaces || !(await isOwner(tenantId, userId))) return [];
    const surfaces = recipeSurfaces;
    const offered = await surfaces.setupTools({
      user: { id: userId },
      tenantId,
      principalKind: 'human',
      permissions:
        context.principal.permissions ??
        (context.event?.locals as SmrtRuntimeLocals | undefined)?.permissions ??
        [],
    });
    return offered.map(({ recipeId, operation }) => {
      const slug = operation.permission;
      const tool: PrincipalTool = {
        slug,
        aiTool: {
          type: 'function',
          function: {
            name: operation.tool,
            description: operation.description,
            parameters: operation.inputSchema as unknown as Record<
              string,
              unknown
            >,
          },
        },
        execute: async ({ run, args }) => {
          run.assertToolAllowed(slug);
          if (
            run.context.userId !== userId ||
            run.context.tenantId !== tenantId
          )
            throw new Error('Setup principal changed');
          return surfaces.invokeSetup(
            { userId, tenantId },
            recipeId,
            operation.name,
            args as Record<string, unknown>,
          );
        },
      };
      recipeOperations.set(tool, operation.inputSchema);
      return tool;
    });
  };
  /** Lookups and reports over every list this person's pages show. */
  const recordLookups = async (context: {
    principal: Pick<
      AssistantRequestContext['principal'],
      'userId' | 'tenantId' | 'permissions'
    >;
    event?: AssistantRequestContext['event'];
  }) => {
    const { userId, tenantId } = context.principal;
    const permissions = [
      ...(context.principal.permissions ??
        (context.event?.locals as SmrtRuntimeLocals | undefined)?.permissions ??
        []),
    ];
    const host = await ready();
    const document = host.state.engineFor({ tenantId })?.cookbook();
    if (!document) return { tools: [], reads: [], requires: [] };
    const shell = buildCookbookShell({
      cookbook: document,
      catalog: host.catalog,
    });
    const reads = (await manifest(tenantId, userId, permissions)).filter(
      ({ action }) => action === 'read',
    );
    const locals = {
      user: { id: userId },
      tenantId,
      principalKind: 'human',
      permissions,
    };
    const sources = await createRecordSources({
      readers: recipeSurfaces
        ? { ...recipeSurfaces, recordNames: (ids) => recordNames(ids, locals) }
        : undefined,
      lists: reads.map((tool) => ({
        tool,
        label:
          modelPlacement(shell, tool.qualifiedName ?? tool.className)?.entry
            .label ?? tool.collection.replaceAll('_', ' '),
      })),
      isHidden: (model, field) => {
        const exposure = ObjectRegistry.getExposureModel(model);
        return isFieldHidden(
          document,
          host.catalog.recipes,
          new Set([
            model,
            ...(exposure?.qualifiedName ? [exposure.qualifiedName] : []),
            ...(exposure?.replacedQualifiedNames ?? []),
          ]),
          field,
        );
      },
      db: runtime.databaseConfig(),
    })(locals);
    return {
      tools: createRecordTools(sources).map(
        (tool): PrincipalTool => ({
          ...tool,
          execute: async (input) => {
            const { run } = input;
            if (
              run.context.userId !== userId ||
              run.context.tenantId !== tenantId
            )
              throw new Error('Lookup principal changed');
            return tool.execute(input);
          },
        }),
      ),
      reads: reads.map(({ slug }) => slug),
      /** What a delegated token must keep for these lookups to answer. */
      requires: [
        ...reads.map(({ slug }) => slug),
        ...((await recipeSurfaces?.readableLists(locals)) ?? []).map(
          ({ permission }) => permission,
        ),
        ...(history && permissions.includes(history.readPermission.slug)
          ? [history.readPermission.slug]
          : []),
      ],
    };
  };
  const approvalOutcome = async (caller: McpAppPrincipal, id: string) => {
    if (!caller.id || !caller.tenantId)
      throw new Error('Authentication required');
    const record = await (await ready()).continuations.outcome(
      { id: caller.id, tenantId: caller.tenantId },
      id,
    );
    if (!caller.scopes?.includes(record.tool))
      throw new Error('Approval outcome scope required');
    return {
      id: record.id,
      status: record.status,
      summary: record.summary,
      result: record.result ?? null,
    };
  };

  const allowed = async (context: AssistantRequestContext) => {
    const host = await ready();
    const tools = await manifest(
      context.principal.tenantId,
      context.principal.userId,
      context.principal.permissions ??
        (context.event.locals as SmrtRuntimeLocals).permissions,
    );
    const offered = tools.filter(
      (t) => !workflowSteps.has(context.event.request) || t.action === 'read',
    );
    return [
      ...new Set([
        ...offered.map((t) => t.slug),
        ...(await linkedPermissionsOf(offered)),
        ...(await extra(context)).map((t) => t.slug),
      ]),
    ];
  };
  /** The read permissions behind the stock and record lookups an owner holds. */
  const lookupPermissions = async (principal: {
    tenantId: string;
    userId: string;
    permissions: string[];
  }) => {
    const levels = await recipeSurfaces?.stockLevels({
      tenantId: principal.tenantId,
      actor: { id: principal.userId, type: 'user' },
      permissions: principal.permissions,
    });
    return [
      ...(levels?.requires ?? []),
      ...(await recordLookups({ principal })).requires,
    ];
  };
  // Exactly the execution memo generation. Never key a fallback by its resolved model.
  async function modelConnectionKey(tenantId: string, ownerId: string) {
    const host = await ready();
    return `${(await cli.cliStatus('claude-code')).version ?? 'unknown'}:${await host.state.engineGeneration(tenantId, ownerId)}`;
  }

  /**
   * The model of a turn on `engine` at `tier` (#5005): an API key binds the
   * tier through core; Claude Code, Codex and a ChatGPT plan take their
   * default tier binding (inference `engineTierModel`). The effort is the
   * tier binding's, else the engine's default.
   */
  async function engineSelection(
    engine: InferenceEngineId,
    tier: InferenceTier,
  ): Promise<AssistantModelSelection> {
    const model =
      engine === 'api'
        ? undefined
        : engineTierModel({
            engine,
            tier,
            ...(engine === 'chatgpt'
              ? { catalog: await (await chatgpt()).models() }
              : {}),
          });
    if (engine !== 'api' && !model)
      throw new Error('The connected engine has no available model.');
    const effort = resolveEngineEffort({ tier });
    return {
      engine,
      tier,
      ...(model ? { model } : {}),
      ...(effort ? { effort } : {}),
    };
  }

  type NativeTextRoute = {
    selection: AssistantModelSelection;
    revision: string;
    destination: {
      provider: string;
      model: string;
      route: string;
      offDevice: boolean;
    };
    format: 'json_schema' | 'json_object' | 'text';
    api?: Awaited<ReturnType<typeof prepareAssistantApiTarget>>;
    managed?: CookbookManagedTarget;
  };
  const nativeTextRoutes = new WeakMap<Request, NativeTextRoute>();

  function exactNativeApiTarget(
    api: Awaited<ReturnType<typeof prepareAssistantApiTarget>>,
  ) {
    const { provider, model, baseUrl, source } = api.target;
    if (
      !api.bound ||
      api.target.kind !== 'single' ||
      !provider ||
      !model ||
      !baseUrl ||
      !source ||
      source === 'app' ||
      provider === 'chatgpt-plan' ||
      provider === 'claude-cli'
    )
      return null;
    return { provider, model, baseUrl, source };
  }

  async function nativeTextRoute(
    context: AssistantRequestContext,
    tier: InferenceTier,
    workbook = false,
    /** A page load: do not wait for the Mac's AI to answer its check. */
    glance = false,
  ): Promise<NativeTextRoute | null> {
    const binding = await nativeEngine(context.principal);
    const engine = binding?.engine;
    if (!engine) return null;
    const effort = resolveEngineEffort({ tier });
    const result = (
      provider: string,
      model: string,
      route: string,
      offDevice: boolean,
      identity: readonly unknown[],
      format: NativeTextRoute['format'] = 'text',
    ): NativeTextRoute => ({
      selection: { engine, tier, model, ...(effort ? { effort } : {}) },
      revision: createHash('sha256')
        .update(
          JSON.stringify([
            engine,
            provider,
            model,
            route,
            offDevice,
            ...identity,
          ]),
        )
        .digest('hex'),
      destination: { provider, model, route, offDevice },
      format,
    });
    if (engine === 'api') {
      if (binding.managedTarget) {
        const { id, revision } = binding.managedTarget;
        if (!(await mayUseModel(context))) return null;
        const provider =
          glance && isBuiltIn(binding.managedTarget)
            ? builtIn?.glance(id, revision)
            : await onDeviceProvider(binding.managedTarget);
        return provider
          ? {
              ...result(
                provider.target.label,
                id,
                'Private on-device model',
                false,
                [id, revision],
              ),
              managed: { id, revision },
            }
          : null;
      }
      const api = await prepareAssistantApiTarget({
        ...context,
        selection: { engine, tier },
      });
      const target = exactNativeApiTarget(api);
      if (!target) return null;
      const { provider, model, baseUrl, source } = target;
      const endpoint = new URL(baseUrl);
      const pinnedOllama = source === 'local' && !!binding.localRevision;
      const local = pinnedOllama && isLoopbackAddress(endpoint.hostname);
      const format = pinnedOllama
        ? 'json_schema'
        : api.capabilities.source !== 'assumed' && api.capabilities.json
          ? 'json_object'
          : 'text';
      return {
        ...result(
          provider,
          model,
          endpoint.origin,
          !local,
          [baseUrl, source, binding.localRevision],
          format,
        ),
        api,
      };
    }
    if (engine === 'chatgpt') {
      const connection = await chatgpt();
      const status = await connection.status();
      if (!status.signedIn || status.signingIn) return null;
      const selection = await engineSelection(engine, tier);
      if (!selection.model) return null;
      return result('ChatGPT', selection.model, 'ChatGPT subscription', true, [
        status.account?.label,
      ]);
    }
    // A workbook proposal needs a client of its own; a chat turn runs the
    // terminal assistant itself, over this app's MCP endpoint only.
    if (workbook) return null;
    const selection = await engineSelection(engine, tier);
    return selection.model
      ? result(engine, selection.model, 'Terminal assistant', true, [
          await (await ready()).state.engineGeneration(
            context.principal.tenantId,
            context.principal.userId,
          ),
        ])
      : null;
  }

  /** Text only unless the chat passes the record tools it offers. */
  function managedAI(
    context: AssistantRequestContext,
    route: NativeTextRoute,
    records: Awaited<ReturnType<typeof recordTools>> = null,
  ) {
    const expected = route.managed;
    if (!expected) throw unavailableNativeSelection();
    return managedCookbookAI({
      model: expected.id,
      unavailable: unavailableNativeSelection,
      ...(builtIn && isBuiltIn(expected)
        ? {
            unavailable: builtIn.unavailableNow,
            limits: BUILT_IN_LIMITS,
            tooLong: builtInTooLong,
            failed: builtInFailure,
          }
        : { tooLong: localTooLong }),
      ...(records
        ? {
            saved: savedFor(context),
            tools: {
              // The one tool for every list is as basic as a lookup.
              isRead: (name: string) =>
                records.reads.has(name) || name === 'lists_change',
            },
          }
        : workflowSteps.has(context.event.request)
          ? // A step is offered lookups only; it proposes its changes.
            { tools: { isRead: () => true } }
          : {}),
      async selected() {
        const control = managedControl();
        const { id, revision } = expected;
        const chosen = async () => {
          const live = await nativeEngine(context.principal);
          return (
            live?.managedTarget?.id === id &&
            live.managedTarget.revision === revision
          );
        };
        // Asking for a model can move the memory to it, so check first too.
        if (!(await chosen())) return null;
        const provider = await onDeviceProvider(expected);
        return provider &&
          (await chosen()) &&
          control === managedControl() &&
          (await mayUseModel(context))
          ? provider
          : null;
      },
      async permitted() {
        // The choice may have changed just as this answer started.
        const { tenantId, userId } = context.principal;
        await freeUnchosenModel(tenantId, userId);
        return mayUseModel(context);
      },
    });
  }

  /** An on-device model that answers only: this Mac's built-in AI. */
  const answersOnly = (context: AssistantRequestContext) =>
    isBuiltIn(nativeTextRoutes.get(context.event.request)?.managed);

  /** The owner's saved AI is a model server on this computer. */
  const usesLocalServer = async (principal: {
    tenantId: string;
    userId: string;
  }) => {
    const { tenantId, userId } = principal;
    const { engine, localRevision } = await readCookbookEngineBinding(
      await runtime.database(),
      tenantId,
      userId,
    );
    if (engine !== 'api') return false;
    if (localRevision) return true;
    const { choices } = await withTenant({ tenantId, userId }, () =>
      resolveLocalChoice({ tenantId, userId }),
    );
    return choices?.mode === 'local';
  };
  /**
   * Turns that a model on this computer answers, downloaded here or on the
   * owner's own server, set as each turn's AI is resolved. Saved approvals are
   * replayed outside a turn, with every tool the owner is allowed.
   */
  const localTurns = new WeakSet<Request>();
  /**
   * Documents a turn on this computer read, kept with its answer: an online AI
   * chosen later is not sent that answer unless the owner shared them all.
   */
  const documentsRead = new WeakMap<Request, Set<string>>();
  const noteDocuments = (request: Request, ids: readonly string[]) => {
    if (!ids.length) return;
    const read = documentsRead.get(request) ?? new Set();
    for (const id of ids) read.add(id);
    documentsRead.set(request, read);
  };
  /** The grade of the model on this computer that the owner chose, if any. */
  const localGrade = async (
    principal: { tenantId: string; userId: string },
    managedId?: string,
  ): Promise<ModelGrade | null> => {
    if (managedId) return gradeOf({ id: managedId });
    const { choices } = await withTenant(principal, () =>
      resolveLocalChoice(principal),
    );
    if (choices?.mode !== 'local' || !choices.model) return null;
    return gradeOf({
      weights: await ollamaWeights(
        choices.baseUrl ?? COOKBOOK_OLLAMA_URL,
        choices.model,
      ),
    });
  };
  /** Fixed for the turn, so its prompt and its approvals never disagree. */
  const directByRequest = new WeakMap<Request, Promise<DirectChanges>>();
  const directFor = ({
    event,
    principal,
  }: AssistantRequestContext): Promise<DirectChanges> => {
    let direct = directByRequest.get(event.request);
    if (!direct) {
      direct = (async () => {
        const { settings } = await (await ready()).assistantSettings.read();
        return directChanges(
          settings.localAutonomy,
          await localGrade(
            { tenantId: principal.tenantId, userId: principal.userId },
            nativeTextRoutes.get(event.request)?.managed?.id,
          ).catch(() => null),
        );
      })();
      directByRequest.set(event.request, direct);
    }
    return direct;
  };
  /** Whether what this turn's AI reads leaves the computer. Unknown means yes. */
  const leavesComputer = (request?: Request) =>
    !request ||
    (nativeTextRoutes.get(request)?.destination.offDevice ??
      !localTurns.has(request));

  const recordToolsets = new WeakMap<
    Request,
    ReturnType<typeof loadRecordTools>
  >();
  /**
   * What a model on this computer is offered: the owner's records, their recipes'
   * operations, the lists and fields themselves, and everything else any AI
   * here gets: recipes, templates, questions and workflow runs.
   */
  function recordTools(context: AssistantRequestContext) {
    const { request } = context.event;
    if (!localTurns.has(request)) return null;
    let loaded = recordToolsets.get(request);
    if (!loaded) {
      loaded = loadRecordTools(context);
      recordToolsets.set(request, loaded);
    }
    return loaded;
  }
  async function loadRecordTools(context: AssistantRequestContext) {
    const manifestTools = await manifest(
      context.principal.tenantId,
      context.principal.userId,
      context.principal.permissions ??
        (context.event.locals as SmrtRuntimeLocals).permissions,
    );
    const direct = await directFor(context);
    const every = await extra(context);
    const extraTools = every.filter(
      ({ slug }) =>
        !slug.startsWith('app.') &&
        !(COOKBOOK_TOOL_NAMES as readonly string[]).includes(slug),
    );
    const reads = new Set([
      ...manifestTools
        .filter(({ action }) => action === 'read')
        .map((tool) => manifestToolToAITool(tool, context.principal.tenantId))
        .map((tool) => tool.function.name),
      ...extraTools
        .filter((tool) => readOnlyExtras.has(tool))
        .map((tool) => tool.aiTool.function.name),
    ]);
    // One way to look things up: a small model picks better from fewer tools.
    // The lists behind it stay permitted, because it reads through them.
    const lookups = extraTools.some(({ slug }) => isRecordTool(slug));
    const lists = await listTools(context);
    if (lists.length) reads.add(lists[0].aiTool.function.name);
    // These hold or ask in their own service. The app's own list and field
    // tools stay out while `lists` does that work: they start a workflow run.
    const own = every.filter(
      (tool) =>
        !extraTools.includes(tool) &&
        !(
          lists.length &&
          (APP_TOOL_NAMES as readonly string[]).includes(tool.slug)
        ),
    );
    return {
      manifest: lookups
        ? manifestTools.filter(({ action }) => action !== 'read')
        : manifestTools,
      extra: [
        ...(lookups
          ? extraTools.filter(
              (tool) =>
                isRecordTool(tool.slug) ||
                tool.slug === DOCUMENTS_PERMISSION ||
                !readOnlyExtras.has(tool),
            )
          : extraTools),
        ...lists,
        ...own,
      ],
      reads,
      /** Read by the lookups, not offered themselves. */
      behind: lookups
        ? [
            ...manifestTools.filter(({ action }) => action === 'read'),
            ...extraTools,
          ]
        : [],
      direct,
      /**
       * What waits for the owner: everything that is not a lookup, less what
       * this model may change directly. A tool left out follows the rules an
       * online AI has.
       */
      holds: Object.fromEntries([
        ...manifestTools.flatMap((tool) =>
          tool.action === 'read'
            ? [[tool.slug, false]]
            : direct === 'online'
              ? []
              : [
                  [
                    tool.slug,
                    direct === 'none' ||
                      !['create', 'update'].includes(tool.action),
                  ],
                ],
        ),
        ...extraTools.flatMap((tool) =>
          readOnlyExtras.has(tool)
            ? [[tool.slug, false]]
            : direct === 'online'
              ? []
              : [[tool.slug, true]],
        ),
        ...lists.map(({ slug }) => [slug, slug !== LISTS_DESCRIBE]),
        ...own.map(({ slug }) => [slug, false]),
      ]) as Record<string, boolean>,
    };
  }
  /** Lists and fields, inside a saved conversation: a change is held there. */
  async function listTools(
    context: AssistantRequestContext,
  ): Promise<PrincipalTool[]> {
    const { tenantId, userId, profileId } = context.principal;
    const threadId = /\/threads\/([^/]+)\//.exec(
      context.event.url.pathname,
    )?.[1];
    if (!threadId || !profileId) return [];
    const host = await ready();
    return createListTools({
      service: host.service,
      context: {
        surface: 'assistant',
        tenantId,
        userId,
        profileId,
        threadId: decodeURIComponent(threadId),
      },
      currency: () => usualCurrency(context),
      capture: (tool, permissions, work) =>
        host.continuations.capture(
          {
            id: userId,
            tenantId,
            permissions: [...permissions],
            allowedTools: [tool],
          },
          work,
        ),
    });
  }
  /** The currency this owner's records use, once there are any. */
  const usualCurrency = async (
    context: AssistantRequestContext,
  ): Promise<string | undefined> =>
    (await recipeSurfaces?.usualCurrency(context.event.locals as object)) ??
    (await workbookImport
      ?.historyList({ event: context.event as RequestEvent })
      .then(({ sales }) => sales[0]?.currency)
      .catch(() => undefined));

  const RecordId = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
  /** What each record is called, in the app's lists and the owner's own. */
  async function recordNames(
    ids: readonly string[],
    locals: { user: { id: string }; tenantId: string; permissions: string[] },
  ): Promise<ReadonlyMap<string, string>> {
    const names = new Map(await recipeSurfaces?.recordNames(ids, locals));
    const { tenantId, permissions } = locals;
    const { state, catalog } = await ready();
    const document = state.engineFor({ tenantId })?.cookbook();
    const models = document?.models;
    const wanted = () =>
      [...new Set(ids)].filter((id) => RecordId.test(id) && !names.has(id));
    if (!models || !wanted().length) return names;
    const readable = new Set(
      (await manifest(tenantId, locals.user.id, permissions)).flatMap((tool) =>
        tool.action === 'read' ? [tool.qualifiedName] : [],
      ),
    );
    for (const [name, list] of Object.entries(models.lists)) {
      const model = `${models.packageName}:${name}`;
      const left = wanted();
      if (!left.length) break;
      if (
        !readable.has(model) ||
        // A name the owner has hidden stays hidden here too.
        isFieldHidden(
          document,
          catalog.recipes,
          new Set([model]),
          list.displayField,
        )
      )
        continue;
      const collection = await ObjectRegistry.getCollection(model, {
        ...runtime.classOptions(model),
        db: await runtime.database(),
      });
      for (const row of await collection.list({
        where: { 'id in': left, tenantId },
      })) {
        const label = (row as unknown as Record<string, unknown>)[
          list.displayField
        ];
        if (row.id && typeof label === 'string' && label)
          names.set(row.id, label);
      }
    }
    return names;
  }
  /** One record as it is saved now, within this tenant. */
  const savedRecord = (tenantId: string, model: string, id: string) =>
    withTenant({ tenantId }, async () => {
      const collection = await ObjectRegistry.getCollection(model, {
        ...runtime.classOptions(model),
        db: await runtime.database(),
      });
      const [row] = await collection.list({ where: { id }, limit: 1 });
      const values = row as unknown as Record<string, unknown> | undefined;
      return values && (values.tenantId ?? tenantId) === tenantId
        ? values
        : undefined;
    });
  /** The record a model here is about to change, by the name it calls the tool. */
  const savedFor =
    (context: AssistantRequestContext): SavedRecord =>
    async (name, id) => {
      const tool = (await recordTools(context))?.manifest.find(
        (entry) =>
          manifestToolToAITool(entry, context.principal.tenantId).function
            .name === name,
      );
      const model = tool?.qualifiedName ?? tool?.className;
      return model && RecordId.test(id)
        ? savedRecord(context.principal.tenantId, model, id)
        : undefined;
    };
  /**
   * What a held change would replace. Only the values it sets: two changes to
   * different fields of one record do not get in each other's way.
   */
  const replacedValues = async (
    principal: { tenantId: string; userId: string; permissions?: string[] },
    slug: string,
    { id, ...args }: Record<string, unknown>,
  ): Promise<string | undefined> => {
    if (typeof id !== 'string' || !RecordId.test(id)) return undefined;
    const tool = (
      await manifest(
        principal.tenantId,
        principal.userId,
        principal.permissions ?? [],
      )
    ).find((entry) => entry.slug === slug);
    const model = tool?.qualifiedName ?? tool?.className;
    if (!model || tool?.action !== 'update') return undefined;
    const row = await savedRecord(principal.tenantId, model, id);
    return createHash('sha256')
      .update(
        JSON.stringify(
          Object.keys(args)
            .sort()
            .map((key) => [key, row?.[key] ?? null]),
        ),
      )
      .digest('hex');
  };

  /** The owner's own link fields, whose names do not say they hold an id. */
  const linkFields = async (model: string) =>
    new Map(
      [...(await ObjectRegistry.getAllFields(model))].flatMap(
        ([name, field]) => {
          const { related } = field as { related?: unknown };
          return typeof related === 'string' && !/[a-z\d]Id$/.test(name)
            ? [[name, related] as const]
            : [];
        },
      ),
    );

  /** A change held in chat, with the values the owner is deciding on. */
  async function presentChatChange(
    record: import('@happyvertical/smrt-app-runtime').OwnerApproval,
    held?: readonly string[],
  ) {
    const { tenantId, requestedBy: userId, args } = record;
    const permissions = held
      ? [...held]
      : Array.isArray(record.context.permissionCeiling)
        ? record.context.permissionCeiling.map(String)
        : [];
    const tool = (await manifest(tenantId, userId, permissions)).find(
      ({ slug }) => slug === record.tool,
    );
    let summary: string | undefined;
    if (tool) {
      // The list's own label, as the owner sees it in the app.
      const document = (await ready()).state
        .engineFor({ tenantId })
        ?.cookbook();
      const list = document
        ? modelPlacement(
            buildCookbookShell({
              cookbook: document,
              catalog: (await ready()).catalog,
            }),
            tool.qualifiedName ?? tool.className,
          )?.entry.label
        : undefined;
      const verb = {
        create: 'Add to',
        update: 'Change in',
        delete: 'Delete from',
      }[tool.action];
      if (list && verb && personChangeSummary(`Added ${list}.`))
        summary = `${verb} ${list}`;
    } else {
      const operation = (
        await extra({ principal: { tenantId, userId, permissions } })
      ).find(({ slug }) => slug === record.tool);
      const said = operation?.aiTool.function.description?.split(/\.(\s|$)/)[0];
      if (said && said.length <= 120) summary = said;
    }
    const locals = {
      user: { id: userId },
      tenantId,
      principalKind: 'human',
      permissions,
    };
    const model = tool?.qualifiedName ?? tool?.className;
    const fields = model ? await ObjectRegistry.getAllFields(model) : undefined;
    const links = model ? await linkFields(model) : undefined;
    const row =
      model && typeof args.id === 'string' && RecordId.test(args.id)
        ? await savedRecord(tenantId, model, args.id)
        : undefined;
    const usual = tool
      ? (manifestToolToAITool(tool, tenantId).function.parameters as {
          properties?: Record<string, { default?: unknown }>;
        })
      : undefined;
    // As the change itself reads an amount that came without a currency.
    const currencyOf = (field: string) => {
      const beside = (name: string) =>
        row?.[name] || usual?.properties?.[name]?.default;
      return beside(`${field}Currency`) || beside('currency');
    };
    return {
      summary: summary ?? 'Review this change',
      details: await approvalDetails(
        args,
        async (ids) => {
          const names = new Map(await recordNames(ids, locals));
          // Once an approved delete has run, there is no name left to read.
          if (tool?.action === 'delete' && record.status !== 'pending')
            for (const id of ids)
              if (!names.has(id)) names.set(id, 'Deleted record');
          return names;
        },
        (field) =>
          fields ? isMoneyField(fields.get(field)) : OPERATION_MONEY.has(field),
        async (ids) =>
          recipeSurfaces
            ? recipeSurfaces.stockUnits(locals, ids)
            : new Map<string, string>(),
        (field) => !!links?.has(field),
        currencyOf,
      ),
    };
  }

  /** A held change as its owner reads it, in chat and on their own pages. */
  const presentApproval = async (
    record: import('@happyvertical/smrt-app-runtime').OwnerApproval,
  ): Promise<
    | { summary: string; details?: { label: string; value: string }[] }
    | undefined
  > => {
    const binding = record.continuation?.principal;
    const client = Object.values(PLUGIN_CLIENTS).find(
      (label) => label === binding?.clientName,
    );
    if ((COOKBOOK_TOOL_NAMES as readonly string[]).includes(record.tool)) {
      let caption =
        client && record.summary.startsWith(`${client}: `)
          ? record.summary.slice(client.length + 2)
          : record.summary;
      if (record.tool === 'cookbook.apply') {
        const template = (
          (await ready()).catalog.cookbooks ?? BUNDLED_COOKBOOK_TEMPLATES
        ).find((entry) => entry.id === record.args.id);
        caption = template ? `Use ${template.name}.` : caption;
      } else if (
        ['recipes.enable', 'recipes.disable', 'recipes.configure'].includes(
          record.tool,
        )
      ) {
        const recipe = (await ready()).catalog.recipes.find(
          (entry) => entry.id === record.args.id,
        );
        if (recipe)
          caption = `${record.tool === 'recipes.enable' ? 'Enabled' : record.tool === 'recipes.disable' ? 'Disabled' : 'Configured'} ${recipe.label}.`;
      }
      const summary =
        record.tool === 'app.undo'
          ? record.status === 'succeeded'
            ? 'Reversed the last structure change'
            : 'Reverse the last structure change'
          : personChangeSummary(caption, record.status !== 'succeeded');
      const details = listChangeDetails(
        record.tool,
        record.args,
        record.summary,
      );
      return summary || details.length
        ? {
            summary: client
              ? `${client}: ${summary ?? 'Review this change'}`
              : (summary ?? 'Review this change'),
            ...(details.length ? { details } : {}),
          }
        : undefined;
    }
    if (!record.continuation && record.context.threadId)
      return presentChatChange(record);
    if (record.continuation?.executor !== 'model' || !binding) return undefined;
    if (!binding.allowedTools.includes(record.tool)) return undefined;
    if (recipeSurfaces?.setupSlugs().includes(record.tool)) {
      const shown = await presentChatChange(record, binding.permissions);
      return client
        ? { ...shown, summary: `${client}: ${shown.summary}` }
        : shown;
    }
    // Match the continuation executor's catalog. Plugin/thread tools use the
    // app manifest; an API-native action need not also be a generated MCP tool.
    const native =
      record.context.pluginMode === true || record.context.threadId;
    const generated = native
      ? undefined
      : (
          await mcpModels(
            {
              id: record.requestedBy,
              tenantId: record.tenantId,
              scopes: binding.permissions,
            },
            true,
          )
        ).find((entry) => entry.tool.slug === record.tool);
    const tool = native
      ? (
          await manifest(
            record.tenantId,
            record.requestedBy,
            binding.permissions,
          )
        ).find((entry) => entry.slug === record.tool)
      : generated?.tool;
    let noun = generated?.noun;
    if (native && tool) {
      const host = await ready();
      const document = host.state
        .engineFor({ tenantId: record.tenantId })
        ?.cookbook();
      const shell = document
        ? buildCookbookShell({ cookbook: document, catalog: host.catalog })
        : undefined;
      noun = modelPlacement(shell, tool.qualifiedName ?? tool.className)?.noun;
    }
    const action = tool?.action;
    if (
      !noun ||
      !['delete', 'create', 'update'].includes(action ?? '') ||
      !personChangeSummary(`Added ${noun}.`)
    )
      return undefined;
    const verb =
      record.status === 'succeeded'
        ? action === 'delete'
          ? 'Deleted'
          : action === 'create'
            ? 'Added'
            : 'Updated'
        : action === 'delete'
          ? 'Delete'
          : action === 'create'
            ? 'Add'
            : 'Update';
    return {
      summary: `${client ? `${client}: ` : ''}${verb} ${noun}`,
      details: (await presentChatChange(record, binding.permissions)).details,
    };
  };

  function unavailableNativeSelection(
    message = 'The selected AI is unavailable here. Choose a connected AI in settings.',
  ) {
    const { code, type, unavailable } = chatUnconfiguredBody();
    return new AssistantRouteError(503, code, message, { type, unavailable });
  }

  async function currentNativeTextRoute(
    context: AssistantRequestContext,
    tier: InferenceTier,
  ) {
    try {
      const route = await nativeTextRoute(context, tier);
      if (route) return route;
    } catch {
      // Provider setup errors may contain credentials. Return the stable refusal.
    }
    const chosen = await nativeEngine(context.principal).catch(() => null);
    if (builtIn && isBuiltIn(chosen?.managedTarget)) {
      const { code, message } = await builtIn.unavailable();
      throw new AssistantRouteError(503, code, message);
    }
    if (await usesLocalServer(context.principal).catch(() => false))
      throw new AssistantRouteError(
        503,
        'local_ai_not_answering',
        "The AI on this computer isn't answering. Open the app that runs it, such as Ollama, and try again, or choose another AI in Settings.",
      );
    throw unavailableNativeSelection();
  }

  async function verifyNativeTextRoute(context: AssistantRequestContext) {
    const expected = nativeTextRoutes.get(context.event.request);
    if (!expected) throw unavailableNativeSelection();
    const current = await currentNativeTextRoute(
      context,
      expected.selection.tier,
    );
    if (current.revision !== expected.revision)
      throw unavailableNativeSelection();
    return current;
  }

  /** A workflow step keeps its run's pinned execution; any other turn asks for the assistant's tier. */
  async function resolveSelection(
    context: AssistantRequestContext,
  ): Promise<AssistantModelSelection> {
    const pinned = workflowSteps.get(context.event.request);
    if (options.nativeRecipes && !options.assistant?.ai) {
      const tier =
        pinned?.execution.tier ??
        (await resolveChatAssistantTier({
          db: await runtime.database(),
          tenantId: context.principal.tenantId,
        }));
      const route = await currentNativeTextRoute(context, tier);
      const earlier = nativeTextRoutes.get(context.event.request);
      if (
        (pinned && pinned.execution.bindingRevision !== route.revision) ||
        (earlier && earlier.revision !== route.revision)
      )
        throw unavailableNativeSelection();
      nativeTextRoutes.set(context.event.request, route);
      if (
        !pinned &&
        (route.managed
          ? !isBuiltIn(route.managed)
          : await usesLocalServer(context.principal))
      )
        localTurns.add(context.event.request);
      return route.selection;
    }
    const binding = await readCookbookEngineBinding(
      await runtime.database(),
      context.principal.tenantId,
      context.principal.userId,
    );
    if (binding.stopped) throw unavailableNativeSelection();
    if (pinned) {
      const {
        previewBeforeApply: _preview,
        bindingRevision: _revision,
        ...selection
      } = pinned.execution;
      return selection;
    }
    if (await usesLocalServer(context.principal))
      localTurns.add(context.event.request);
    return engineSelection(
      binding.engine ?? 'api',
      await resolveChatAssistantTier({
        db: await runtime.database(),
        tenantId: context.principal.tenantId,
      }),
    );
  }

  /** A new workflow run's execution: the owner's engine at the assistant's tier. */
  async function workflowExecution(
    context: AssistantRequestContext,
  ): Promise<WorkflowRunExecution> {
    const host = await ready();
    const selection = await resolveSelection(context);
    const route = nativeTextRoutes.get(context.event.request);
    if (isBuiltIn(route?.managed))
      throw new AssistantRouteError(
        409,
        'managed_workflow_unsupported',
        BUILT_IN_NO_CHANGES,
      );
    return {
      ...selection,
      ...(route ? { bindingRevision: route.revision } : {}),
      // A model here that must ask first still does, whatever else is set.
      previewBeforeApply:
        (localTurns.has(context.event.request) &&
          (await directFor(context)) !== 'online') ||
        (await host.assistantSettings.read()).settings.previewBeforeApply !==
          false,
    };
  }

  /** The onboarding flow's requests go straight to a workflow run. */
  async function onboardingActive(context: AssistantRequestContext) {
    const host = await ready();
    const onboarding = host.onboarding
      ? await host.onboarding.load(context.event as RequestEvent)
      : null;
    return !!onboarding && (!onboarding.completed || onboarding.rerunning);
  }

  /** The owner's assistant settings, edited in the inference settings panel. */
  const assistantSettings = {
    async read(event: RequestEvent) {
      const principal = resolveAssistantPrincipalFromLocals(event.locals);
      if (!principal) error(401, 'Sign in required');
      const saved = await (await ready()).assistantSettings.read();
      const { tenantId, userId } = principal;
      const { managedTarget } = await readCookbookEngineBinding(
        await runtime.database(),
        tenantId,
        userId,
      );
      const managedId = managedTarget?.id;
      const local =
        !(builtIn && isBuiltIn(managedTarget)) &&
        (!!managedId || (await usesLocalServer({ tenantId, userId })));
      return {
        settings: saved.settings,
        revision: saved.revision,
        ...(local
          ? {
              localGrade:
                (await localGrade({ tenantId, userId }, managedId).catch(
                  () => null,
                )) ?? ('ungraded' as const),
            }
          : {}),
        editable:
          typeof (event.locals as SmrtRuntimeLocals).sessionId === 'string' &&
          (await isOwner(principal.tenantId, principal.userId)),
      };
    },
    async write(
      event: RequestEvent,
      payload: {
        settings: AssistantSettings;
        revision: string | null;
        confirmUnprotectedCli?: boolean;
      },
    ) {
      const principal = resolveAssistantPrincipalFromLocals(event.locals);
      if (
        !principal ||
        typeof (event.locals as SmrtRuntimeLocals).sessionId !== 'string' ||
        !(await isOwner(principal.tenantId, principal.userId))
      )
        error(403, 'Owner session required');
      if (
        !payload ||
        typeof payload !== 'object' ||
        !(payload.revision === null || typeof payload.revision === 'string')
      )
        error(400, 'Invalid settings');
      try {
        return await (await ready()).assistantSettings.write(
          payload.settings,
          payload.revision,
          { confirmUnprotectedCli: payload.confirmUnprotectedCli === true },
        );
      } catch (cause) {
        if (cause instanceof Error && cause.name === 'PreferenceAccessError')
          error(403, 'Owner confirmation required to change assistant safety');
        throw cause;
      }
    },
    async reset(event: RequestEvent, revision: string | null) {
      const principal = resolveAssistantPrincipalFromLocals(event.locals);
      if (
        !principal ||
        typeof (event.locals as SmrtRuntimeLocals).sessionId !== 'string' ||
        !(await isOwner(principal.tenantId, principal.userId))
      )
        error(403, 'Owner required');
      if (!(revision === null || typeof revision === 'string'))
        error(400, 'Invalid revision');
      return (await ready()).assistantSettings.reset(revision);
    },
  };
  const adapters = createInferenceAssistantAdapters({
    binding: async (c) =>
      (await ready()).state
        .engine(c.principal.tenantId, c.principal.userId)
        .then((v) => v ?? undefined),
    status: async (c) => ({
      cliStatus: async (tool) =>
        cli.cliStatus(tool, {
          protection:
            (await (await ready()).assistantSettings.read()).settings
              .protectLocalCli !== false,
        }),
      chatgpt: { status: async () => (await chatgpt()).status() },
      // The preflight already resolved the route. The adapter checks the
      // live identity again before connecting the client it will actually use.
      apiStatus: () =>
        nativeTextRoutes.has(c.event.request)
          ? Promise.resolve({ configured: true })
          : apiStatus(c),
      actions: { api: { label: 'Connect AI', href: '/settings/inference' } },
    }),
    chatgpt: async (context) => {
      if (options.nativeRecipes && !options.assistant?.ai)
        await verifyNativeTextRoute(context);
      return {
        connection: await chatgpt(),
        ...(!options.nativeRecipes
          ? {
              fallback: {
                ownerId: context.principal.userId,
                connectionKey: `chatgpt:${JSON.stringify(await (await chatgpt()).models())}:${await (await ready()).state.engineGeneration(context.principal.tenantId, context.principal.userId)}`,
                store: (await ready()).state.fallbackStore(
                  context.principal.tenantId,
                ),
              },
            }
          : {}),
        toolNamespace: { name: 'smrt_app', description: 'Work with this app' },
        settingsHref: '/settings',
      };
    },
    ...(options.assistant?.ai
      ? { api: options.assistant.ai }
      : options.nativeRecipes
        ? {
            api: async (context: AssistantRequestContext) => {
              const route = await verifyNativeTextRoute(context);
              if (route.managed)
                return managedAI(context, route, await recordTools(context));
              if (!route.api) throw unavailableNativeSelection();
              const ai = await route.api.connect();
              return localTurns.has(context.event.request)
                ? plainAmountsAI(ai, savedFor(context))
                : ai;
            },
          }
        : {
            api: async (context: AssistantRequestContext) => {
              const ai = await chosenAssistantAI(context);
              return localTurns.has(context.event.request)
                ? plainAmountsAI(ai, savedFor(context))
                : ai;
            },
          }),
    cli: (tool, context) => {
      // Protected models are safe here: unless the owner turned protection off,
      // the assistant has no tools of its own, only the ones this app offers it
      // over MCP, each checked against the owner's permissions.
      return createAgentCliTurnDriver({
        tool,
        bind: async (turn) => {
          if (options.nativeRecipes && !options.assistant?.ai)
            await verifyNativeTextRoute(context);
          const host = await ready();
          if (
            !(await isOwner(
              context.principal.tenantId,
              context.principal.userId,
            ))
          )
            throw new Error('Owner required');
          const local = await runtime.localRuntime();
          const holder = `assistant-${randomUUID()}`;
          const listeners = new Set<
            Parameters<AgentCliChatBinding['approvals']['subscribe']>[0]
          >();
          let tokenHash: string | undefined;
          const models = await manifest(
            context.principal.tenantId,
            context.principal.userId,
            [...(turn.permissions ?? [])],
          );
          const names = new Map([
            ...models
              .filter((t) => turn.tools.some((v) => v.slug === t.slug))
              .map((t) => [t.functionName!, t.slug] as const),
            ...turn.extraTools.map(
              (t) => [t.aiTool.function.name, t.slug] as const,
            ),
          ]);
          // The key must act in this turn's workspace, whichever one it is.
          const session = {
            userId: context.principal.userId,
            tenantId: context.principal.tenantId,
          };
          const store = local.mcpTokens && {
            issue: (input: Parameters<typeof local.mcpTokens.issue>[0]) =>
              local.mcpTokens!.issue(input, session),
            revokeHolder: local.mcpTokens.revokeHolder,
          };
          const offered = [...new Set(names.values())];
          const credentials = tokenCredentials(async () => store, {
            holder,
            scopes: [
              // Mint only tools actually offered by this MCP bridge, not the
              // larger API permission catalog (which can exceed the token
              // bound), and what those tools need on the records they link.
              // A stock or record lookup reads through the lists behind it.
              ...new Set([
                ...offered,
                ...(await linkedPermissionsOf(
                  models.filter((tool) => offered.includes(tool.slug)),
                )),
                ...(await lookupPermissions({
                  userId: context.principal.userId,
                  tenantId: context.principal.tenantId,
                  permissions: [...(turn.permissions ?? [])],
                })),
              ]),
            ].filter((s) => !turn.permissions || turn.permissions.includes(s)),
            label: 'Assistant turn',
          });
          return {
            protection:
              (await host.assistantSettings.read()).settings.protectLocalCli !==
              false,
            mcpUrl: new URL('/mcp', context.event.url).href,
            ...(workflowSteps.get(context.event.request)
              ? {
                  outputSchema: workflowSteps.get(context.event.request)!
                    .schema,
                }
              : {}),
            ...(!options.nativeRecipes &&
            turn.selection?.model &&
            nextEngineModel({ engine: tool, model: turn.selection.model })
              ? {
                  fallback: {
                    ownerId: context.principal.userId,
                    connectionKey: await modelConnectionKey(
                      context.principal.tenantId,
                      context.principal.userId,
                    ),
                    // One step down the engine's tier binding order.
                    nextModel: nextEngineModel({
                      engine: tool,
                      model: turn.selection.model,
                    })!,
                    store: host.state.fallbackStore(context.principal.tenantId),
                  },
                }
              : {}),
            limits: {
              turnTimeoutMs: turnBudget(context).callTimeoutMs!,
              toolResultChars: toolResultChars(context),
            },
            canonicalToolName: (name) => names.get(name),
            describeTool: (name, args, outcome) => {
              const model = models.find((entry) => entry.slug === name);
              return describePublicAssistantTool(
                model?.functionName
                  ? `${model.functionName.slice(0, -(wireName(model.action).length + 1))}.${model.action}`
                  : name,
                args,
                outcome,
              );
            },
            allowTool: (name) => names.has(name),
            approvals: {
              subscribe: (listener) => {
                listeners.add(listener);
                let disposed = false;
                let polling = false;
                const poll = async () => {
                  if (disposed || polling) return;
                  polling = true;
                  try {
                    const records = await host.authority.list(
                      {
                        id: context.principal.userId,
                        tenantId: context.principal.tenantId,
                      },
                      false,
                    );
                    for (const record of records)
                      if (
                        !disposed &&
                        record.requestedBy === context.principal.userId &&
                        record.context.cliTurnId === holder &&
                        record.context.threadId === turn.thread?.id &&
                        record.status !== 'pending'
                      )
                        listener({
                          id: record.id,
                          status:
                            record.status === 'succeeded'
                              ? 'approved'
                              : record.status === 'expired'
                                ? 'timeout'
                                : record.status === 'executing'
                                  ? 'pending'
                                  : record.status,
                        });
                  } catch {
                    /* get() fails closed when the observer cannot read. */
                  } finally {
                    polling = false;
                  }
                };
                const timer = setInterval(() => {
                  void poll();
                }, 100);
                return () => {
                  disposed = true;
                  listeners.delete(listener);
                  clearInterval(timer);
                };
              },
              get: async (id) => {
                const record = await host.authority.get(
                  context.principal.tenantId,
                  id,
                );
                return record &&
                  record.requestedBy === context.principal.userId &&
                  record.context.cliTurnId === holder &&
                  record.context.threadId === turn.thread?.id
                  ? {
                      id,
                      status:
                        record.status === 'succeeded'
                          ? 'approved'
                          : record.status === 'executing'
                            ? 'pending'
                            : record.status === 'expired'
                              ? 'timeout'
                              : record.status,
                      summary: record.summary,
                      preview: null,
                    }
                  : null;
              },
            },
            deps: {
              locate: (selected) => locateCli(selected, cli.agentCliDeps()),
              stateDir: async () => local.paths.root,
              baseEnv: cli.agentCliDeps().env,
              credentials: {
                mint: async (pass) => {
                  const token = await credentials.mint(pass);
                  const verified = await runtime.verifyLocalMcpToken(token);
                  if (
                    verified?.id !== context.principal.userId ||
                    verified.tenantId !== context.principal.tenantId
                  ) {
                    await credentials.revoke();
                    throw new Error(
                      'The local credential does not match this turn',
                    );
                  }
                  tokenHash = digest(token);
                  turns.set(tokenHash, {
                    context,
                    turn,
                    id: holder,
                    toolCalls: 0,
                    startedAt: Date.now(),
                    approvalRequired: (id) => {
                      for (const listener of listeners)
                        listener({ id, status: 'pending' });
                    },
                  });
                  return token;
                },
                revoke: async () => {
                  if (tokenHash) turns.delete(tokenHash);
                  await credentials.revoke();
                },
              },
            },
          };
        },
      });
    },
  });
  const assistantRoutes = mountAssistantRoutes({
    runtime,
    resolvePrincipal: (event) => {
      const principal = resolveAssistantPrincipalFromLocals(event.locals);
      return principal
        ? {
            ...principal,
            permissions: [
              ...((event.locals as SmrtRuntimeLocals).permissions ?? []),
            ],
          }
        : null;
    },
    ...adapters,
    resolveSelection,
    assistantSettings: async (context) => {
      const { settings } = await (await ready()).assistantSettings.read();
      return answersOnly(context)
        ? { ...settings, escalateToWorkflow: false }
        : settings;
    },
    turnBudget: (context) => turnBudget(context),
    maxTurnTokens: (context) =>
      workflowSteps.get(context.event.request)?.limits.maxTurnTokens,
    maxTurnMs: (context) =>
      workflowSteps.get(context.event.request)?.limits.maxTurnMs,
    replySchema: (context) => workflowSteps.get(context.event.request)?.schema,
    toolResultChars: (context) => toolResultChars(context),
    maxTokens: (context) =>
      workflowSteps.has(context.event.request)
        ? workflowBudget.maxTokens
        : ASSISTANT_TURN_LIMITS.maxTokens,
    // A workflow step's turn runs as a child run of the workflow run, under
    // the step's registered prompt.
    internalTurn: (context) => {
      const step = workflowSteps.get(context.event.request);
      return step ? { userMessage: step.content, step: step.step } : undefined;
    },
    // Onboarding asks for a change straight away: a workflow run, before any
    // model call. A workflow step itself never defers.
    deferWorkflowTurn: async (context) =>
      !localTurns.has(context.event.request) &&
      !answersOnly(context) &&
      !workflowSteps.has(context.event.request) &&
      (await onboardingActive(context)),
    onWorkflowEscalation: async (context, input) => {
      const original =
        input.userMessage ??
        [...(input.history ?? [])]
          .reverse()
          .find((message) => message.role === 'user')?.content;
      if (!input.thread?.id || typeof original !== 'string' || !original.trim())
        throw new Error(
          'Workflow runs require a saved thread and user request',
        );
      const host = await ready();
      const state = await host.workflowRuns
        .forOwner(context.principal.userId, context.principal.tenantId)
        .start({
          threadId: String(input.thread.id),
          content: original,
          execution: await workflowExecution(context),
          fixedSteps: Object.hasOwn(options.workflowBudget ?? {}, 'steps'),
          permissions: [...(context.principal.permissions ?? [])],
        });
      return { runId: state.id, message: 'Thinking this through' };
    },
    workflowTools: COOKBOOK_TOOL_NAMES.filter((name) =>
      /^(recipes\.(enable|disable|configure)|cookbook\.apply|app\.(add|remove|rename|hide))/.test(
        name,
      ),
    ),
    allowedTools: async (context) => {
      if (answersOnly(context)) return [];
      const records = await recordTools(context);
      return records
        ? [
            ...new Set(
              [...records.manifest, ...records.extra, ...records.behind].map(
                ({ slug }) => slug,
              ),
            ),
          ]
        : allowed(context);
    },
    tools: async (context) =>
      answersOnly(context)
        ? []
        : ((await recordTools(context))?.manifest ??
          manifest(
            context.principal.tenantId,
            context.principal.userId,
            context.principal.permissions ??
              (context.event.locals as SmrtRuntimeLocals).permissions,
          )),
    extraTools: async (context) =>
      answersOnly(context)
        ? []
        : ((await recordTools(context))?.extra ?? extra(context)),
    approvalContinuations: async () => (await ready()).continuations,
    approvalTtlMs: APPROVAL_LIFETIME_MS,
    withheldReplies: async (context, _threadId, messages) => {
      const { request } = context.event;
      const used = messages.map((message) => {
        const ids = message.getMetadata().usedDocuments;
        return {
          id: String(message.id),
          documents: Array.isArray(ids) ? ids.map(String) : [],
        };
      });
      if (!leavesComputer(request)) {
        // An answer built on an earlier one carries what that one used.
        for (const { documents: ids } of used) noteDocuments(request, ids);
        return new Set();
      }
      if (!used.some((entry) => entry.documents.length)) return new Set();
      const shared = await documents.sharedIds({
        tenantId: context.principal.tenantId,
        userId: context.principal.userId,
      });
      return new Set(
        used
          .filter((entry) => entry.documents.some((id) => !shared.has(id)))
          .map(({ id }) => id),
      );
    },
    // These tools hold in their own canonical service; never create a second chat hold.
    approvalPolicy: async (context) => {
      const records = await recordTools(context);
      return {
        replaces: (tool, args) =>
          replacedValues(
            {
              tenantId: context.principal.tenantId,
              userId: context.principal.userId,
              permissions: [
                ...(context.principal.permissions ??
                  (context.event.locals as SmrtRuntimeLocals).permissions),
              ],
            },
            tool,
            args,
          ),
        allowRemovalsInChat:
          (!records || records.direct === 'online') &&
          (await (await ready()).assistantSettings.read()).settings
            .requireRemovalApproval === false,
        tools: {
          ...Object.fromEntries(
            COOKBOOK_TOOL_NAMES.map((name) => [name, false]),
          ),
          ...Object.fromEntries(
            (recipeSurfaces?.setupSlugs() ?? []).map((slug) => [slug, true]),
          ),
          ...records?.holds,
        },
        ...(records
          ? {
              ...(records.direct === 'none'
                ? { operations: { create: true, update: true, delete: true } }
                : {}),
              // A model here can make up an id or shorten a date, so what it
              // changes directly is checked like what the owner is asked.
              checkUnheld: (tool) =>
                'action' in tool
                  ? tool.action !== 'read'
                  : recipeOperations.has(tool),
              check: async (call) => {
                const { tool } = call;
                const locals = {
                  user: { id: context.principal.userId },
                  tenantId: context.principal.tenantId,
                  principalKind: 'human',
                  permissions: [...(call.permissions ?? [])],
                };
                // A new record has no id to look up.
                const own =
                  'action' in tool && tool.action !== 'create'
                    ? (tool.qualifiedName ?? tool.className)
                    : undefined;
                if (own && !(typeof call.args.id === 'string' && call.args.id))
                  throw new OperationError(
                    'invalid',
                    'Give the id of the record to change. Look it up by name with a tool first.',
                  );
                const problem = await changeProblem(
                  call.args,
                  recipeSurfaces?.referenceModels() ?? [],
                  async (model, ids) => {
                    if (model !== own)
                      return (
                        (await recipeSurfaces?.findRecords(
                          model,
                          ids,
                          locals,
                        )) ?? null
                      );
                    // Any list, the owner's own included.
                    const found = await Promise.all(
                      ids.map(
                        async (id) =>
                          RecordId.test(id) &&
                          (await savedRecord(locals.tenantId, model, id)),
                      ),
                    );
                    return new Set(ids.filter((_, index) => found[index]));
                  },
                  'action' in tool
                    ? {
                        model: own,
                        update: tool.action === 'update',
                        links: await linkFields(
                          tool.qualifiedName ?? tool.className,
                        ),
                      }
                    : { schema: recipeOperations.get(tool) },
                );
                if (problem) throw new OperationError('invalid', problem);
              },
            }
          : {}),
      };
    },
    ...options.assistant,
    toolPresentation: 'generic',
    publicTurnErrors: [...BUILT_IN_ERRORS, LOCAL_TOO_LONG],
    approvalRevision,
    presentApproval,
    describeTool: describePublicAssistantTool,
    systemPrompt: async (context) => {
      if (await recordTools(context)) {
        const now = new Date();
        const two = (value: number) => String(value).padStart(2, '0');
        const { tenantId } = context.principal;
        return localRecordsPrompt(
          `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`,
          {
            now: `${now.toISOString().slice(0, 19)}Z`,
            currency: await usualCurrency(context),
            lists: (await recordTools(context))?.extra.some(
              ({ slug }) => slug === LISTS_CHANGE,
            ),
            recipes: (await recordTools(context))?.extra.some(
              ({ slug }) => slug === 'recipes.enable',
            ),
            recordingOff: await recipeSurfaces?.stockLevelsWaiting(tenantId),
            direct: (await directFor(context)) !== 'none',
            help: (await recordTools(context))?.extra.some(
              ({ slug }) => slug === HELP_PERMISSION,
            ),
          },
        );
      }
      if (answersOnly(context))
        return 'Help the owner with general questions. This on-device model has no app tools or access to records. Do not claim to read or change app data. The owner can use the app directly or choose another AI to run workflows.';
      const base = options.assistant?.systemPrompt;
      const prompt =
        typeof base === 'function'
          ? await base(context)
          : (base ??
            "Help the owner work with their business records and installed recipes. Use only the provided tools and their inline inputs. Base current business figures on successful, permitted reads. If the data is unavailable, explain the limit and point to its page when you know where it is. Claim an operation only when it is offered for that list. When deletion is absent, explain the available update or custom actions from that list's tool schemas instead; never invent a delete operation or require the person to manage internal identity records.");
      // A workflow step's registered prompt follows this text (chat adds it).
      return help &&
        !workflowSteps.has(context.event.request) &&
        context.principal.permissions?.includes(HELP_PERMISSION)
        ? `${prompt}\n${helpInstruction(process.env.SMRT_APP_SHELL_NAME?.trim() || undefined)}`
        : prompt;
    },
    formatAssistantReply: (content, context) => {
      const read = documentsRead.get(context.event.request);
      if (!workflowSteps.has(context.event.request))
        return {
          content,
          ...(read?.size ? { metadata: { usedDocuments: [...read] } } : {}),
        };
      let output: unknown;
      try {
        output = JSON.parse(content);
      } catch {
        output = content;
      }
      return {
        content: 'I’m checking the requested changes.',
        metadata: { workflowOutput: output },
      };
    },
  });

  /**
   * `400 revision_required` when an owner's decision names no `expectedRevision`
   * and `409 stale_revision` when it names one that is not the approval's
   * current one. Only a same-origin owner session is told anything: every other caller falls through to the assistant route's own
   * authentication, origin and ownership refusals, unchanged. The request body
   * is read from a clone, so the route still reads its own.
   */
  const staleApprovalRevision = async (
    event: Parameters<typeof assistantRoutes.handle>[0],
    approvalId: string,
  ): Promise<Response | null> => {
    const origin = event.request.headers.get('origin');
    if (origin && origin !== event.url.origin) return null;
    let principal: ReturnType<typeof resolveAssistantPrincipalFromLocals>;
    try {
      principal = resolveAssistantPrincipalFromLocals(event.locals);
    } catch {
      return null;
    }
    if (!principal || !(await isOwner(principal.tenantId, principal.userId)))
      return null;
    // An owner's decision that cannot be read for its revision is refused:
    // it never falls through without the revision check.
    const tooLarge = () =>
      json(
        {
          code: 'payload_too_large',
          error: 'This request is too large to decide.',
        },
        413,
      );
    if (Number(event.request.headers.get('content-length')) > 64 * 1024)
      return tooLarge();
    let expected: unknown;
    try {
      const text = await event.request.clone().text();
      if (text.length > 64 * 1024) return tooLarge();
      const body: unknown = JSON.parse(text);
      expected =
        body && typeof body === 'object'
          ? (body as Record<string, unknown>).expectedRevision
          : undefined;
    } catch {
      return json(
        {
          code: 'invalid_json',
          error: 'This request could not be read. Review it again.',
        },
        400,
      );
    }
    // The owner's own session always names what it was shown.
    if (expected === undefined)
      return json(
        {
          code: 'revision_required',
          error: 'Review this request again before deciding.',
        },
        400,
      );
    const record = await (await ready()).authority.get(
      principal.tenantId,
      approvalId,
    );
    if (!record) return null;
    if (typeof expected === 'string' && expected === approvalRevision(record))
      return null;
    return json(
      {
        code: 'stale_revision',
        error: 'This request changed or was already decided. Review it again.',
      },
      409,
    );
  };

  const assistantHandler = async (
    event: Parameters<typeof assistantRoutes.handle>[0],
  ) => {
    const path = event.params?.path ?? '';
    if (!path.startsWith('runs')) {
      const decision = /^approvals\/([^/]+)\/decide$/.exec(path);
      // A decision that names what the owner saw (the /approvals page always
      // does) is refused, and nothing changes, when that has since changed.
      if (decision && event.request.method === 'POST') {
        const stale = await staleApprovalRevision(event, decision[1]);
        if (stale) return stale;
      }
      const response = await assistantRoutes.handle(event);
      const actor = resolveAssistantPrincipalFromLocals(event.locals);
      if (response.ok && decision && event.request.method === 'POST' && actor) {
        const host = await ready();
        const record = await host.authority.get(actor.tenantId, decision[1]);
        const action = record?.context.workflowAction as
          | { runId?: unknown }
          | undefined;
        if (record && typeof action?.runId === 'string') {
          // The native decision is already durable. Carry it into the run
          // (an approval re-runs the step's check, which replays the held
          // action once); a status read retries after a transient conflict.
          try {
            await host.workflowRuns
              .forOwner(record.requestedBy, record.tenantId)
              .settleHold(action.runId, record);
          } catch {
            /* durable hold/outcome remains available */
          }
        }
      }
      return response;
    }
    const p = resolveAssistantPrincipalFromLocals(event.locals);
    if (!p || !(await isOwner(p.tenantId, p.userId)))
      return json({ code: 'not_allowed' }, 403);
    const runs = (await ready()).workflowRuns.forOwner(p.userId, p.tenantId);
    try {
      if (path === 'runs' && event.request.method === 'GET') {
        const threadId = event.url.searchParams.get('threadId');
        let state = threadId ? await runs.latest(threadId) : null;
        const pending =
          state && readWorkflowInput(state.input).pendingApprovalId;
        if (state?.status === 'waiting-approval' && pending) {
          const record = await (await ready()).authority.get(
            p.tenantId,
            pending,
          );
          if (record?.requestedBy === p.userId) {
            try {
              state = await runs.settleHold(state.id, record);
            } catch {
              /* retry on next status read */
            }
          }
        }
        return json({
          run: state ? await runs.present(state) : null,
        });
      }
      if (path === 'runs' && event.request.method === 'POST') {
        if (event.request.headers.get('origin') !== event.url.origin)
          return json({ code: 'invalid_origin' }, 403);
        if (
          !/^application\/json\b/i.test(
            event.request.headers.get('content-type') ?? '',
          )
        )
          return json({ code: 'invalid_workflow_request' }, 415);
        // Chat's bounded JSON reader is private; keep this route's small bound
        // at its own request boundary rather than buffering an unbounded body.
        const maxBytes = 128 * 1024;
        if (Number(event.request.headers.get('content-length')) > maxBytes)
          return json({ code: 'payload_too_large' }, 413);
        const reader = event.request.body?.getReader();
        const decoder = new TextDecoder();
        let size = 0;
        let text = '';
        if (reader)
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > maxBytes) {
              await reader.cancel();
              return json({ code: 'payload_too_large' }, 413);
            }
            text += decoder.decode(value, { stream: true });
          }
        let body: Record<string, unknown> | null = null;
        try {
          const parsed: unknown = JSON.parse(text + decoder.decode());
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
            body = parsed as Record<string, unknown>;
        } catch {
          return json({ code: 'invalid_workflow_request' }, 400);
        }
        if (
          !body ||
          typeof body !== 'object' ||
          Array.isArray(body) ||
          Object.keys(body).some(
            (key) => key !== 'threadId' && key !== 'content',
          ) ||
          typeof body.threadId !== 'string' ||
          !body.threadId ||
          body.threadId.length > 200 ||
          typeof body.content !== 'string' ||
          !body.content.trim() ||
          body.content.length > 32_000
        )
          return json({ code: 'invalid_workflow_request' }, 400);
        // Reuse chat's own session/thread ownership boundary before admission.
        const thread = await assistantRoutes.GET({
          ...event,
          request: new Request(event.request.url, {
            method: 'GET',
            headers: event.request.headers,
          }),
          params: {
            ...event.params,
            path: `threads/${encodeURIComponent(body.threadId)}/messages`,
          },
        });
        if (!thread.ok) return thread;
        const state = await runs.start({
          threadId: body.threadId,
          content: body.content,
          execution: await workflowExecution({
            event,
            principal: p,
          } as AssistantRequestContext),
          fixedSteps: Object.hasOwn(options.workflowBudget ?? {}, 'steps'),
          permissions: [
            ...(p.permissions ??
              (event.locals as SmrtRuntimeLocals).permissions ??
              []),
          ],
        });
        return json({ run: await runs.present(state) }, 202);
      }
      const match = /^runs\/([^/]+)\/(stop|resume)$/.exec(path);
      if (!match || event.request.method !== 'POST')
        return json({ code: 'not_found' }, 404);
      if (event.request.headers.get('origin') !== event.url.origin)
        return json({ code: 'invalid_origin' }, 403);
      // Explicit Resume adopts the workflow definition's allowances, without
      // resetting usage or changing the run's pinned engine, model or steps;
      // a run whose worker died is recovered instead.
      const state =
        match[2] === 'stop'
          ? await runs.stop(match[1])
          : await runs.resume(match[1], {
              maxTokens: workflowBudget.maxRunTokens,
              maxDurationMs: workflowBudget.runTimeoutMs,
            });
      return json({ run: await runs.present(state) });
    } catch (cause) {
      if (
        cause instanceof AssistantRouteError &&
        cause.code === 'managed_workflow_unsupported'
      )
        return json({ code: cause.code, message: cause.message }, cause.status);
      return json({ code: 'workflow_run_unavailable' }, 409);
    }
  };
  const assistant = { ...assistantRoutes, handle: assistantHandler };
  assistant.GET = assistantHandler;
  assistant.POST = assistantHandler;

  const handle: Handle = (input) => {
    // Serve the browser's conventional icon request through the shipped icon.
    if (input.event.url.pathname === '/favicon.ico')
      return Promise.resolve(
        new Response(null, {
          status: 308,
          headers: {
            location: '/favicon.svg',
            'cache-control': 'public, max-age=86400',
          },
        }),
      );
    return runtime.handle({
      ...input,
      resolve: async (event, resolveOptions) => {
        origin = event.url.origin;
        const locals = event.locals as SmrtRuntimeLocals;
        if (
          /^\/api\/inference\/(history|compare|transcripts)$/.test(
            event.url.pathname,
          )
        ) {
          const session = requireSettingsSession(locals);
          if (
            event.url.pathname.endsWith('/transcripts') &&
            event.request.method === 'GET'
          ) {
            if (!session.can('inference.customize'))
              return json({ error: 'Not allowed' }, 403);
            return inferenceTranscriptResponse(
              await runtime.database(),
              session,
              session.userId,
              event.request,
            );
          }
          return inferenceHistoryResponse(
            inferenceSettings,
            session,
            event.request,
          );
        }
        if (locals.tenantId) {
          await prepare(locals.tenantId);
          const definition = publishedDefinitions
            .get(locals.tenantId)
            ?.find(
              (d) =>
                event.url.pathname === `/api/${d.name}` ||
                event.url.pathname.startsWith(`/api/${d.name}/`),
            );
          if (definition && locals.user?.id)
            return new APIGenerator(
              {
                basePath: '/api',
                // The session hook verified this principal. Its tenant is the
                // one every operation of this request runs in, and each
                // operation needs the list's own permission, as on the
                // packaged routes.
                resolvePrincipal: () => apiPrincipalFromLocals(locals),
              },
              {
                tenantId: locals.tenantId,
                user: { id: locals.user.id },
                permissions: locals.permissions,
                db: runtime.databaseConfig(),
              },
            ).generateHandler()(event.request);
        }
        return input.resolve(event, resolveOptions);
      },
    });
  };
  const session = createSessionLayoutLoad();
  const assistantToolCatalog = async (actor: {
    id: string;
    tenantId: string;
  }): Promise<NonNullable<PluginModeState['tools']>> =>
    runtime.runAsPrincipal(actor, async (bound) => {
      const host = await prepare(actor.tenantId);
      const scopes = [...(bound?.scopes ?? [])];
      const context = {
        principal: {
          userId: actor.id,
          tenantId: actor.tenantId,
          permissions: scopes,
        },
      };
      const shell = buildCookbookShell({
        cookbook: host.state.engineFor(actor)!.cookbook(),
        catalog: host.catalog,
      });
      const nativeDefinitions = new Map(
        (
          await host.service.list({
            surface: 'assistant',
            tenantId: actor.tenantId,
            userId: actor.id,
          })
        ).map((tool) => [tool.name as string, tool.annotations]),
      );
      return [
        ...(await manifest(actor.tenantId, actor.id, scopes)).map((tool) => ({
          definition: manifestToolToAITool(tool, actor.tenantId).function,
          source: 'model' as const,
          annotations: {
            readOnlyHint: tool.action === 'read',
            destructiveHint: requiresOwnerApproval(tool, {}),
            idempotentHint: tool.action === 'read',
            openWorldHint: false as const,
          },
          model: tool.qualifiedName ?? tool.className,
          operation: tool.action,
          recipe:
            [...shell.entries.values()].find(
              (entry) =>
                ObjectRegistry.getClass(entry.model.id)?.qualifiedName ===
                ObjectRegistry.getClass(tool.qualifiedName ?? tool.className)
                  ?.qualifiedName,
            )?.recipeId ?? undefined,
        })),
        ...(await extra(context))
          .filter(
            // Each list behind a lookup checks its own permission.
            (tool) => scopes.includes(tool.slug) || isRecordTool(tool.slug),
          )
          .map((tool) => ({
            definition: tool.aiTool.function,
            annotations:
              nativeDefinitions.get(tool.slug) ??
              (readOnlyExtras.has(tool)
                ? {
                    readOnlyHint: true,
                    destructiveHint: false,
                    idempotentHint: true,
                    openWorldHint: false as const,
                  }
                : undefined),
            source:
              tool.slug === 'app.approvals'
                ? ('lifecycle' as const)
                : tool.slug.startsWith('app.')
                  ? ('app' as const)
                  : ('recipe' as const),
          })),
      ];
    });
  const pluginMode = createPluginMode({
    runtime,
    sourceRoot: options.root ?? process.cwd(),
    name: options.application ?? 'smrt-app',
    state: async () => (await ready()).state,
    tools: assistantToolCatalog,
    authorize: async (event) => {
      const p = resolveAssistantPrincipalFromLocals(event.locals);
      if (!p) return null;
      const local = await runtime.localRuntime();
      const token = event.cookies.get(runtime.sessionCookie.name);
      const restored = token ? await local.restoreSession(token) : null;
      if (
        !restored ||
        restored.user.id !== p.userId ||
        restored.tenantId !== p.tenantId ||
        restored.parent ||
        restored.permissionCeiling !== null ||
        !['local-bootstrap', 'password', 'passkey'].includes(
          restored.authMethod ?? '',
        )
      )
        return null;
      if (
        !(await local.mcpTokens?.isOwnerSession?.({
          userId: p.userId,
          tenantId: p.tenantId,
        }))
      )
        return null;
      return {
        id: p.userId,
        tenantId: p.tenantId,
        managesConnections:
          (await local.mcpTokens?.isInstallationTenantOwnerSession?.({
            userId: p.userId,
            tenantId: p.tenantId,
          })) === true,
      };
    },
  });
  function projectCookbookApp(
    host: Awaited<ReturnType<typeof initialize>>,
    document: Cookbook,
    visible: ReturnType<typeof filterRuntimeCookbookSnapshot> | undefined,
    tenantId: string | null | undefined,
  ): CookbookAppData {
    return projectCookbookCollections(
      {
        cookbook: {
          ...document,
          recipes: visible?.recipes.map((recipe) => recipe.id) ?? [],
          features: visible?.features ?? [],
        },
        catalog: host.catalog,
        warnings: [],
      },
      host.compiledCollections(),
      tenantId ? (publishedDefinitions.get(tenantId) ?? []) : [],
    );
  }

  async function load(event: Parameters<typeof session>[0]): Promise<
    Awaited<ReturnType<typeof session>> & {
      assistantToolCatalog: NonNullable<PluginModeState['tools']>;
      dynamicDefinitions: AppModelSnapshot['webDefinitions'];
      enabledModels: string[];
      readOnlyModels: string[];
      cookbookApp: CookbookAppData;
      compositionConfigured: boolean;
      onboarding: OnboardingState | null;
      assistantIntroduction:
        | {
            lists: string[];
            actions: string[];
            configured: boolean;
            /** An AI without the app's tools: it answers and changes nothing. */
            textOnly?: boolean;
            /** Works with records, lists and fields, but not recipes or workflows. */
          }
        | undefined;
      embed: boolean;
    }
  > {
    const data = await session(event);
    const host = await ready();
    const tenantId = (event.locals as SmrtRuntimeLocals).tenantId;
    const engine = tenantId ? host.state.engineFor({ tenantId }) : undefined;
    const snapshot = engine?.snapshot();
    const composition = engine?.cookbook() ?? host.cookbook;
    const visible = snapshot
      ? filterRuntimeCookbookSnapshot(snapshot, host.catalog, { tenantId })
      : undefined;
    const p = resolveAssistantPrincipalFromLocals(event.locals);
    const onboarding =
      p && host.onboarding
        ? await host.onboarding.load(event as RequestEvent)
        : null;
    const connectStatus = p
      ? await connectionStatus(event as RequestEvent, true)
      : null;
    const connection = connectStatus?.ok ? await connectStatus.json() : null;
    const managed = connection?.managedModelActive === true;
    // This Mac's built-in AI answers only; a downloaded model has the records.
    const textOnly = managed && connection.builtInModelActive === true;
    const allowedSlugs =
      p && !textOnly
        ? new Set(
            await allowed({ event, principal: p } as AssistantRequestContext),
          )
        : new Set<string>();
    const offered =
      p && !textOnly
        ? (await manifest(p.tenantId, p.userId, [...allowedSlugs])).filter(
            (t) => allowedSlugs.has(t.slug),
          )
        : [];
    const extras =
      p && !textOnly
        ? await host.service.list({
            surface: 'assistant',
            tenantId: p.tenantId,
            userId: p.userId,
          })
        : [];
    const connected = connection?.configured === true;
    const cookbookApp = projectCookbookApp(
      host,
      composition,
      visible,
      tenantId,
    );
    const introductionShell =
      !textOnly && engine && visible ? buildCookbookShell(cookbookApp) : null;
    const navigation = introductionShell
      ? applyShellLayout(
          [],
          introductionShell.navGroups,
          undefined,
          introductionShell.layout,
        )
      : null;
    return {
      assistantToolCatalog:
        p && tenantId && (await isOwner(tenantId, p.userId))
          ? await assistantToolCatalog({ id: p.userId, tenantId })
          : [],
      ...data,
      embed: p ? await host.state.embed(p.tenantId, p.userId) : false,
      onboarding,
      assistantIntroduction: p
        ? {
            lists: navigation
              ? [
                  ...navigation.nav,
                  ...navigation.groups.flatMap((group) =>
                    group.items.slice(0, 1),
                  ),
                  ...navigation.groups.flatMap((group) => group.items.slice(1)),
                ].map((item) => item.label)
              : [],
            actions: [
              ...new Set(
                offered
                  .map((t) => t.action)
                  .filter(
                    (a) =>
                      ['read', 'create', 'update', 'delete'].includes(a) &&
                      offered.every((tool) =>
                        offered.some(
                          (candidate) =>
                            candidate.collection === tool.collection &&
                            candidate.action === a,
                        ),
                      ),
                  ),
              ),
              ...(extras.some((t) => t.name === 'app.addList')
                ? ['customize']
                : []),
            ],
            configured: connected,
            // Text only: this AI is offered none of the app's tools.
            ...(textOnly ? { textOnly: true } : {}),
            ...(connection?.builtInModelActive === false
              ? { unavailable: 'built-in' as const }
              : {}),
          }
        : undefined,
      dynamicDefinitions: tenantId
        ? (publishedDefinitions.get(tenantId) ?? [])
        : [],
      enabledModels: filterRuntimeExposure(
        host.catalog.models,
        (m) => ObjectRegistry.getExposureModel(m.id),
        { surface: 'screen', tenantId },
      ).map((m) => ObjectRegistry.getClass(m.id)?.qualifiedName ?? m.id),
      readOnlyModels: [...protectedModels],
      cookbookApp,
      compositionConfigured:
        host.hostedModels !== undefined ||
        composition.recipes.length > 0 ||
        composition.features.length > 0,
    };
  }
  const connectAiBase = mountConnectAiRoutes<RequestEvent>({
    authorize: async (event) => {
      const principal = resolveAssistantPrincipalFromLocals(event.locals);
      if (
        !principal ||
        !(await isOwner(principal.tenantId, principal.userId)) ||
        !(event.locals as SmrtRuntimeLocals).permissions?.includes(
          'inference.customize',
        )
      )
        return null;
      const host = await ready();
      // Only the native workbook host exposes the compact, local model choice.
      // Refresh real owner authority before discovery and again before writes.
      const canChooseLocal = async () =>
        (await isOwner(principal.tenantId, principal.userId)) &&
        (
          await (
            await PermissionResolver.create({ db: await runtime.database() })
          ).resolvePermissions(principal.userId, principal.tenantId)
        ).permissions.has('inference.customize');
      const settingsSession = {
        tenantId: principal.tenantId,
        userId: principal.userId,
        can: (permission: string) => permission === 'inference.customize',
      };
      const discoverOllama = async () =>
        cookbookOllamaModels(
          (await inferenceSettings.discoverModels(settingsSession)).discovered,
        );
      const selectLocal = async (localRevision: string) => {
        if (localRevision !== (await localChoiceRevision(principal)))
          return false;
        await host.state.select(
          principal.tenantId,
          principal.userId,
          'api',
          localRevision,
        );
        await freeUnchosenModel(principal.tenantId, principal.userId);
        return localRevision === (await localChoiceRevision(principal));
      };
      return {
        engine: async () => {
          if (options.nativeRecipes && !options.assistant?.ai) {
            const binding = await nativeEngine(principal);
            return binding?.managedTarget ? null : (binding?.engine ?? null);
          }
          const binding = await readCookbookEngineBinding(
            await runtime.database(),
            principal.tenantId,
            principal.userId,
          );
          if (binding.localRevision) {
            const revision = await localChoiceRevision(principal);
            if (binding.localRevision !== revision) return null;
          }
          return binding.engine;
        },
        select: async (engine) => {
          await host.state.select(principal.tenantId, principal.userId, engine);
          await freeUnchosenModel(principal.tenantId, principal.userId);
        },
        selection: () =>
          host.state.selection(principal.tenantId, principal.userId),
        stopped: async () =>
          (
            await readCookbookEngineBinding(
              await runtime.database(),
              principal.tenantId,
              principal.userId,
            )
          ).stopped === true,
        // The owner's own browser session only, never a token.
        stop: async (selection) => {
          if (
            typeof (event.locals as SmrtRuntimeLocals).sessionId !== 'string' ||
            event.request.headers.has('authorization') ||
            !(await currentModelOwner(principal))
          )
            return 'denied';
          if (
            !(await host.state.stop(
              principal.tenantId,
              principal.userId,
              selection,
            ))
          )
            return 'changed';
          await freeUnchosenModel(principal.tenantId, principal.userId);
          return 'stopped';
        },
        selectLocal,
        ...(workbookImport && !options.assistant?.ai
          ? {
              localServers: async () => {
                if (!(await canChooseLocal()))
                  throw new Error('Owner session required');
                const models = await discoverOllama();
                const binding = await readCookbookEngineBinding(
                  await runtime.database(),
                  principal.tenantId,
                  principal.userId,
                );
                const revision = await localChoiceRevision(principal);
                const { choices } = await readInferenceDefaults();
                const active =
                  binding.engine === 'api' &&
                  !!revision &&
                  binding.localRevision === revision &&
                  choices.mode === 'local' &&
                  choices.provider === 'ollama' &&
                  models.includes(choices.model ?? '');
                return {
                  servers: [
                    {
                      id: 'ollama',
                      label: 'Ollama',
                      address: COOKBOOK_OLLAMA_URL,
                      available: models.length > 0,
                    },
                  ],
                  active: active ? 'ollama' : null,
                };
              },
              useLocalServer: async (id: string) => {
                if (id !== 'ollama') return 'unknown' as const;
                if (!(await canChooseLocal())) return 'denied' as const;
                const models = await discoverOllama();
                if (!(await canChooseLocal())) return 'denied' as const;
                const { choices } = await readInferenceDefaults();
                // Preserve an explicit Ollama model. Once selected, a missing model
                // must be repaired by the owner rather than substituted silently.
                const model =
                  choices.mode === 'local' &&
                  choices.provider === 'ollama' &&
                  choices.model
                    ? choices.model
                    : models[0];
                if (!model || !models.includes(model))
                  return 'unavailable' as const;
                const saved = await inferenceSettings.saveDefaults(
                  settingsSession,
                  {
                    mode: 'local',
                    provider: 'ollama',
                    baseUrl: COOKBOOK_OLLAMA_URL,
                    model,
                    ...(choices.defaultTier
                      ? { defaultTier: choices.defaultTier }
                      : {}),
                  },
                );
                if (!saved.ok)
                  return saved.status === 403
                    ? ('denied' as const)
                    : ('changed' as const);
                const { selection, revision } =
                  await resolveLocalChoice(principal);
                if (!(await canChooseLocal())) return 'denied' as const;
                if (
                  !revision ||
                  selection?.mode !== 'local' ||
                  selection.target?.model !== model ||
                  selection.target.baseUrl !== COOKBOOK_OLLAMA_URL ||
                  !(await selectLocal(revision))
                )
                  return 'changed' as const;
                return 'selected' as const;
              },
            }
          : {}),
        cli: {
          ...cli,
          cliStatus: async (tool, statusOptions) =>
            runtime.runAsPrincipal(
              { id: principal.userId, tenantId: principal.tenantId },
              async () =>
                cli.cliStatus(tool, {
                  ...statusOptions,
                  protection:
                    (await host.assistantSettings.read()).settings
                      .protectLocalCli !== false,
                }),
            ),
        },
        chatgpt: await chatgpt(),
        apiStatus: async () => {
          if (options.assistant?.ai) return apiStatus({ event, principal });
          const before = await localChoiceRevision(principal);
          const status = await allowUnselectedApiProbe.run(true, () =>
            apiStatus({ event, principal }),
          );
          if (!status.configured) return status;
          const current = await localChoiceRevision(principal);
          if (before !== current) return { configured: false };
          return current
            ? {
                ...status,
                localProvider: 'ollama' as const,
                localRevision: current,
              }
            : status;
        },
      };
    },
  });
  const connectionStatus = async (
    event: RequestEvent,
    glance = false,
  ): Promise<Response> => {
    // A page drawn in answer to a form is still only reading the status. The
    // route itself answers GET alone, so asking it with that POST would report
    // a connected AI as missing.
    const response = await connectAiBase.GET(
      glance && event.request.method !== 'GET' ? asPageRead(event) : event,
    );
    if (!response.ok || !options.nativeRecipes || options.assistant?.ai)
      return response;
    try {
      const principal = resolveAssistantPrincipalFromLocals(event.locals);
      if (!principal) return response;
      const binding = await nativeEngine(principal);
      if (!binding?.managedTarget) {
        // A server on this computer may only be closed. The page keeps the
        // chat, and sending a message says what to open.
        const status = glance ? await response.clone().json() : null;
        return status &&
          !status.configured &&
          (await usesLocalServer(principal))
          ? json({ ...status, configured: true })
          : response;
      }
      const route = await nativeTextRoute(
        { event, principal },
        'best',
        false,
        glance,
      );
      const managedModelActive = !!route?.managed;
      return json({
        ...(await response.json()),
        engine: null,
        configured: managedModelActive,
        managedModelActive,
        ...(isBuiltIn(binding.managedTarget)
          ? { builtInModelActive: managedModelActive }
          : {}),
      });
    } catch {
      return json({ code: 'connect_ai_unavailable' }, 503);
    }
  };
  const connectAi = {
    ...connectAiBase,
    // biome-ignore lint/style/useNamingConvention: SvelteKit HTTP method export.
    GET: (event: RequestEvent) => connectionStatus(event),
  };
  /** The owner check, one-time offer and saved choice both on-device routes use. */
  const onDeviceModelRoutes = (
    control: () => DesktopManagedLocalModel | null,
    kind: 'managed' | 'system',
  ) => ({
    control,
    async authorize(event: RequestEvent) {
      const principal = resolveAssistantPrincipalFromLocals(event.locals);
      const locals = event.locals as SmrtRuntimeLocals;
      if (
        !principal ||
        !locals.sessionId ||
        !locals.permissions?.includes('inference.customize') ||
        !(await currentModelOwner(principal))
      )
        return null;
      const { tenantId, userId: ownerId } = principal;
      return {
        tenantId,
        ownerId,
        sessionId: locals.sessionId,
        canManage: await canManageModel(event, principal),
        async selected(id: string, revision: string) {
          const { managedTarget } = await readCookbookEngineBinding(
            await runtime.database(),
            tenantId,
            ownerId,
          );
          return (
            managedTarget?.id === id && managedTarget.revision === revision
          );
        },
        async select(id: string, revision: string) {
          const host = await ready();
          const provider = await control()?.selected(id, revision);
          if (
            provider?.target.kind !== kind ||
            provider.target.id !== id ||
            !(await canManageModel(event, principal))
          )
            return false;
          await host.state.select(tenantId, ownerId, 'api', { id, revision });
          await freeUnchosenModel(tenantId, ownerId);
          return true;
        },
      };
    },
  });
  const managedLocalModel = mountManagedLocalModelRoutes<RequestEvent>({
    ...onDeviceModelRoutes(managedControl, 'managed'),
    grade: (id) => gradeOf({ id }),
  });
  const builtInModel = mountManagedLocalModelRoutes<RequestEvent>(
    onDeviceModelRoutes(() => builtIn?.control ?? null, 'system'),
  );

  // The owner's attention queue. The principal is the verified session, never
  // a request field; every source re-checks it as this tenant's owner.
  const attentionPrincipal = (
    event: RequestEvent,
  ): AttentionPrincipal | null => {
    try {
      const principal = resolveAssistantPrincipalFromLocals(event.locals);
      return principal
        ? { tenantId: principal.tenantId, userId: principal.userId }
        : null;
    } catch {
      return null;
    }
  };
  /**
   * The owner's browser session, for a waiting read or resolve. The principal
   * comes from the session locals only; a resolving call must also carry an
   * Origin header equal to this server's (a missing one is refused, stricter
   * than the approvals route: no form or fetch from another site resolves).
   */
  const ownerSession = async (
    event: RequestEvent,
    resolving: boolean,
  ): Promise<AttentionPrincipal> => {
    const principal = attentionPrincipal(event);
    if (!principal) throw new QuestionsError('forbidden', 'Sign in first.');
    if (resolving && event.request.headers.get('origin') !== event.url.origin)
      throw new QuestionsError('forbidden', 'Cross-origin request refused.');
    if (!(await isOwner(principal.tenantId, principal.userId)))
      throw new QuestionsError('forbidden', 'Only the owner can do this.');
    return principal;
  };
  /**
   * The owner's browser session for document intake. Stricter than a waiting
   * read: a bearer credential is refused outright and the session must be a
   * human one, because an assistant or MCP client runs under the owner's own
   * user id and the id alone proves nothing. Changing calls need this
   * server's Origin (a missing one is refused).
   */
  const intakeSession = async (event: RequestEvent, changing: boolean) => {
    const principal = attentionPrincipal(event);
    const locals = event.locals as SmrtRuntimeLocals;
    // A bearer credential is never the owner's browser: refuse it before
    // anything else, then nobody at all (401), then every other principal.
    if (event.request.headers.has('authorization'))
      throw new IntakeError('forbidden', 'Only the owner can do this.');
    if (!principal) throw new IntakeError('unauthenticated', 'Sign in first.');
    if (
      locals.principalKind !== 'human' ||
      (changing && event.request.headers.get('origin') !== event.url.origin)
    )
      throw new IntakeError('forbidden', 'Only the owner can do this.');
    return intake.session(principal);
  };
  const intakeFailure = intakeFailureResponse;
  const documents = createDocumentTools({
    database: () => runtime.database(),
    owner: intake.owner,
    session: intake.session,
  });
  const intakeApi = createIntakeApi({
    session: intakeSession,
    owner: intake.owner,
  });
  const dictation = createDictationRoutes({
    helper: options.macSpeech ?? desktopSpeechHelper(),
    async access(event) {
      try {
        const principal = attentionPrincipal(event);
        const { headers, method } = event.request;
        const site = headers.get('sec-fetch-site');
        const from = headers.get('origin');
        // A token (an MCP client, the assistant) and another site are refused
        // before anything about this Mac is said.
        if (
          !principal ||
          headers.has('authorization') ||
          (event.locals as SmrtRuntimeLocals).principalKind !== 'human' ||
          (site && site !== 'same-origin' && site !== 'none') ||
          // A browser leaves Origin out of its own page's GET, never out of a POST.
          (from !== event.url.origin && (from !== null || method !== 'GET')) ||
          !(await isOwner(principal.tenantId, principal.userId))
        )
          return 'refused';
        return (await managedDesktopSession(runtime, event, principal))
          ? 'owner'
          : 'elsewhere';
      } catch {
        return 'refused';
      }
    },
  });
  const questions = createCookbookQuestions({
    database: () => runtime.database(),
    isOwner,
  });
  const attention = createCookbookAttention({
    isOwner,
    sources: [
      // Decisions first, then workbook imports reviewed but not yet applied
      // (that table exists only on a native host with the workbook import).
      {
        id: 'approvals',
        load: async (owner) =>
          approvalAttentionSource((await ready()).authority).load(owner),
      },
      ...(options.nativeRecipes?.workbook
        ? [workbookAttentionSource(() => runtime.database())]
        : []),
      // Decisions the assistant raised for the owner, answered on /attention.
      questions.attentionSource(),
      // Documents waiting on the owner. The title is one fixed phrase and the
      // data is the item id: never a file name or any extracted text, because
      // these rows feed the nav count and the coarse MCP summary.
      ...(options.intake?.attention === false
        ? []
        : [
            {
              id: 'documents',
              load: async (owner: AttentionPrincipal) => {
                const verified = await intake.session(owner);
                return (await intake.owner.pending(verified)).map((row) => ({
                  id: `document-${row.id}`,
                  title: DOCUMENT_ATTENTION_TITLE,
                  href: `/intake/${row.id}`,
                  data: {
                    kind: 'document' as const,
                    itemId: row.id,
                    failed: row.state === 'failed',
                  },
                }));
              },
            },
          ]),
    ],
    onSourceError: (sourceId, cause) => {
      // Name the source and the failure class only: never a record's content.
      // biome-ignore lint/suspicious/noConsole: fixed diagnostic, no request or record data
      console.error(
        `Attention source "${sourceId}" is unavailable (${cause instanceof Error ? cause.name : 'unknown'})`,
      );
    },
  });

  const dispose = () => {
    process.removeListener('sveltekit:shutdown', onShutdown);
    // Release this host's workflow definition now so a replacement host can
    // register its own. While the task runner still runs, the handler stays
    // registered (smrt-jobs refuses the change) and the shared shutdown
    // releases it after the runner stopped.
    try {
      disposeWorkflowRuns?.();
    } catch {
      /* released by shutdown once the runner stopped */
    }
    void shutdown().catch(() => {});
    current?.gate.dispose?.();
    setRuntimeExposureGate(undefined);
    setCookbookToolService(undefined);
    turns.clear();
  };
  return {
    runtime,
    handle,
    recipeSurfaces,
    workbookImport,
    init: async () => {
      await ready();
    },
    shutdown,
    /** Stop for good because another host takes over in this process. */
    retire() {
      retired = true;
      dispose();
      return shutdown();
    },
    load,
    assistant,
    connectAi,
    managedLocalModel,
    builtInModel,
    dictation,
    pluginMode: pluginMode.handle,
    qa: qa.handle,
    qaAvailable: qa.available,
    inferenceSettings,
    assistantSettings,
    /**
     * Owner questions, for the owner's own browser session only. Every call
     * takes the verified session principal (never a token or a field) and
     * resolving also requires a same-origin request. No tool or MCP route
     * reaches these methods; see agents/ui-api-mcp-parity.md.
     */
    waiting: {
      async list(
        event: RequestEvent,
        input: {
          status?: 'pending' | 'answered' | 'dismissed' | 'all';
          limit?: number;
          offset?: number;
        } = {},
      ) {
        await ready();
        return questions.owner.list(await ownerSession(event, false), input);
      },
      /** Answered and dismissed, the latest decided first. */
      async history(event: RequestEvent, input: { limit?: number } = {}) {
        await ready();
        return questions.owner.history(await ownerSession(event, false), input);
      },
      async answer(
        event: RequestEvent,
        input: Parameters<typeof questions.owner.answer>[1],
      ) {
        await ready();
        return questions.owner.answer(await ownerSession(event, true), input);
      },
      async dismiss(
        event: RequestEvent,
        input: Parameters<typeof questions.owner.dismiss>[1],
      ) {
        await ready();
        return questions.owner.dismiss(await ownerSession(event, true), input);
      },
      async reopen(
        event: RequestEvent,
        input: Parameters<typeof questions.owner.reopen>[1],
      ) {
        await ready();
        return questions.owner.reopen(await ownerSession(event, true), input);
      },
    },
    /**
     * Document intake (PDF text, kept on this machine), for the owner's own
     * browser session only: the principal comes from the session locals, never
     * a token, header or field, and an upload must carry this server's origin.
     * No tool, MCP route or generic REST surface reaches these methods; see
     * agents/ui-api-mcp-parity.md. Routes arrive in a later slice.
     */
    intake: {
      /** One PDF in a multipart `file` field. Answers JSON; never echoes content. */
      async upload(event: RequestEvent): Promise<Response> {
        try {
          await ready();
          const session = await intakeSession(event, true);
          if (event.request.method !== 'POST')
            throw new IntakeError('forbidden', 'Upload from the app.');
          const file = await readPdfUpload(event.request);
          const kept = await intake.owner.upload(session, file);
          return json({ id: kept.id, duplicate: kept.duplicate }, 202);
        } catch (error) {
          return intakeFailure(error);
        }
      },
      /**
       * The owner's JSON transport for the review components (list, load,
       * upload, resolve, original); one entry point behind `/api/intake/**`.
       */
      async api(event: RequestEvent): Promise<Response> {
        try {
          await ready();
        } catch (error) {
          return intakeFailure(error);
        }
        return intakeApi.handle(event);
      },
      /** Whether online AI may read this document: the owner's choice alone. */
      async shared(event: RequestEvent, id: string) {
        await ready();
        return documents.shared(await intakeSession(event, false), id);
      },
      async share(event: RequestEvent, id: string, on: boolean) {
        await ready();
        await documents.share(await intakeSession(event, true), id, on);
      },
      /** State and extracted text of one item, for the owner. */
      async get(event: RequestEvent, id: string) {
        await ready();
        return intake.owner.get(await intakeSession(event, false), id);
      },
      /** Remove an item and its stored original. */
      async remove(event: RequestEvent, id: string) {
        await ready();
        return intake.owner.remove(await intakeSession(event, true), id);
      },
    },
    /** The product's own Help; null when it has none. */
    help,
    attention: {
      /** The owner's full queue. Throws `AttentionAccessError` for anyone else. */
      async list(event: RequestEvent) {
        await ready();
        return attention.list(attentionPrincipal(event));
      },
      /**
       * The queue as the owner's pages show it: each change in the words and
       * values its chat card has. The badge does without, so it stays cheap.
       */
      async described(event: RequestEvent) {
        const owner = attentionPrincipal(event);
        const { authority } = await ready();
        const read = await attention.list(owner);
        const isApproval = read.items.some(
          ({ data }) => data.kind === 'approval',
        );
        const records =
          owner && isApproval
            ? await authority.list(
                { id: owner.userId, tenantId: owner.tenantId },
                true,
              )
            : [];
        const shown = new Map(
          await Promise.all(
            records.map(
              async (record) =>
                [
                  record.id,
                  // What was asked for is still there to read without it.
                  await presentApproval(record).catch(() => undefined),
                ] as const,
            ),
          ),
        );
        return {
          ...read,
          items: read.items.map((item) => {
            if (item.data.kind !== 'approval') return item;
            const card = shown.get(item.data.approvalId);
            return card
              ? {
                  ...item,
                  title: card.summary,
                  data: { ...item.data, details: card.details },
                }
              : item;
          }),
        };
      },
      /**
       * The layout badge: `null` for anyone who is not the owner (no badge, no
       * error), `{ ok: false }` when the read itself failed.
       */
      async state(event: RequestEvent) {
        await ready();
        try {
          return {
            ok: true as const,
            ...(await attention.state(attentionPrincipal(event))),
          };
        } catch (error) {
          if (error instanceof AttentionAccessError) return null;
          // biome-ignore lint/suspicious/noConsole: fixed diagnostic, no request or record data
          console.error(
            `Attention is unavailable (${error instanceof Error ? error.name : 'unknown'})`,
          );
          return { ok: false as const };
        }
      },
    },
    async history(event: RequestEvent) {
      if (event.request.method !== 'GET')
        return json({ code: 'method_not_allowed' }, 405);
      const principal = resolveAssistantPrincipalFromLocals(event.locals);
      if (!principal || !(await isOwner(principal.tenantId, principal.userId)))
        return json({ code: 'not_allowed' }, 403);
      const snapshot =
        principal.permissions ??
        (event.locals as SmrtRuntimeLocals).permissions ??
        [];
      if (!snapshot.includes('app.history'))
        return json({ code: 'not_allowed' }, 403);
      try {
        return await runtime.runAsPrincipal(
          {
            id: principal.userId,
            tenantId: principal.tenantId,
            kind: 'human',
            scopes: [...snapshot],
          },
          async () => {
            const host = await prepare(principal.tenantId, false);
            const result = await host.service.invoke(
              'app.history',
              {},
              {
                surface: 'mcp',
                tenantId: principal.tenantId,
                userId: principal.userId,
              },
            );
            if (result.status !== 'ok' || !Array.isArray(result.changes))
              throw new Error('History unavailable');
            const entries = result.changes
              .flatMap((value: unknown) => {
                if (!value || typeof value !== 'object') return [];
                const row = value as Record<string, unknown>;
                if (!Number.isSafeInteger(row.revision)) return [];
                return [
                  {
                    id: String(row.revision),
                    action:
                      (row.change as { type?: unknown } | undefined)?.type ===
                      'undo'
                        ? 'Reversed the last structure change'
                        : (personChangeSummary(row.summary) ??
                          'Changed your app'),
                    resourceType: 'Your app',
                    resourceId: 'Changes',
                    ...(row.actor === principal.userId
                      ? { actorLabel: 'You' }
                      : {}),
                    ...(row.status === 'pending'
                      ? { reason: 'Activation pending' }
                      : {}),
                  },
                ];
              })
              .reverse();
            return json({ revision: result.revision, entries });
          },
        );
      } catch {
        return json({ code: 'history_unavailable' }, 403);
      }
    },
    async onboarding(event: RequestEvent) {
      const mounted = (await ready()).onboarding;
      return mounted ? mounted.handle(event) : json({ code: 'not_found' }, 404);
    },
    async modelEditor(tenantId: string) {
      await prepare(tenantId);
      return editors.get(tenantId);
    },
    ownerLink: renewingOwnerLink({
      link: createOwnerLinkHandler(runtime, { autoClaim: true }),
      runtime,
      isOwner,
    }),
    /** Request-scoped: never pass a browser tenant id or retain this across requests. */
    async cookbookApp(tenantId: string) {
      const host = await ready();
      const engine = host.state.engineFor({ tenantId });
      if (!engine) throw new Error('Cookbook unavailable');
      const visible = filterRuntimeCookbookSnapshot(
        engine.snapshot(),
        host.catalog,
        { tenantId },
      );
      return projectCookbookApp(host, engine.cookbook(), visible, tenantId);
    },
    async prebuilt(event: RequestEvent) {
      const p = resolveAssistantPrincipalFromLocals(event.locals);
      if (!p || !(await isOwner(p.tenantId, p.userId)))
        return json({ code: 'not_allowed' }, 403);
      const host = await ready();
      if (event.request.method === 'GET')
        return json(await host.preferences.read());
      if (event.request.method !== 'POST')
        return json({ code: 'method_not_allowed' }, 405);
      if (event.request.headers.get('origin') !== event.url.origin)
        return json({ code: 'invalid_origin' }, 403);
      if (
        event.request.headers.get('content-type')?.split(';')[0].trim() !==
        'application/json'
      )
        return json({ code: 'invalid_request' }, 415);
      const reader = event.request.body?.getReader();
      if (!reader) return json({ code: 'invalid_request' }, 400);
      let body: { enabled?: unknown; revision?: unknown };
      try {
        const chunks: Uint8Array[] = [];
        let size = 0;
        for (;;) {
          const part = await reader.read();
          if (part.done) break;
          size += part.value.length;
          if (size > 4096) {
            await reader.cancel();
            return json({ code: 'body_too_large' }, 413);
          }
          chunks.push(part.value);
        }
        body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        return json({ code: 'invalid_request' }, 400);
      } finally {
        reader.releaseLock();
      }
      if (
        !body ||
        Array.isArray(body) ||
        typeof body !== 'object' ||
        Object.keys(body).some(
          (key) => !['enabled', 'revision'].includes(key),
        ) ||
        typeof body.enabled !== 'boolean' ||
        !(body.revision === null || typeof body.revision === 'string')
      )
        return json({ code: 'invalid_request' }, 400);
      try {
        const result = await host.preferences.write(
          body.enabled,
          body.revision,
        );
        return json(result, result.ok ? 200 : 409);
      } catch (error) {
        return json(
          { code: 'not_allowed' },
          (error as Error).name === 'PreferenceAccessError' ? 403 : 503,
        );
      }
    },
    async mcp(event: RequestEvent) {
      const host = await ready();
      const bearer = event.request.headers
        .get('authorization')
        ?.match(/^Bearer (.+)$/i)?.[1];
      const locals = event.locals as SmrtRuntimeLocals;
      // This one delegation scope grants only the live app tool surface, not
      // arbitrary owner permissions. Ordinary operation-scoped tokens stay narrow.
      let pluginDelegated = false;
      const verifyPluginToken = async (token: string) => {
        const verified = await runtime.verifyLocalMcpToken(token);
        if (!verified) return null;
        const local = await runtime.localRuntime();
        const issued = verified.tokenId
          ? (await local.mcpTokens?.list())?.find(
              (record) => record.id === verified.tokenId,
            )
          : undefined;
        // Opt-in follows the issued ceiling, never a live intersection that
        // shrank after permission removal. A mixed token must stay narrow.
        if (!issued)
          return verified.scopes.length === 1 &&
            verified.scopes[0] === PLUGIN_PERMISSION
            ? null
            : verified;
        if (issued.status !== 'active') return null;
        if (
          issued.scopes.length !== 1 ||
          issued.scopes[0] !== PLUGIN_PERMISSION
        )
          return verified;
        if (!verified.scopes.includes(PLUGIN_PERMISSION)) return null;
        pluginDelegated = true;
        if (
          !(await local.mcpTokens?.isOwnerSession?.({
            userId: verified.id,
            tenantId: verified.tenantId,
          }))
        )
          return null;
        return runtime.runAsPrincipal(verified, async () => {
          await prepare(verified.tenantId);
          const held = (
            await (
              await PermissionResolver.create({ db: await runtime.database() })
            ).resolvePermissions(verified.id, verified.tenantId)
          ).permissions;
          const models = await manifest(verified.tenantId, verified.id, [
            ...held,
          ]);
          const offered = new Set([
            ...models.map((tool) => tool.slug),
            ...(await linkedPermissionsOf(models)),
            ...(
              await extra({
                principal: {
                  userId: verified.id,
                  tenantId: verified.tenantId,
                  permissions: [...held],
                },
              } as AssistantRequestContext)
            ).map((tool) => tool.slug),
            ...(await lookupPermissions({
              userId: verified.id,
              tenantId: verified.tenantId,
              permissions: [...held],
            })),
          ]);
          return {
            ...verified,
            ...(verified.clientName ? { clientName: verified.clientName } : {}),
            scopes: [...held].filter((scope) => offered.has(scope)),
          };
        });
      };
      const verified = bearer ? await verifyPluginToken(bearer) : null;
      const clientName = verified?.clientName;
      const principal: McpAppPrincipal | null = verified
        ? { ...verified, scopes: [...verified.scopes] }
        : !bearer && locals.user?.id && locals.tenantId
          ? {
              id: locals.user.id,
              tenantId: locals.tenantId,
              kind: 'human',
              scopes: locals.permissions,
            }
          : null;
      const binding = bearer ? turns.get(digest(bearer)) : undefined;
      if (binding?.turn.signal.aborted)
        return json({ code: 'turn_ended' }, 401);
      // This server is the owner's: its tools include their saved approvals.
      if (
        principal?.id &&
        principal.tenantId &&
        !binding &&
        !pluginDelegated &&
        !(await isOwner(principal.tenantId, principal.id))
      )
        return json({ code: 'not_allowed' }, 403);
      let workflows: McpWorkflowToolDefinition[] = [];
      if (principal?.id && principal.tenantId)
        await runtime.runAsPrincipal(
          { ...principal, id: principal.id },
          async (bound) => {
            await prepare(principal.tenantId!);
            const scope = new Set(bound?.scopes ?? []);
            const modelTools = (
              pluginDelegated || binding
                ? []
                : await mcpModels(
                    { ...principal, scopes: [...scope] },
                    !!binding,
                    true,
                  )
            ).filter(
              (t) =>
                !binding ||
                binding.turn.tools.some((v) => v.slug === t.tool.slug),
            );
            const recipeTools = await host.service.list({
              surface: pluginDelegated || binding ? 'assistant' : 'mcp',
              tenantId: principal.tenantId,
              userId: principal.id,
            });
            const specs = [
              ...(pluginDelegated || binding
                ? (
                    await manifest(principal.tenantId!, principal.id!, [
                      ...scope,
                    ])
                  )
                    .filter(
                      (tool) =>
                        scope.has(tool.slug) &&
                        // A turn's token also holds what its tools need on
                        // linked models; that offers no tool of those models.
                        (!binding ||
                          binding.turn.tools.some((v) => v.slug === tool.slug)),
                    )
                    .map((tool) => ({
                      name: tool.functionName!,
                      slug: tool.slug,
                      ai: manifestToolToAITool(tool, principal.tenantId),
                      model: tool,
                      generator: undefined,
                      customAction: undefined,
                      annotations: {
                        readOnlyHint: tool.action === 'read',
                        destructiveHint: requiresOwnerApproval(tool, {}),
                        idempotentHint: tool.action === 'read',
                        openWorldHint: false,
                      },
                    }))
                : []),
              ...modelTools.map(
                ({ customAction, tool, descriptor, generator }) => ({
                  customAction,
                  name: descriptor.name,
                  slug: tool.slug,
                  ai: {
                    function: {
                      description: descriptor.description,
                      parameters: descriptor.inputSchema,
                    },
                  },
                  model: tool,
                  generator,
                  annotations: descriptor.annotations,
                }),
              ),
              ...recipeTools
                .filter(
                  (t) =>
                    scope.has(t.name) &&
                    (!binding ||
                      binding.turn.extraTools.some((v) => v.slug === t.name)),
                )
                .map((tool) => ({
                  name: wireName(tool.name),
                  slug: tool.name,
                  ai: {
                    function: {
                      description: tool.description,
                      parameters: tool.inputSchema,
                    },
                  },
                  model: undefined,
                  generator: undefined,
                  customAction: undefined,
                  annotations: tool.annotations,
                })),
            ];
            /** Asks the owner; the approved call later runs from this record. */
            const holdForOwner = async (
              call: { slug: string; args: Record<string, unknown> },
              summary: string,
              permissions: readonly string[] = [],
              // The tool, and what it needs on the records it links.
              allowedTools: readonly string[] = [call.slug],
            ) => {
              const id = principal.id!;
              const tenantId = principal.tenantId!;
              const replaces = await replacedValues(
                { tenantId, userId: id, permissions: [...permissions] },
                call.slug,
                call.args,
              );
              const hold = await host.continuations.capture(
                {
                  id,
                  tenantId,
                  permissions: [...permissions],
                  allowedTools: [...allowedTools],
                  ...(clientName ? { clientName } : {}),
                },
                () =>
                  host.continuations.adapter('model', 'continuation').request({
                    tenantId,
                    requestedBy: id,
                    tool: call.slug,
                    callId: randomUUID(),
                    args: call.args,
                    summary,
                    context: {
                      ...(replaces === undefined ? {} : { replaces }),
                      ...(binding?.turn.thread
                        ? {
                            principal: binding.context.principal,
                            cliTurnId: binding.id,
                            threadId: binding.turn.thread.id,
                            agentSessionId: binding.turn.thread.agentSessionId,
                            originMessageId: binding.turn.originMessageId,
                            allowedTools:
                              binding.turn.principal.allowedTools ?? [],
                            permissionCeiling: binding.turn.permissions ?? [
                              ...scope,
                            ],
                            driver: 'external',
                          }
                        : pluginDelegated
                          ? { pluginMode: true }
                          : {}),
                    },
                  }),
              );
              const result = {
                status: 'approval_required',
                message: `Waiting for the owner's approval in ${options.title ?? 'this app'}.`,
                approvalId: hold.id,
                summary: hold.summary,
                ...(!binding ? { outcomeTool: 'owner_approval_outcome' } : {}),
              };
              // Publish the canonical persisted hold before the fast MCP
              // response can outrun the background status poll.
              binding?.approvalRequired(hold.id);
              return {
                content: [
                  { type: 'text' as const, text: JSON.stringify(result) },
                ],
                structuredContent: result,
              };
            };
            const names = new Set<string>();
            workflows = specs.map((spec) => {
              const name = spec.name;
              if (names.has(name))
                throw new Error('Conflicting MCP tool aliases');
              names.add(name);
              const destructive =
                spec.annotations?.destructiveHint === true ||
                (!!spec.model && requiresOwnerApproval(spec.model, {}));
              return {
                name,
                description: spec.ai.function.description ?? spec.slug,
                inputSchema: spec.ai.function.parameters ?? { type: 'object' },
                outputSchema: { type: 'object', additionalProperties: true },
                effect: destructive
                  ? 'destructive'
                  : spec.annotations?.readOnlyHint === true
                    ? 'read'
                    : 'write',
                ...(spec.annotations &&
                'runTypes' in spec.annotations &&
                Array.isArray(spec.annotations.runTypes)
                  ? { metadata: { runTypes: [...spec.annotations.runTypes] } }
                  : {}),
                idempotent: spec.annotations?.idempotentHint === true,
                openWorld: spec.annotations?.openWorldHint === true,
                mapError: (error) =>
                  error instanceof CookbookToolError
                    ? { code: error.code, message: error.publicMessage }
                    : undefined,
                execute: async ({ arguments: args, principal: caller }) => {
                  if (
                    !caller?.id ||
                    !caller.tenantId ||
                    caller.id !== principal.id ||
                    caller.tenantId !== principal.tenantId
                  )
                    throw new Error('Principal changed');
                  binding?.turn.beforeToolExecution(spec.slug);
                  if (binding) {
                    if (
                      binding.toolCalls >=
                        turnBudget(binding.context).maxSteps! ||
                      Date.now() - binding.startedAt >=
                        turnMaxMs(binding.context)
                    )
                      throw new Error(
                        'This step has reached its tool or time limit',
                      );
                    if (
                      workflowSteps.has(binding.context.event.request) &&
                      spec.annotations?.readOnlyHint !== true
                    )
                      throw new Error(
                        'Workflow steps can only read and propose',
                      );
                    binding.toolCalls += 1;
                  }
                  const tool = spec.model;
                  if (tool && !isManifestToolEnabled(tool, caller.tenantId))
                    throw new Error('Tool disabled');
                  // The tool, and what it needs on the records it links.
                  const modelAllowance = tool
                    ? [spec.slug, ...(await linkedPermissionsOf([tool]))]
                    : [];
                  const approvalPolicy =
                    binding?.turn.thread &&
                    !workflowSteps.has(binding.context.event.request)
                      ? {
                          allowRemovalsInChat:
                            (await host.assistantSettings.read()).settings
                              .requireRemovalApproval === false,
                        }
                      : undefined;
                  if (
                    tool &&
                    (requiresOwnerApproval(
                      spec.customAction
                        ? { ...tool, action: spec.customAction }
                        : tool,
                      args,
                      approvalPolicy,
                      spec.annotations?.destructiveHint === true,
                    ) ||
                      // A preference may tighten an active request, but cannot
                      // waive the authoring gate bound when that turn started.
                      (!!binding?.turn.thread &&
                        binding.turn.requiresApproval(spec.slug, args)))
                  ) {
                    // Arguments can ask for a purge too; see `mcpModels`.
                    if (spec.customAction)
                      throw new CookbookToolError(
                        'approval_unavailable',
                        'This action cannot wait for approval here. Use the app.',
                      );
                    return holdForOwner(
                      { slug: spec.slug, args },
                      describeAssistantTool(
                        tool.functionName
                          ? `${tool.functionName.slice(0, -(wireName(tool.action).length + 1))}.${tool.action}`
                          : spec.slug,
                        args,
                      ),
                      caller.scopes,
                      modelAllowance,
                    );
                  }
                  if (tool)
                    return executeAsPrincipal(
                      {
                        principal: {
                          runAsUserId: caller.id,
                          tenantId: caller.tenantId,
                          allowedTools: modelAllowance,
                        },
                        db: runtime.databaseConfig(),
                        permissions: caller.scopes,
                      },
                      async (run) => {
                        run.assertToolAllowed(spec.slug);
                        await run.assertOperation(tool.collection, tool.action);
                        if (spec.generator)
                          return spec.generator.handleToolCall({
                            method: 'tools/call',
                            params: { name, arguments: args },
                          });
                        const value = await invokeManifestTool(
                          run,
                          tool,
                          args,
                          {
                            db:
                              run.context.database ?? runtime.databaseConfig(),
                          },
                        );
                        const result =
                          value &&
                          typeof value === 'object' &&
                          !Array.isArray(value)
                            ? value
                            : { result: value };
                        return {
                          content: [
                            {
                              type: 'text' as const,
                              text: JSON.stringify(result),
                            },
                          ],
                          structuredContent: result,
                        };
                      },
                    );
                  const result = await host.continuations.capture(
                    {
                      id: caller.id,
                      tenantId: caller.tenantId,
                      permissions: [...(caller.scopes ?? [])],
                      allowedTools: [spec.slug],
                      ...(clientName ? { clientName } : {}),
                    },
                    () =>
                      host.service.invoke(
                        spec.slug as Parameters<typeof host.service.invoke>[0],
                        args,
                        {
                          surface: binding?.turn.thread ? 'assistant' : 'mcp',
                          tenantId: caller.tenantId,
                          userId: caller.id,
                        },
                      ),
                  );
                  const presented =
                    result.status === 'approval_required'
                      ? {
                          ...result,
                          message: `Waiting for the owner's approval in ${options.title ?? 'this app'}.`,
                          outcomeTool: 'owner_approval_outcome',
                        }
                      : result;
                  return {
                    content: [
                      { type: 'text', text: JSON.stringify(presented) },
                    ],
                    structuredContent: presented,
                  };
                },
              };
            });
            if (recipeSurfaces) {
              const native = await recipeSurfaces.mcp({
                tenantId: principal.tenantId!,
                actor: {
                  id: principal.id!,
                  type: principal.kind === 'agent' ? 'agent' : 'user',
                },
                permissions: [...scope],
              });
              for (const operation of native.tools) {
                const slug = native.toolScopes[operation.name]?.[0];
                if (
                  !slug ||
                  workflows.some((tool) => tool.name === operation.name)
                )
                  continue;
                if (
                  binding &&
                  !binding.turn.extraTools.some((tool) => tool.slug === slug)
                )
                  continue;
                workflows.push(toMcpWorkflowTool(operation));
              }
              const levels = await recipeSurfaces.stockLevels({
                tenantId: principal.tenantId!,
                actor: {
                  id: principal.id!,
                  type: principal.kind === 'agent' ? 'agent' : 'user',
                },
                permissions: [...scope],
              });
              if (
                levels &&
                !workflows.some((tool) => tool.name === levels.tool.name) &&
                (!binding ||
                  binding.turn.extraTools.some(
                    (tool) => tool.slug === levels.slug,
                  ))
              )
                workflows.push(toMcpWorkflowTool(levels.tool));
            }
            const records = await recordLookups({
              principal: {
                userId: principal.id!,
                tenantId: principal.tenantId!,
                permissions: [...scope],
              },
            });
            for (const tool of records.tools) {
              const { name, description, parameters } = tool.aiTool.function;
              if (
                workflows.some((other) => other.name === name) ||
                (binding &&
                  !binding.turn.extraTools.some(
                    ({ slug }) => slug === tool.slug,
                  ))
              )
                continue;
              workflows.push({
                name,
                description: description ?? name,
                inputSchema: parameters ?? { type: 'object' },
                outputSchema: { type: 'object', additionalProperties: true },
                effect: 'read',
                idempotent: true,
                openWorld: false,
                mapError: (error) =>
                  error instanceof OperationError
                    ? { code: error.code, message: error.message }
                    : undefined,
                execute: async ({ arguments: args, principal: caller }) => {
                  if (!caller?.id || !caller.tenantId)
                    throw new Error('Authentication required');
                  const result = (await executeAsPrincipal(
                    {
                      principal: {
                        runAsUserId: caller.id,
                        tenantId: caller.tenantId,
                        allowedTools: [tool.slug, ...records.reads],
                      },
                      db: runtime.databaseConfig(),
                      permissions: caller.scopes,
                    },
                    (run) =>
                      tool.execute({
                        run,
                        args: args as Record<string, unknown>,
                      } as Parameters<PrincipalTool['execute']>[0]),
                  )) as Record<string, unknown>;
                  return {
                    content: [{ type: 'text', text: JSON.stringify(result) }],
                    structuredContent: result,
                  };
                },
              });
            }
            // Adding a product or supplier never runs here: it waits for the
            // owner, and the approved call runs once from its own record.
            for (const tool of await setupTools({
              principal: {
                userId: principal.id!,
                tenantId: principal.tenantId!,
                permissions: [...scope],
              },
            })) {
              const { name, description, parameters } = tool.aiTool.function;
              if (
                workflows.some((other) => other.name === name) ||
                (binding &&
                  !binding.turn.extraTools.some(
                    ({ slug }) => slug === tool.slug,
                  ))
              )
                continue;
              workflows.push({
                name,
                description: description ?? name,
                inputSchema: parameters ?? { type: 'object' },
                outputSchema: { type: 'object', additionalProperties: true },
                effect: 'write',
                idempotent: true,
                openWorld: false,
                mapError: (error) =>
                  error instanceof OperationError
                    ? { code: error.code, message: error.message }
                    : undefined,
                execute: async ({ arguments: args, principal: caller }) => {
                  if (
                    !caller ||
                    caller.id !== principal.id ||
                    caller.tenantId !== principal.tenantId
                  )
                    throw new Error('Principal changed');
                  const input = args as Record<string, unknown>;
                  const invalid = validateOperationInput(
                    recipeOperations.get(tool)!,
                    input,
                  );
                  if (invalid) throw new OperationError('invalid', invalid);
                  return holdForOwner(
                    { slug: tool.slug, args: input },
                    `${description ?? name}`.split(/\.(\s|$)/)[0],
                    caller.scopes,
                  );
                },
              });
            }
            // Raise, list and read decisions for the owner: the only waiting
            // tools. No tool answers, dismisses or reopens (owner UI only).
            if (
              principal.id &&
              principal.tenantId &&
              (!pluginDelegated || scope.has('app.waiting')) &&
              (!binding ||
                binding.turn.extraTools.some(
                  (tool) => tool.slug === 'app.waiting',
                )) &&
              (await isOwner(principal.tenantId, principal.id))
            ) {
              // Rooted on the conversation or the credential, never a shared
              // label; with neither, the caller can raise but not read back.
              const raiser: QuestionsRaiser = binding
                ? {
                    surface: 'assistant',
                    ...(binding.turn.thread?.id
                      ? { threadId: binding.turn.thread.id }
                      : {}),
                  }
                : {
                    surface: 'mcp',
                    client: clientName,
                    ...(verified?.tokenId ? { tokenId: verified.tokenId } : {}),
                  };
              for (const spec of WAITING_TOOLS) {
                const name = spec.name;
                workflows.push({
                  name,
                  description: spec.description,
                  inputSchema: spec.inputSchema,
                  outputSchema: { type: 'object', additionalProperties: true },
                  effect: spec.effect,
                  idempotent: spec.effect === 'read',
                  openWorld: false,
                  mapError: (error) =>
                    error instanceof QuestionsError
                      ? { code: error.code, message: error.message }
                      : undefined,
                  execute: async ({ arguments: args, principal: caller }) => {
                    if (
                      !caller?.id ||
                      !caller.tenantId ||
                      caller.id !== principal.id ||
                      caller.tenantId !== principal.tenantId
                    )
                      throw new Error('Principal changed');
                    const result = await runWaitingTool(
                      questions,
                      name,
                      { tenantId: caller.tenantId, userId: caller.id },
                      raiser,
                      args as Record<string, unknown>,
                    );
                    return {
                      content: [{ type: 'text', text: JSON.stringify(result) }],
                      structuredContent: result,
                    };
                  },
                });
              }
            }
            if (
              helpSearch &&
              scope.has(HELP_PERMISSION) &&
              (!binding ||
                binding.turn.extraTools.some(
                  (tool) => tool.slug === HELP_PERMISSION,
                ))
            )
              workflows.push({
                name: helpSearch.name,
                description: helpSearch.description,
                inputSchema: helpSearch.parameters,
                outputSchema: { type: 'object', additionalProperties: true },
                effect: 'read',
                idempotent: true,
                openWorld: false,
                execute: async ({ arguments: args }) => {
                  const result = { ...(await helpSearch.execute(args)) };
                  return {
                    content: [{ type: 'text', text: JSON.stringify(result) }],
                    structuredContent: result,
                  };
                },
              });
            if (
              principal.id &&
              principal.tenantId &&
              scope.has(DOCUMENTS_PERMISSION) &&
              (!binding ||
                binding.turn.extraTools.some(
                  (tool) => tool.slug === DOCUMENTS_PERMISSION,
                )) &&
              (await isOwner(principal.tenantId, principal.id))
            )
              for (const { name, description, inputSchema } of DOCUMENT_TOOLS)
                workflows.push({
                  name,
                  description,
                  inputSchema,
                  outputSchema: { type: 'object', additionalProperties: true },
                  effect: 'read',
                  idempotent: true,
                  openWorld: false,
                  mapError: (error) =>
                    error instanceof IntakeError
                      ? { code: error.code, message: error.message }
                      : undefined,
                  execute: async ({ arguments: args, principal: caller }) => {
                    if (
                      !caller?.id ||
                      !caller.tenantId ||
                      caller.id !== principal.id ||
                      caller.tenantId !== principal.tenantId
                    )
                      throw new Error('Principal changed');
                    // Whatever is connected here may pass on what it reads.
                    const result = await documents.run(
                      name,
                      { tenantId: caller.tenantId, userId: caller.id },
                      args as Record<string, unknown>,
                      true,
                    );
                    return {
                      content: [{ type: 'text', text: JSON.stringify(result) }],
                      structuredContent: result,
                    };
                  },
                });
            if (
              (!pluginDelegated || scope.has('app.approvals')) &&
              (!binding ||
                binding.turn.extraTools.some(
                  (tool) => tool.slug === 'app.approvals',
                )) &&
              (
                await host.authority.list(
                  { id: principal.id!, tenantId: principal.tenantId! },
                  false,
                )
              ).some((r) => r.requestedBy === principal.id)
            )
              workflows.push({
                name: 'owner_approval_outcome',
                description:
                  'Read your pending owner approval or its recorded outcome.',
                inputSchema: {
                  type: 'object',
                  properties: { id: { type: 'string' } },
                  required: ['id'],
                  additionalProperties: false,
                },
                outputSchema: { type: 'object', additionalProperties: true },
                effect: 'read',
                idempotent: true,
                openWorld: false,
                execute: async ({ arguments: args, principal: caller }) => {
                  if (!caller?.id || !caller.tenantId)
                    throw new Error('Authentication required');
                  const result = await approvalOutcome(caller, String(args.id));
                  return {
                    content: [{ type: 'text', text: JSON.stringify(result) }],
                    structuredContent: result,
                  };
                },
              });
            // What waits for the owner, as counts by kind only: never a title,
            // a summary or a record. Deciding is the owner's, in the app; no tool
            // here approves, rejects or answers anything.
            if (
              !binding &&
              principal.id &&
              principal.tenantId &&
              !pluginDelegated &&
              (await isOwner(principal.tenantId, principal.id))
            )
              workflows.push({
                name: 'attention_summary',
                description:
                  'How many things are waiting for the owner, by kind. Counts only, with no titles or contents. The owner decides in the app.',
                inputSchema: {
                  type: 'object',
                  properties: {},
                  additionalProperties: false,
                },
                outputSchema: { type: 'object', additionalProperties: true },
                effect: 'read',
                idempotent: true,
                openWorld: false,
                execute: async ({ principal: caller }) => {
                  if (!caller?.id || !caller.tenantId)
                    throw new Error('Authentication required');
                  const result = await attention.coarse({
                    tenantId: caller.tenantId,
                    userId: caller.id,
                  });
                  return {
                    content: [{ type: 'text', text: JSON.stringify(result) }],
                    structuredContent: result,
                  };
                },
              });
            if (
              !binding &&
              !pluginDelegated &&
              principal.id &&
              principal.tenantId
            ) {
              workflows.push(
                ...(await qa.tools(
                  event,
                  { id: principal.id, tenantId: principal.tenantId },
                  scope,
                  !!bearer,
                )),
              );
            }
            if (
              !binding &&
              !pluginDelegated &&
              scope.has('inference.customize')
            ) {
              workflows.push(
                ...createInferenceHistoryMcpTools(inferenceSettings),
                createInferenceTranscriptMcpTool(() => runtime.database()),
              );
            }
          },
        );
      return mountMcpAppRoute({
        runtime: { ...runtime, verifyLocalMcpToken: verifyPluginToken },
        models: [],
        requiredScopes: [],
        workflowTools: workflows,
        toolListCache: { ttlMs: 0, cacheScope: 'private' },
      })({ ...event, locals: { ...event.locals } });
    },
    dispose,
  };
}

/** Mount the ordinary cookbook model page with the live session gate. */
export async function loadCookbookModelPage({
  params,
  parent,
  locals,
  url,
}: Parameters<ServerLoad>[0]) {
  type MessageSnapshot = { messages: Record<string, string> };
  const session = locals as SmrtRuntimeLocals & { i18n?: MessageSnapshot };
  if (!session.user) redirect(303, '/setup');
  const { cookbookApp, i18n, readOnlyModels } = (await parent()) as {
    readOnlyModels?: string[];
    cookbookApp?: CookbookAppData;
    i18n?: MessageSnapshot;
  };
  const messages = (i18n ?? session.i18n)?.messages;
  if (!cookbookApp)
    error(
      404,
      messages?.['app.cookbook.missing'] ?? 'This app has no cookbook.',
    );
  const shell = buildCookbookShell({
    cookbook: cookbookApp.cookbook,
    catalog: {
      ...cookbookApp.catalog,
      recipes: cookbookApp.catalog.recipes.map((recipe) =>
        localizeRecipeDefinition(
          recipe,
          (key) => session.i18n?.messages[key] ?? key,
        ),
      ),
    },
  });
  const id = `item:${params.pkg}:${params.model}${params.key ? `:${params.key}` : ''}`;
  const entry = shell.entries.get(id);
  if (!entry)
    error(
      404,
      messages?.['template_sveltekit.cookbook_model_page.not_in_app'] ??
        'This page is not in your app.',
    );
  const authoredNav = cookbookApp.catalog.recipes
    .find((recipe) => recipe.id === entry.recipeId)
    ?.nav.find(
      (nav) =>
        nav.model === entry.model.id &&
        (nav.key ?? null) === (params.key ?? null),
    );
  const customLabel = cookbookApp.cookbook.layout?.items?.[id]?.label;

  const model = ObjectRegistry.getExposureModel(entry.model.id);
  if (
    !isRuntimeModelEnabled(model, {
      surface: 'screen',
      tenantId: session.tenantId,
    })
  )
    error(
      404,
      messages?.['template_sveltekit.cookbook_model_page.not_enabled'] ??
        'This page is not enabled.',
    );
  return {
    readOnly: isNativeReadOnly(
      ObjectRegistry.getExposureModel(entry.model.id) ?? {
        qualifiedName: entry.model.id,
      },
      new Set(readOnlyModels),
    ),
    recordId: url?.searchParams.get('record') ?? null,
    referenceHrefs: Object.fromEntries(
      [...shell.entries.values()]
        .filter((candidate) => !candidate.filter)
        .map((candidate) => [
          ObjectRegistry.getClass(candidate.model.id)?.qualifiedName ??
            candidate.model.id,
          candidate.href.replace(/(.)\/$/, '$1'),
        ]),
    ),
    entry: {
      id: entry.id,
      label: entry.label,
      labelKey:
        customLabel === undefined || customLabel === null
          ? authoredNav?.labelKey
          : undefined,
      description: entry.description,
      noun: entry.noun ?? null,
      filter: entry.filter ?? null,
      model:
        ObjectRegistry.getClass(entry.model.id)?.qualifiedName ??
        entry.model.id,
      className: entry.model.name,
      collection: model?.collection ?? null,
    },
    permissions: session.permissions,
  };
}
