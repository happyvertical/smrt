import type { RuntimeReportErrorCode } from '@happyvertical/smrt-reports';

export const WORKER_OPS = [
  'columnInfo',
  'previewMerge',
  'previewExtract',
  'previewLoad',
  'compileReport',
  'runReport',
  'list',
  'listByIds',
  'listRelatedExact',
  'searchRecords',
  'readStoredRows',
  'get',
  'getSalePostingState',
  'checkTransactionParentForCreate',
  'checkTransactionLineParents',
  'checkRecordDelete',
  'describeInvoiceDraft',
  'createInvoiceDraft',
  'prepareDocumentIssue',
  'issueDocument',
  'previewOfficialDocumentNumber',
  'adoptOfficialDocumentNumber',
  'documentRecordState',
  'documentListCounterparties',
  'lockedDocumentRecords',
  'hasOfficialHistory',
  'officialHistoryState',
  'officialBusinessIdentity',
  'create',
  'guestCreate',
  'update',
  'remove',
  'runMethod',
  'postSale',
  'packageOperations',
  'packageOperation',
  'packageBindings',
  'approvePackageBinding',
  'packageOperationBatch',
  'tools',
  'callTool',
  'rest',
  'snapshot',
  'copyTo',
  'previewConversion',
  'countValues',
  'countRows',
  'countArchives',
  'countOverwrites',
  'previewUndo',
  'pruneSnapshots',
  'purgeArchives',
  'importRecords',
] as const;
export type WorkerOp = (typeof WORKER_OPS)[number];

/** A package recipe a host offers, as a screen sees it. */
export interface PackageRecipeInfo {
  id: string;
  /** What a person sees it called. */
  label: string;
  /** The package it comes from. */
  package: string;
  /** Is it on in this app? */
  on: boolean;
  /** Recipes that must be on first. */
  requires: string[];
  /** Alternatives: one id of each inner list must be on. */
  requiresAny: string[][];
  /** It publishes operations of its own. */
  operations: boolean;
  /** Its lists, with the record changes each allows from outside its operations. */
  models: Array<{
    name: string;
    actions: Array<'create' | 'update' | 'delete'>;
    /** The recipe, on in this app, that keeps this list to its operations. */
    keptBy?: string;
  }>;
}

/**
 * One binding a package recipe of an app declares: another recipe's
 * operations it works through (a sale that takes stock binds `stock`).
 */
export interface PackageBindingInfo {
  /** The recipe that declares it. */
  recipe: string;
  /** The binding's id in that recipe. */
  binding: string;
  /** The recipe's package asks the owner for settings before it works. */
  needsSettings: boolean;
  /** What the owner approved, in the package's own shape, or null. */
  settings: unknown | null;
}

/** One operation a package recipe of an app publishes, as a caller sees it. */
export interface PackageOperationInfo {
  /** The recipe that publishes it. */
  recipe: string;
  name: string;
  /** Its tool name, for an assistant. */
  tool: string;
  description: string;
  /** The permission a caller who is not the owner needs. */
  permission: string;
  effect: 'read' | 'write' | 'destructive';
  /** JSON Schema of its input. */
  inputSchema: Record<string, unknown>;
  /** The same `operationId` sent again is a replay, not a second run. */
  idempotent?: boolean;
  /** Input fields that hold a secret: never shown back or logged. */
  secretFields?: string[];
  /** The form its package wrote for it, when it wrote one. */
  form?: PackageOperationForm;
}

/**
 * The form a package wrote for one of its operations (core's
 * `OperationFormSpec`, as plain data): labels and widgets for the fields the
 * operation's `inputSchema` declares.
 */
export interface PackageOperationForm {
  recipeId: string;
  operation: string;
  title: string;
  consequence: string;
  success: string;
  record?: string;
  list?: string;
  fields: Record<
    string,
    {
      label: string;
      widget?: 'date' | 'reference';
      model?: string;
      maxLength?: number;
      optionLabels?: Record<string, string>;
      among?: { field: string; values: string[] };
      from?: string;
    }
  >;
}

