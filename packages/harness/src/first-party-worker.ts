import {
  type HeadlessTool,
  type HeadlessToolTurnOptions,
  runHeadlessToolTurn,
} from '@happyvertical/smrt-chat/headless';
import { registerPermissionDefinitions } from '@happyvertical/smrt-users';
import type {
  ArtifactReference,
  UsageMetrics,
  Worker,
  WorkerInput,
  WorkerMetadata,
  WorkerQuestion,
  WorkerResult,
} from './contracts.js';
import {
  assertSandboxAuthority,
  boundedPositiveInt,
  maxSandboxOutputBytes,
  maxSandboxTimeoutMs,
  type RemoteSandboxHandle,
  type RemoteSandboxResult,
  type SandboxProfileBase,
  type ScopedSandboxHost,
  validSandboxWorkspacePath,
  withScopedSandbox,
} from './remote-sandbox.js';
import {
  artifactReferences,
  hasAllowedKeys,
  identifier,
} from './validation.js';

export const FIRST_PARTY_SANDBOX_TOOL_SLUGS = {
  bash: 'sandbox.bash',
  read: 'sandbox.read',
  write: 'sandbox.write',
  edit: 'sandbox.edit',
} as const;

export const FIRST_PARTY_SANDBOX_PERMISSIONS = [
  'harness_sandbox.exec',
  'harness_sandbox.read',
  'harness_sandbox.create',
  'harness_sandbox.update',
] as const;

registerPermissionDefinitions([
  {
    slug: 'harness_sandbox.exec',
    collection: 'harness_sandbox',
    name: 'Execute sandbox shell command',
    description: 'Execute a bounded foreground command inside a job sandbox',
    source: 'runtime',
  },
  {
    slug: 'harness_sandbox.read',
    collection: 'harness_sandbox',
    name: 'Read sandbox file',
    description: 'Read numbered line slices from a file inside a job sandbox',
    source: 'runtime',
  },
  {
    slug: 'harness_sandbox.create',
    collection: 'harness_sandbox',
    name: 'Write sandbox file',
    description: 'Write a file inside a writable job sandbox',
    source: 'runtime',
  },
  {
    slug: 'harness_sandbox.update',
    collection: 'harness_sandbox',
    name: 'Edit sandbox file',
    description: 'Apply an edit and return a unified diff inside a job sandbox',
    source: 'runtime',
  },
]);

export interface FirstPartyWorkerProfile extends SandboxProfileBase {
  /** Never permitted on a first-party sandbox profile (zero creds in sandbox). */
  credentialRef?: undefined;
  /** Maximum headless tool steps per attempt (default 24). */
  maxSteps?: number;
  /** Maximum characters returned per tool result (default 12,000). */
  maxToolOutputChars?: number;
  /** Default foreground command timeout in ms (default 30,000). */
  commandTimeoutMs?: number;
  /** Shell binary inside the sandbox container (default `/bin/sh`). */
  shellExecutable?: string;
  /** Workspace-relative directory for untruncated command logs (default `.harness-tool-logs`). */
  outputLogDir?: string;
  /** Whether the worker may emit blocking owner questions (default false). */
  allowQuestions?: boolean;
  /** Optional worker metadata for writer-cannot-review and harness/model selection. */
  metadata?: WorkerMetadata;
}

export interface FirstPartyTurnConfig
  extends Pick<
    HeadlessToolTurnOptions,
    | 'ai'
    | 'db'
    | 'principal'
    | 'model'
    | 'maxTokens'
    | 'maxTotalTokens'
    | 'requestTimeoutMs'
    | 'audit'
    | 'postgresRls'
  > {
  /** Override profile `allowQuestions` for this attempt. */
  allowQuestions?: boolean;
}

export interface FirstPartyWorkerHost
  extends ScopedSandboxHost<FirstPartyWorkerProfile> {
  resolveTurn(
    input: WorkerInput,
    profile: FirstPartyWorkerProfile,
    handle: RemoteSandboxHandle,
  ): Promise<FirstPartyTurnConfig>;
  collect(
    input: WorkerInput,
    profile: FirstPartyWorkerProfile,
    handle: RemoteSandboxHandle,
  ): Promise<readonly ArtifactReference[]>;
  onUsage?(input: WorkerInput, usage: UsageMetrics): Promise<void> | void;
}

/** Thrown on invalid tool arguments so `runHeadlessToolTurn` surfaces `invalid_request` to the model. */
export class ToolArgumentError extends Error {
  readonly status = 400;
  readonly code = 'INVALID_TOOL_ARGUMENTS';
  readonly expected: readonly string[];

  constructor(message: string, expected: readonly string[]) {
    super(message);
    this.name = 'ToolArgumentError';
    this.expected = expected;
  }
}

const DEFAULT_MAX_STEPS = 24;
const DEFAULT_MAX_TOOL_OUTPUT_CHARS = 12_000;
// Must stay below smrt-chat's 16,000-char MAX_SERVER_TOOL_OBSERVATION_CHARS
// after JSON envelope fields so truncation + fullOutputPath never get cut off.
const MAX_SAFE_TOOL_OUTPUT_CHARS = 14_000;
const MAX_SERIALIZED_OBSERVATION_CHARS = 15_500;

function fitSerializedObservation<T extends Record<string, unknown>>(
  rawText: string,
  initialBudget: number,
  savedLogPath: string | undefined,
  buildEnvelope: (truncatedText: string, truncated: boolean) => T,
): { payload: T; truncated: boolean } {
  let budget = initialBudget;
  let result = truncateToolOutput(rawText, budget, savedLogPath);
  let payload = buildEnvelope(result.text, result.truncated);
  while (
    JSON.stringify(payload).length > MAX_SERIALIZED_OBSERVATION_CHARS &&
    budget > 200
  ) {
    budget = Math.max(200, Math.floor(budget * 0.65));
    result = truncateToolOutput(rawText, budget, savedLogPath);
    payload = buildEnvelope(result.text, true);
  }
  return { payload, truncated: result.truncated };
}
const DEFAULT_COMMAND_TIMEOUT_MS = 30_000;
const DEFAULT_READ_LINE_LIMIT = 250;
const DEFAULT_SHELL = '/bin/sh';
const DEFAULT_LOG_DIR = '.harness-tool-logs';

/** Validate and freeze a first-party worker profile. Rejects any sandbox credentialRef. */
export function validateFirstPartyWorkerProfile(
  value: unknown,
): FirstPartyWorkerProfile {
  const required = [
    'id',
    'imageRef',
    'workspaceMode',
    'timeoutMs',
    'maxOutputBytes',
  ];
  const optional = [
    'cwd',
    'maxSteps',
    'maxToolOutputChars',
    'commandTimeoutMs',
    'shellExecutable',
    'outputLogDir',
    'allowQuestions',
    'metadata',
  ];
  if (!hasAllowedKeys(value, required, optional)) {
    throw new TypeError('Invalid first-party worker profile');
  }
  if (
    !identifier(value.id) ||
    !identifier(value.imageRef) ||
    (value.workspaceMode !== 'read-only' &&
      value.workspaceMode !== 'read-write') ||
    !boundedPositiveInt(value.timeoutMs, maxSandboxTimeoutMs) ||
    !boundedPositiveInt(value.maxOutputBytes, maxSandboxOutputBytes) ||
    (value.cwd !== undefined && !validSandboxWorkspacePath(value.cwd)) ||
    (value.maxSteps !== undefined &&
      !boundedPositiveInt(value.maxSteps, 256)) ||
    (value.maxToolOutputChars !== undefined &&
      !boundedPositiveInt(
        value.maxToolOutputChars,
        MAX_SAFE_TOOL_OUTPUT_CHARS,
      )) ||
    (value.commandTimeoutMs !== undefined &&
      !boundedPositiveInt(value.commandTimeoutMs, maxSandboxTimeoutMs)) ||
    (value.shellExecutable !== undefined &&
      (typeof value.shellExecutable !== 'string' ||
        !value.shellExecutable.trim() ||
        value.shellExecutable.includes('\0'))) ||
    (value.outputLogDir !== undefined &&
      !validSandboxWorkspacePath(value.outputLogDir)) ||
    (value.allowQuestions !== undefined &&
      typeof value.allowQuestions !== 'boolean')
  ) {
    throw new TypeError('Invalid first-party worker profile');
  }
  return {
    id: value.id,
    imageRef: value.imageRef,
    workspaceMode: value.workspaceMode,
    timeoutMs: value.timeoutMs,
    maxOutputBytes: value.maxOutputBytes,
    ...(typeof value.cwd === 'string' ? { cwd: value.cwd } : {}),
    ...(typeof value.maxSteps === 'number' ? { maxSteps: value.maxSteps } : {}),
    ...(typeof value.maxToolOutputChars === 'number'
      ? { maxToolOutputChars: value.maxToolOutputChars }
      : {}),
    ...(typeof value.commandTimeoutMs === 'number'
      ? { commandTimeoutMs: value.commandTimeoutMs }
      : {}),
    ...(typeof value.shellExecutable === 'string'
      ? { shellExecutable: value.shellExecutable }
      : {}),
    ...(typeof value.outputLogDir === 'string'
      ? { outputLogDir: value.outputLogDir }
      : {}),
    ...(typeof value.allowQuestions === 'boolean'
      ? { allowQuestions: value.allowQuestions }
      : {}),
    ...(value.metadata && typeof value.metadata === 'object'
      ? { metadata: structuredClone(value.metadata as WorkerMetadata) }
      : {}),
  };
}

/**
 * Collapse `\r` progress-bar and spinner overwrites while preserving `\r\n`
 * and normal `\n` line breaks.
 */
export function collapseCarriageReturns(text: string): string {
  const normalized = text.replaceAll('\r\n', '\n');
  if (!normalized.includes('\r')) return normalized;
  return normalized
    .split('\n')
    .map((line) => {
      if (!line.includes('\r')) return line;
      const parts = line.split('\r');
      for (let i = parts.length - 1; i >= 0; i--) {
        if (parts[i].length > 0) return parts[i];
      }
      return '';
    })
    .join('\n');
}

/**
 * Keep roughly the first 1/3 and last 2/3 of the character budget when tool
 * output overflows, preserving both early errors and final failures.
 */