/**
 * Why a package refused an operation, in its own code (core's
 * `OperationError`), so a screen need not read the message.
 */
export type PackageRefusalCode =
  | 'conflict'
  | 'invalid'
  | 'not_found'
  | 'unavailable';

/**
 * The most package operations one batch may hold. A batch holds the app's
 * write lock from its first step to its last, at a few milliseconds a step.
 */
export const MAX_PACKAGE_BATCH = 20_000;

/** One operation of a batch (`AppHost.packageOperationBatch`). */
export interface PackageOperationStep {
  /** The recipe that publishes the operation. */
  recipe: string;
  operation: string;
  input?: Record<string, unknown>;
  /**
   * Inputs taken from what an earlier step of the same batch answered: input
   * name to that step's place in the batch (from 0) and the name in its
   * answer. The value must be text, a number or yes/no.
   */
  from?: Record<string, { step: number; result: string }>;
}

/** A plain object: not a list, a Map, a Date or an instance of a class. */
function isPlain(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  const kind = Object.getPrototypeOf(value);
  return kind === Object.prototype || kind === null;
}

/**
 * Why a list is not a batch the engine takes, or nothing. The host asks
 * before anything is sent to the app's worker: sending copies every step and
 * strips what kind of thing an input was, so only here can a list too long
 * be turned away unread and an input that is not a plain object be seen.
 */
export function packageBatchProblem(steps: unknown): string | undefined {
  if (
    !Array.isArray(steps) ||
    !steps.length ||
    steps.length > MAX_PACKAGE_BATCH
  )
    return `Give between 1 and ${MAX_PACKAGE_BATCH} actions to run together.`;
  for (let at = 0; at < steps.length; at++) {
    const step: unknown = steps[at];
    if (
      !isPlain(step) ||
      typeof step.recipe !== 'string' ||
      typeof step.operation !== 'string'
    )
      return `Action ${at + 1} must name its package and what to run.`;
    if (step.input !== undefined && !isPlain(step.input))
      return `Action ${at + 1} must give its inputs by name.`;
    if (
      step.from !== undefined &&
      (!isPlain(step.from) || !Object.values(step.from).every(isPlain))
    )
      return `Action ${at + 1} must read earlier answers by name.`;
  }
  return undefined;
}

/**
 * What a batch of package operations came to. Refused: nothing of the batch
 * was saved, `step` is the place (from 0) of the operation that was refused
 * and `message` is its package's own reason, `code` the package's own code
 * for it when it gave one a screen can act on.
 */
export type PackageBatchResult =
  | { ok: true; results: unknown[] }
  | { ok: false; step: number; message: string; code?: PackageRefusalCode };

/**
 * Where an app worker's methods run: `in-process` (the sandbox in the worker
 * thread), `host` (the host's executor, over a dedicated port: the worker holds
 * no code runner), `refused` (nowhere: the worker never runs method code).
 */
export type MethodMode = 'in-process' | 'host' | 'refused';

/** A worker asks the host's executor to run a method (mode `host`). */
export interface MethodRequest {
  reqId: number;
  /** The operation the method runs in: the host answers only for one holding a method slot. */
  opId: number;
  code: string;
  inputJson: string;
}
export type MethodReply =
  | { reqId: number; ok: true; text: string }
  | {
      reqId: number;
      ok: false;
      error: string;
      /** The executor could not run it at all (`unavailable`), or had no free slot (`busy`). */
      status?: 'unavailable' | 'busy';
    };

/** The operation id of boot: registered by the host before the thread starts. */
export const BOOT_OP = 0;

/**
 * Which database identity each op runs as (#5188). `data`: the app's runtime
 * role (user ops and REST). `owner`: the schema owner role (dump work that
 * must read everything). `none`: never touches the database. Boot is `owner`.
 */