export function truncateToolOutput(
  text: string,
  maxChars: number,
  savedLogPath?: string,
): { text: string; truncated: boolean; omittedChars: number } {
  if (maxChars < 1) {
    throw new RangeError('maxChars must be a positive integer');
  }
  if (text.length <= maxChars) {
    return { text, truncated: false, omittedChars: 0 };
  }
  const location = savedLogPath
    ? `full output saved to ${savedLogPath}`
    : 'full output omitted';
  const baseMarker = (omitted: number) =>
    `\n... [truncated ${omitted} chars; ${location}] ...\n`;
  // Estimate omitted chars and keep head (~1/3) + tail (~2/3) within maxChars.
  let marker = baseMarker(text.length);
  if (marker.length >= maxChars) {
    const compact = savedLogPath
      ? `\n[truncated; log: ${savedLogPath}]\n`
      : '\n[truncated]\n';
    if (compact.length >= maxChars) {
      return {
        text: text.slice(text.length - maxChars),
        truncated: true,
        omittedChars: text.length - maxChars,
      };
    }
    marker = compact;
  }
  const available = Math.max(0, maxChars - marker.length);
  const headChars = Math.floor(available / 3);
  const tailChars = available - headChars;
  const omittedChars = Math.max(0, text.length - headChars - tailChars);
  const finalMarker =
    baseMarker(omittedChars).length <= maxChars - available
      ? baseMarker(omittedChars)
      : marker;
  const head = headChars > 0 ? text.slice(0, headChars) : '';
  const tail = tailChars > 0 ? text.slice(text.length - tailChars) : '';
  return {
    text: `${head}${finalMarker}${tail}`,
    truncated: true,
    omittedChars,
  };
}

/** Return 1-indexed numbered line slices (`offset`/`limit` or `startLine`/`endLine`). */
export function formatNumberedLines(
  content: string,
  options: {
    offset?: number;
    limit?: number;
    startLine?: number;
    endLine?: number;
    defaultLimit?: number;
  } = {},
): {
  content: string;
  startLine: number;
  endLine: number;
  totalLines: number;
  truncated: boolean;
} {
  const lines = content === '' ? [] : content.split('\n');
  if (lines.length > 0 && lines.at(-1) === '') {
    lines.pop();
  }
  const totalLines = lines.length;
  const start = options.startLine ?? options.offset ?? 1;
  if (!Number.isSafeInteger(start) || start < 1) {
    throw new ToolArgumentError(
      'read: startLine/offset must be a positive integer (1-indexed).',
      [
        'path (string)',
        'offset|startLine (optional positive int)',
        'limit|endLine (optional positive int)',
      ],
    );
  }
  let end: number;
  if (options.endLine !== undefined) {
    if (!Number.isSafeInteger(options.endLine) || options.endLine < start) {
      throw new ToolArgumentError(
        'read: endLine must be an integer >= startLine/offset.',
        [
          'path (string)',
          'offset|startLine (optional positive int)',
          'limit|endLine (optional positive int)',
        ],
      );
    }
    end = Math.min(totalLines, options.endLine);
  } else {
    const limit =
      options.limit ?? options.defaultLimit ?? DEFAULT_READ_LINE_LIMIT;
    if (!Number.isSafeInteger(limit) || limit < 1) {
      throw new ToolArgumentError('read: limit must be a positive integer.', [
        'path (string)',
        'offset|startLine (optional positive int)',
        'limit|endLine (optional positive int)',
      ]);
    }
    end = Math.min(totalLines, start + limit - 1);
  }
  if (totalLines === 0 || start > totalLines) {
    return {
      content: '',
      startLine: start,
      endLine: start - 1,
      totalLines,
      truncated: false,
    };
  }
  const width = String(end).length;
  const formatted = lines
    .slice(start - 1, end)
    .map(
      (line, index) => `${String(start + index).padStart(width, ' ')}| ${line}`,
    )
    .join('\n');
  return {
    content: formatted,
    startLine: start,
    endLine: end,
    totalLines,
    truncated: end < totalLines,
  };
}

/** Produce a unified diff between `before` and `after` for the `edit` tool. */
export function createUnifiedDiff(
  filePath: string,
  before: string,
  after: string,
  contextLines = 3,
): { diff: string; linesAdded: number; linesRemoved: number } {
  const oldLines = before === '' ? [] : before.split('\n');
  const newLines = after === '' ? [] : after.split('\n');
  const m = oldLines.length;
  const n = newLines.length;

  // Compute LCS DP table (or fallback to full hunk if files are huge).
  if (m * n > 2_000_000) {
    let prefix = 0;
    while (prefix < m && prefix < n && oldLines[prefix] === newLines[prefix]) {
      prefix++;
    }
    let suffix = 0;
    while (
      suffix < m - prefix &&
      suffix < n - prefix &&
      oldLines[m - 1 - suffix] === newLines[n - 1 - suffix]
    ) {
      suffix++;
    }
    const delLines = oldLines.slice(prefix, m - suffix);
    const addLines = newLines.slice(prefix, n - suffix);
    const ctxStart = Math.max(0, prefix - contextLines);
    const ctxEndOld = Math.min(m, m - suffix + contextLines);
    const ctxEndNew = Math.min(n, n - suffix + contextLines);
    const body = [
      ...oldLines.slice(ctxStart, prefix).map((l) => ` ${l}`),
      ...delLines.map((l) => `-${l}`),
      ...addLines.map((l) => `+${l}`),
      ...oldLines.slice(m - suffix, ctxEndOld).map((l) => ` ${l}`),
    ];
    const header = `@@ -${ctxStart + 1},${ctxEndOld - ctxStart} +${ctxStart + 1},${ctxEndNew - ctxStart} @@`;
    return {
      diff: `--- a/${filePath}\n+++ b/${filePath}\n${header}\n${body.join('\n')}`,
      linesAdded: addLines.length,
      linesRemoved: delLines.length,
    };
  }

  const dp: Uint32Array[] = Array.from(
    { length: m + 1 },
    () => new Uint32Array(n + 1),
  );
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i][j] =
        oldLines[i] === newLines[j]
          ? dp[i + 1][j + 1] + 1
          : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  type Op = {
    type: ' ' | '-' | '+';
    line: string;
    oldLine: number;
    newLine: number;
  };
  const ops: Op[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (oldLines[i] === newLines[j]) {
      ops.push({
        type: ' ',
        line: oldLines[i],
        oldLine: i + 1,
        newLine: j + 1,
      });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({
        type: '-',
        line: oldLines[i],
        oldLine: i + 1,
        newLine: j + 1,
      });
      i++;
    } else {
      ops.push({
        type: '+',
        line: newLines[j],
        oldLine: i + 1,
        newLine: j + 1,
      });
      j++;
    }
  }
  while (i < m) {
    ops.push({ type: '-', line: oldLines[i], oldLine: i + 1, newLine: j + 1 });
    i++;
  }
  while (j < n) {
    ops.push({ type: '+', line: newLines[j], oldLine: i + 1, newLine: j + 1 });
    j++;
  }

  const linesAdded = ops.filter((op) => op.type === '+').length;
  const linesRemoved = ops.filter((op) => op.type === '-').length;
  if (linesAdded === 0 && linesRemoved === 0) {
    return {
      diff: `--- a/${filePath}\n+++ b/${filePath}\n`,
      linesAdded: 0,
      linesRemoved: 0,
    };
  }

  // Group changed ops with surrounding context into unified hunks.
  const changedIndices: number[] = [];
  ops.forEach((op, idx) => {
    if (op.type !== ' ') changedIndices.push(idx);
  });

  const hunks: Array<{ start: number; end: number }> = [];
  for (const idx of changedIndices) {
    const start = Math.max(0, idx - contextLines);
    const end = Math.min(ops.length - 1, idx + contextLines);
    const last = hunks.at(-1);
    if (last && start <= last.end + 1) {
      last.end = Math.max(last.end, end);
    } else {
      hunks.push({ start, end });
    }
  }

  const renderedHunks = hunks.map(({ start, end }) => {
    const slice = ops.slice(start, end + 1);
    const oldStart = slice[0].oldLine;
    const newStart = slice[0].newLine;
    const oldCount = slice.filter((op) => op.type !== '+').length;
    const newCount = slice.filter((op) => op.type !== '-').length;
    const body = slice.map((op) => `${op.type}${op.line}`).join('\n');
    return `@@ -${oldStart},${oldCount} +${newStart},${newCount} @@\n${body}`;
  });

  return {
    diff: `--- a/${filePath}\n+++ b/${filePath}\n${renderedHunks.join('\n')}`,
    linesAdded,
    linesRemoved,
  };
}

/** Compact system prompt that declares workspace permissions and question policy explicitly. */
export function buildFirstPartySystemPrompt(options: {
  allowQuestions: boolean;
  workspaceMode: 'read-only' | 'read-write';
}): string {
  const toolSummary =
    options.workspaceMode === 'read-only'
      ? 'You have read-only tools (`bash`, `read`). The workspace is read-only: do NOT modify files.'
      : 'You have 4 sandbox tools (`bash`, `read`, `write`, `edit`). Always use `read` before `edit`.';
  const questionPolicy = options.allowQuestions
    ? 'Owner questions are ALLOWED only if blocked on an essential decision you cannot resolve from the workspace; return JSON {"kind":"question","id":"...","prompt":"...","options":["..."],"allowOther":true}.'
    : 'This is an unattended run. Asking owner questions is FORBIDDEN—never emit a blocking question or wait for user input; complete the task from the workspace or report failure clearly.';
  return [
    'You are a bounded sandbox task worker.',
    toolSummary,
    questionPolicy,
    'Keep responses concise and factual. Do not invent file contents or tool outputs.',
  ].join('\n');
}

function pickStringArg(
  args: Record<string, unknown>,
  aliases: readonly string[],
): string | undefined {
  for (const key of aliases) {
    const value = args[key];
    if (typeof value === 'string') return value;
  }
  return undefined;
}

function pickOptionalIntArg(
  args: Record<string, unknown>,
  aliases: readonly string[],
): number | undefined {
  for (const key of aliases) {
    const value = args[key];
    if (value !== undefined) {
      if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
        return NaN;
      }
      return value;
    }
  }
  return undefined;
}