export type OpLane = 'data' | 'owner' | 'none';
export const OP_LANES: Record<WorkerOp, OpLane> = {
  columnInfo: 'data',
  previewMerge: 'data',
  previewExtract: 'data',
  previewLoad: 'data',
  compileReport: 'data',
  runReport: 'data',
  list: 'data',
  listByIds: 'data',
  listRelatedExact: 'data',
  searchRecords: 'data',
  readStoredRows: 'data',
  get: 'data',
  getSalePostingState: 'data',
  checkTransactionParentForCreate: 'data',
  checkTransactionLineParents: 'data',
  checkRecordDelete: 'data',
  describeInvoiceDraft: 'data',
  createInvoiceDraft: 'data',
  prepareDocumentIssue: 'data',
  issueDocument: 'data',
  previewOfficialDocumentNumber: 'data',
  adoptOfficialDocumentNumber: 'data',
  documentRecordState: 'data',
  documentListCounterparties: 'data',
  lockedDocumentRecords: 'data',
  hasOfficialHistory: 'owner',
  officialHistoryState: 'owner',
  officialBusinessIdentity: 'owner',
  create: 'data',
  guestCreate: 'data',
  update: 'data',
  remove: 'data',
  runMethod: 'data',
  postSale: 'data',
  packageOperations: 'data',
  packageOperation: 'data',
  packageBindings: 'data',
  approvePackageBinding: 'data',
  packageOperationBatch: 'data',
  tools: 'data',
  callTool: 'data',
  rest: 'data',
  snapshot: 'owner',
  copyTo: 'owner',
  previewConversion: 'data',
  countValues: 'data',
  countRows: 'data',
  countArchives: 'data',
  countOverwrites: 'data',
  previewUndo: 'data',
  pruneSnapshots: 'none',
  purgeArchives: 'owner',
  importRecords: 'data',
};

/** A cap refusal's numbers, carried across the worker boundary (#5198). */
export interface LimitInfo {
  cap: string;
  limit: number;
  current: number;
  requested: number;
}

/** `EngineError.details` of a cap refusal: what a caller reads instead of the message. */
export const limitDetails = (l: LimitInfo) => ({ code: 'app_limit', ...l });

/**
 * One call into an app worker. `principal` is who asked (see `principal.ts`);
 * the handle refuses a call without a valid one, and the worker checks it again.
 */
export type WorkerCall = {
  /** The operation id: the broker's transaction for this call is named by it. */
  id: number;
  op: string;
  args: unknown[];
  principal: unknown;
};
/**
 * The host asks the worker to drop a call it has not started (it waited in the
 * worker's queue past its method budget). The worker answers `CancelAck`:
 * `skipped` true means the call will never run, false that it already began
 * (and so the host must wait for its real reply).
 */
export interface WorkerCancel {
  cancel: number;
}
export interface CancelAck {
  cancelAck: number;
  skipped: boolean;
}

export type WorkerReply =
  | { id: number; ok: true; value: unknown }
  | {
      id: number;
      ok: false;
      error: string;
      user: boolean;
      /** Refused by the ownership fence (#5190). */
      stale?: boolean;
      /** Refused for the caller (#5188): no valid principal, or a permission it lacks. */
      code?: 'unauthorized' | 'forbidden';
      /** The worker's call queue was full (#5188): retry later; nothing ran. */
      busy?: true;
      /** The executor outside the process could not run the method: nothing ran or was written. */
      unavailable?: true;
      /** The reviewed invoice is gone. The UI must review before saving again. */
      draftOriginRemoved?: true;
      /** Set only on a cap refusal (#5198). */
      limit?: LimitInfo;
      /** Set when a package refused its own operation (#6516). */
      packageRefusal?: PackageRefusalCode;
      reportError?: {
        code: RuntimeReportErrorCode;
        path: string;
        /** Parser reason only: fixed grammar text, never SQL or a path. */
        reason?: string;
      };
    };

export interface BootInfo {
  skipped?: number;
  statements: string[];
  snapshot: string | null;
  bootMs: number;
}