function validateSafeRelativeOrAbsSandboxPath(
  path: string | undefined,
  expectedArgs: readonly string[],
  toolName: string,
): string {
  if (
    typeof path !== 'string' ||
    !path.trim() ||
    path.includes('\0') ||
    path.split('/').some((seg) => seg === '..')
  ) {
    throw new ToolArgumentError(
      `${toolName}: missing or invalid path argument. Expected: ${expectedArgs.join(', ')}.`,
      expectedArgs,
    );
  }
  return path;
}

function parseQuestionResponse(content: string): WorkerQuestion | null {
  const trimmed = content.trim();
  if (!trimmed.startsWith('{')) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }
  const obj = parsed as Record<string, unknown>;
  if (obj.kind !== 'question') return null;
  const prompt =
    typeof obj.prompt === 'string'
      ? obj.prompt.trim()
      : typeof obj.question === 'string'
        ? obj.question.trim()
        : '';
  if (!prompt) return null;
  const id =
    typeof obj.id === 'string' && identifier(obj.id)
      ? obj.id
      : `q-${Date.now()}`;
  const options = Array.isArray(obj.options)
    ? obj.options.filter(
        (v): v is string => typeof v === 'string' && v.trim().length > 0,
      )
    : undefined;
  return {
    id,
    prompt,
    ...(options && options.length > 0 ? { options } : {}),
    allowOther: typeof obj.allowOther === 'boolean' ? obj.allowOther : true,
  };
}

function isTimeoutError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (error.name === 'TimeoutError' || error.name === 'AbortError') return true;
  return /timed?\s*out|etimedout/i.test(error.message);
}

/**
 * First-party 4-tool worker composing `runHeadlessToolTurn` outside the
 * container while running `bash`, `read`, `write`, `edit` inside any
 * `RemoteSandboxBackend` (`SandboxBackend`).
 */
export function createFirstPartyWorker(
  config: unknown,
  host: FirstPartyWorkerHost,
  turn: typeof runHeadlessToolTurn = runHeadlessToolTurn,
): Worker {
  const profile = validateFirstPartyWorkerProfile(config);
  Object.freeze(profile);

  const workspaceModes =
    profile.metadata?.workspaceModes ??
    (profile.workspaceMode === 'read-only'
      ? (['read-only'] as const)
      : (['read-only', 'read-write'] as const));

  return {
    id: profile.id,
    metadata: {
      ...profile.metadata,
      workspaceModes,
    },
    async run(input): Promise<WorkerResult> {
      const readOnly =
        profile.workspaceMode === 'read-only' ||
        input.job.workspace.mode === 'read-only';
      const effectiveProfile: FirstPartyWorkerProfile = readOnly
        ? { ...profile, workspaceMode: 'read-only' }
        : profile;

      return withScopedSandbox(
        input,
        effectiveProfile,
        host,
        async (handle, signal, scopedInput) => {
          const authority = () =>
            assertSandboxAuthority(scopedInput, effectiveProfile, host, signal);
          const turnConfig = await host.resolveTurn(
            scopedInput,
            effectiveProfile,
            handle,
          );
          await authority();

          const allowQuestions =
            turnConfig.allowQuestions ??
            effectiveProfile.allowQuestions ??
            false;
          const maxToolOutputChars = Math.min(
            effectiveProfile.maxToolOutputChars ??
              DEFAULT_MAX_TOOL_OUTPUT_CHARS,
            MAX_SAFE_TOOL_OUTPUT_CHARS,
          );
          const defaultCommandTimeoutMs =
            effectiveProfile.commandTimeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS;
          const shellExecutable =
            effectiveProfile.shellExecutable ?? DEFAULT_SHELL;
          const logDir = effectiveProfile.outputLogDir ?? DEFAULT_LOG_DIR;
          let commandSeq = 0;

          const bashTool: HeadlessTool = {
            slug: FIRST_PARTY_SANDBOX_TOOL_SLUGS.bash,
            aiTool: {
              type: 'function',
              function: {
                name: 'bash',
                description:
                  'Run a foreground command inside the sandbox. Background services survive across calls.',
                parameters: {
                  type: 'object',
                  properties: {
                    command: {
                      type: 'string',
                      description: 'Shell command to execute',
                    },
                    timeoutMs: {
                      type: 'integer',
                      description:
                        'Foreground command timeout in ms (leaves background processes alive)',
                    },
                    cwd: {
                      type: 'string',
                      description:
                        'Optional working directory inside workspace',
                    },
                  },
                  required: ['command'],
                },
              },
            },
            operation: { collection: 'harness_sandbox', action: 'exec' },
            async execute({ args }) {
              await authority();
              const command = pickStringArg(args, ['command', 'cmd']);
              if (typeof command !== 'string' || !command.trim()) {
                throw new ToolArgumentError(
                  'bash: missing required "command" (or "cmd") string argument.',
                  [
                    'command|cmd (non-empty string)',
                    'timeoutMs|timeout_ms|timeout (optional positive int)',
                    'cwd (optional string)',
                  ],
                );
              }
              const requestedTimeout = pickOptionalIntArg(args, [
                'timeoutMs',
                'timeout_ms',
                'timeout',
              ]);
              if (
                requestedTimeout !== undefined &&
                (!Number.isSafeInteger(requestedTimeout) ||
                  requestedTimeout <= 0)
              ) {
                throw new ToolArgumentError(
                  'bash: timeoutMs must be a positive integer.',
                  [
                    'command|cmd (non-empty string)',
                    'timeoutMs|timeout_ms|timeout (optional positive int)',
                  ],
                );
              }
              const cwdArg = pickStringArg(args, ['cwd']);
              if (args.cwd !== undefined && typeof cwdArg !== 'string') {
                throw new ToolArgumentError('bash: cwd must be a string.', [
                  'command|cmd (non-empty string)',
                  'cwd (optional string)',
                ]);
              }
              const remainingAttemptMs = Math.max(
                1,
                scopedInput.deadline - Date.now(),
              );
              const cmdTimeoutMs = Math.min(
                remainingAttemptMs,
                requestedTimeout ?? defaultCommandTimeoutMs,
              );
              const seq = ++commandSeq;
              const cwd = cwdArg ?? effectiveProfile.cwd;
              let result: RemoteSandboxResult;
              let timedOut = false;
              try {
                result = await host.backend.exec(handle, {
                  executable: shellExecutable,
                  argv: ['-c', command],
                  ...(cwd ? { cwd } : {}),
                  timeoutMs: cmdTimeoutMs,
                  maxOutputBytes: effectiveProfile.maxOutputBytes,
                });
              } catch (error) {
                if (signal.aborted) throw error;
                if (isTimeoutError(error)) {
                  timedOut = true;
                  result = {
                    exitCode: 124,
                    durationMs: cmdTimeoutMs,
                    stdout: new Uint8Array(),
                    stderr: Buffer.from(
                      `Foreground command timed out after ${cmdTimeoutMs}ms; background processes remain running.`,
                      'utf8',
                    ),
                  };
                } else {
                  throw error;
                }
              }

              const rawStdout = Buffer.from(result.stdout).toString('utf8');
              const rawStderr = Buffer.from(result.stderr).toString('utf8');
              const combined = [
                rawStdout,
                rawStderr
                  ? rawStdout
                    ? `\n[stderr]\n${rawStderr}`
                    : `[stderr]\n${rawStderr}`
                  : '',
              ].join('');
              const cleaned = collapseCarriageReturns(combined);
              const makePayload = (
                output: string,
                isTruncated: boolean,
                logPath?: string,
              ) => ({
                exitCode: result.exitCode,
                durationMs: result.durationMs,
                timedOut,
                truncated: isTruncated,
                ...(logPath ? { fullOutputPath: logPath } : {}),
                output,
              });
              const needsTruncation =
                cleaned.length > maxToolOutputChars ||
                JSON.stringify(makePayload(cleaned, false)).length >
                  MAX_SERIALIZED_OBSERVATION_CHARS;
              let savedLogPath: string | undefined;
              if (needsTruncation) {
                const candidatePath = `${logDir}/bash-${scopedInput.attemptId}-${seq}.log`;
                try {
                  await host.backend.writeFile(
                    handle,
                    candidatePath,
                    Buffer.from(cleaned, 'utf8'),
                  );
                  savedLogPath = candidatePath;
                } catch {
                  // Read-only workspace cannot store full log file inside workspace.
                }
              }
              return fitSerializedObservation(
                cleaned,
                maxToolOutputChars,
                savedLogPath,
                (text, truncatedFlag) =>
                  makePayload(
                    text,
                    truncatedFlag || needsTruncation,
                    savedLogPath,
                  ),
              ).payload;
            },
          };

          const readTool: HeadlessTool = {
            slug: FIRST_PARTY_SANDBOX_TOOL_SLUGS.read,
            aiTool: {
              type: 'function',
              function: {
                name: 'read',
                description:
                  'Read numbered line slices from a file inside the sandbox.',
                parameters: {
                  type: 'object',
                  properties: {
                    path: {
                      type: 'string',
                      description: 'File path (alias: file_path)',
                    },
                    offset: {
                      type: 'integer',
                      description: '1-indexed start line (alias: startLine)',
                    },
                    limit: {
                      type: 'integer',
                      description: 'Maximum lines to return',
                    },
                    endLine: {
                      type: 'integer',
                      description: '1-indexed inclusive end line',
                    },
                  },
                  required: ['path'],
                },
              },
            },
            operation: { collection: 'harness_sandbox', action: 'read' },
            async execute({ args }) {
              await authority();
              const expected = [
                'path|file_path|filePath (non-empty string)',
                'offset|startLine|start_line (optional positive int)',
                'limit|endLine|end_line (optional positive int)',
              ];
              const path = validateSafeRelativeOrAbsSandboxPath(
                pickStringArg(args, [
                  'path',
                  'file_path',
                  'filePath',
                  'filepath',
                ]),
                expected,
                'read',
              );
              const offset = pickOptionalIntArg(args, [
                'offset',
                'startLine',
                'start_line',
              ]);
              const limit = pickOptionalIntArg(args, ['limit']);
              const endLine = pickOptionalIntArg(args, ['endLine', 'end_line']);
              if (
                (offset !== undefined &&
                  (!Number.isSafeInteger(offset) || offset < 1)) ||
                (limit !== undefined &&
                  (!Number.isSafeInteger(limit) || limit < 1)) ||
                (endLine !== undefined &&
                  (!Number.isSafeInteger(endLine) || endLine < 1))
              ) {
                throw new ToolArgumentError(
                  `read: invalid line range arguments. Expected: ${expected.join(', ')}.`,
                  expected,
                );
              }
              const bytes = await host.backend.readFile(
                handle,
                path,
                effectiveProfile.maxOutputBytes,
              );
              const rawText = collapseCarriageReturns(
                Buffer.from(bytes).toString('utf8'),
              );
              const sliced = formatNumberedLines(rawText, {
                offset,
                limit,
                endLine,
              });
              return fitSerializedObservation(
                sliced.content,
                maxToolOutputChars,
                undefined,
                (text, truncatedFlag) => ({
                  path,
                  startLine: sliced.startLine,
                  endLine: sliced.endLine,
                  totalLines: sliced.totalLines,
                  truncated: sliced.truncated || truncatedFlag,
                  content: text,
                }),
              ).payload;
            },
          };

          const writeTool: HeadlessTool = {
            slug: FIRST_PARTY_SANDBOX_TOOL_SLUGS.write,
            aiTool: {
              type: 'function',
              function: {
                name: 'write',
                description:
                  'Write a file inside a writable sandbox workspace.',
                parameters: {
                  type: 'object',
                  properties: {
                    path: {
                      type: 'string',
                      description: 'File path (alias: file_path)',
                    },
                    content: {
                      type: 'string',
                      description: 'Full file contents',
                    },
                  },
                  required: ['path', 'content'],
                },
              },
            },
            operation: { collection: 'harness_sandbox', action: 'create' },
            async execute({ args }) {
              await authority();
              if (readOnly) {
                throw new ToolArgumentError('write: workspace is read-only.', [
                  'read-write workspace required',
                ]);
              }
              const expected = [
                'path|file_path|filePath (non-empty string)',
                'content|text (string)',
              ];
              const path = validateSafeRelativeOrAbsSandboxPath(
                pickStringArg(args, [
                  'path',
                  'file_path',
                  'filePath',
                  'filepath',
                ]),
                expected,
                'write',
              );
              const content = pickStringArg(args, ['content', 'text']);
              if (typeof content !== 'string') {
                throw new ToolArgumentError(
                  `write: missing required "content" (or "text") string argument. Expected: ${expected.join(', ')}.`,
                  expected,
                );
              }
              const encoded = Buffer.from(content, 'utf8');
              if (encoded.byteLength > effectiveProfile.maxOutputBytes) {
                throw new ToolArgumentError(
                  'write: content exceeds maxOutputBytes limit.',
                  expected,
                );
              }
              await host.backend.writeFile(handle, path, encoded);
              return {
                path,
                bytesWritten: encoded.byteLength,
                lines: content === '' ? 0 : content.split('\n').length,
              };
            },
          };

          const editTool: HeadlessTool = {
            slug: FIRST_PARTY_SANDBOX_TOOL_SLUGS.edit,
            aiTool: {
              type: 'function',
              function: {
                name: 'edit',
                description:
                  'Replace text in an existing file inside the sandbox and return a unified diff.',
                parameters: {
                  type: 'object',
                  properties: {
                    path: {
                      type: 'string',
                      description: 'File path (alias: file_path)',
                    },
                    oldText: {
                      type: 'string',
                      description:
                        'Exact text to replace (alias: old_string, old)',
                    },
                    newText: {
                      type: 'string',
                      description: 'Replacement text (alias: new_string, new)',
                    },
                    replaceAll: {
                      type: 'boolean',
                      description: 'Replace all occurrences',
                    },
                  },
                  required: ['path', 'oldText', 'newText'],
                },
              },
            },
            operation: { collection: 'harness_sandbox', action: 'update' },
            async execute({ args }) {
              await authority();
              if (readOnly) {
                throw new ToolArgumentError('edit: workspace is read-only.', [
                  'read-write workspace required',
                ]);
              }
              const expected = [
                'path|file_path|filePath (non-empty string)',
                'oldText|old_string|old (non-empty string)',
                'newText|new_string|new (string)',
                'replaceAll|replace_all (optional boolean)',
              ];
              const path = validateSafeRelativeOrAbsSandboxPath(
                pickStringArg(args, [
                  'path',
                  'file_path',
                  'filePath',
                  'filepath',
                ]),
                expected,
                'edit',
              );
              const oldText = pickStringArg(args, [
                'oldText',
                'old_string',
                'old',
                'search',
              ]);
              const newText = pickStringArg(args, [
                'newText',
                'new_string',
                'new',
                'replace',
              ]);
              if (
                typeof oldText !== 'string' ||
                oldText.length === 0 ||
                typeof newText !== 'string'
              ) {
                throw new ToolArgumentError(
                  `edit: missing required arguments. Expected: ${expected.join(', ')}.`,
                  expected,
                );
              }
              for (const key of ['replaceAll', 'replace_all'] as const) {
                if (
                  Object.hasOwn(args, key) &&
                  args[key] !== undefined &&
                  typeof args[key] !== 'boolean'
                ) {
                  throw new ToolArgumentError(
                    `edit: replaceAll must be a boolean. Expected: ${expected.join(', ')}.`,
                    expected,
                  );
                }
              }
              const replaceAll =
                typeof args.replaceAll === 'boolean'
                  ? args.replaceAll
                  : typeof args.replace_all === 'boolean'
                    ? args.replace_all
                    : false;
              const beforeBytes = await host.backend.readFile(
                handle,
                path,
                effectiveProfile.maxOutputBytes,
              );
              const before = Buffer.from(beforeBytes).toString('utf8');
              const occurrences = before.split(oldText).length - 1;
              if (occurrences === 0) {
                throw new ToolArgumentError(
                  `edit: oldText was not found in "${path}". Read the file and provide an exact match.`,
                  expected,
                );
              }
              if (occurrences > 1 && !replaceAll) {
                throw new ToolArgumentError(
                  `edit: found ${occurrences} occurrences of oldText in "${path}". Provide more context or set replaceAll: true.`,
                  expected,
                );
              }
              const after = replaceAll
                ? before.split(oldText).join(newText)
                : before.replace(oldText, () => newText);
              await host.backend.writeFile(
                handle,
                path,
                Buffer.from(after, 'utf8'),
              );
              const { diff, linesAdded, linesRemoved } = createUnifiedDiff(
                path,
                before,
                after,
              );
              return fitSerializedObservation(
                diff,
                maxToolOutputChars,
                undefined,
                (text) => ({
                  path,
                  occurrencesReplaced: replaceAll ? occurrences : 1,
                  linesAdded,
                  linesRemoved,
                  diff: text,
                }),
              ).payload;
            },
          };

          const tools: HeadlessTool[] = readOnly
            ? [bashTool, readTool]
            : [bashTool, readTool, writeTool, editTool];

          const result = await turn({
            ai: turnConfig.ai,
            db: turnConfig.db,
            model: turnConfig.model,
            maxTokens: turnConfig.maxTokens,
            maxTotalTokens: turnConfig.maxTotalTokens,
            requestTimeoutMs: turnConfig.requestTimeoutMs,
            audit: turnConfig.audit,
            postgresRls: turnConfig.postgresRls,
            principal: {
              ...turnConfig.principal,
              bindingMetadata: {
                ...turnConfig.principal.bindingMetadata,
                harnessJobScope: { ...scopedInput.job.scope },
                workspaceMode: effectiveProfile.workspaceMode,
              },
            },
            tools,
            messages: [
              {
                role: 'system',
                content: buildFirstPartySystemPrompt({
                  allowQuestions,
                  workspaceMode: effectiveProfile.workspaceMode,
                }),
              },
              {
                role: 'user',
                content: `${scopedInput.instruction}\n\nScoped context:\n${JSON.stringify(
                  {
                    inputs: scopedInput.job.workspace.inputs,
                    artifacts: scopedInput.artifacts,
                    feedback: scopedInput.feedback,
                  },
                )}`,
              },
            ],
            maxSteps: effectiveProfile.maxSteps ?? DEFAULT_MAX_STEPS,
            deadline: scopedInput.deadline,
            signal,
          });

          signal.throwIfAborted();
          const usage: UsageMetrics = {
            // Preserve unknown usage as null rather than defaulting to 0.
            totalTokens: result.usageKnown ? result.totalTokens : null,
            costUsd: null,
            costKnown: false,
            ...(turnConfig.model ? { model: turnConfig.model } : {}),
            scope: 'exclusive',
            parentRunId: scopedInput.sessionId,
            runId: scopedInput.attemptId,
          };
          await host.onUsage?.(scopedInput, usage);

          if (allowQuestions) {
            const question = parseQuestionResponse(result.content);
            if (question) {
              let partialArtifacts: readonly ArtifactReference[] | undefined;
              if (!readOnly) {
                await authority();
                const collected = await host.collect(
                  scopedInput,
                  effectiveProfile,
                  handle,
                );
                if (!artifactReferences(collected)) {
                  throw new Error(
                    'Invalid partial workspace artifacts on question park',
                  );
                }
                if (collected.length > 0) {
                  partialArtifacts = structuredClone(collected);
                }
              }
              return {
                status: 'needs-input',
                question,
                ...(partialArtifacts ? { artifacts: partialArtifacts } : {}),
                usage,
              };
            }
          }

          if (
            !['stop', 'no_tools'].includes(result.stoppedReason) ||
            result.capReason
          ) {
            return { status: 'failed', feedback: [], usage };
          }

          await authority();
          const artifacts = await host.collect(
            scopedInput,
            effectiveProfile,
            handle,
          );
          if (!artifactReferences(artifacts) || artifacts.length === 0) {
            throw new Error('Missing or invalid inspected workspace artifacts');
          }
          return {
            status: 'completed',
            artifacts: structuredClone(artifacts),
            usage,
          };
        },
      );
    },
  };
}
