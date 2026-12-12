import type { PrincipalRun, PrincipalTool } from '@happyvertical/smrt-agents';
import {
  runToolLoop,
  type ToolLoopOptions,
  type ToolLoopResult,
  type ToolLoopStopReason,
} from './tool-loop.js';

/** A host tool and the live resource permission required to dispatch it. */
export interface HeadlessTool extends PrincipalTool {
  operation: {
    collection: Parameters<PrincipalRun['assertOperation']>[0];
    action: string;
  };
}

/** Server-only inputs resolved by the host, including the acting principal. */
export interface HeadlessToolTurnOptions
  extends Pick<
    ToolLoopOptions,
    | 'ai'
    | 'messages'
    | 'principal'
    | 'db'
    | 'model'
    | 'maxSteps'
    | 'maxTokens'
    | 'maxTotalTokens'
    | 'deadline'
    | 'requestTimeoutMs'
    | 'signal'
    | 'postgresRls'
    | 'audit'
  > {
  /** Trusted definitions. A tool must also appear in `principal.allowedTools`. */
  tools: readonly HeadlessTool[];
}

export interface HeadlessToolTurnResult
  extends Pick<
    ToolLoopResult,
    'content' | 'steps' | 'totalTokens' | 'usageKnown' | 'capReason'
  > {
  stoppedReason: Exclude<ToolLoopStopReason, 'client_tools' | 'approval'>;
}

/**
 * Run one model/tool turn with a host-authenticated principal and explicit
 * tools. Each dispatch checks the principal's grant and live resource
 * permissions before invoking the host handler.
 */
export async function runHeadlessToolTurn({
  ai,
  messages,
  principal,
  tools,
  db,
  model,
  maxSteps,
  maxTokens,
  maxTotalTokens,
  deadline,
  requestTimeoutMs,
  signal,
  postgresRls,
  audit,
}: HeadlessToolTurnOptions): Promise<HeadlessToolTurnResult> {
  if (
    typeof principal?.runAsUserId !== 'string' ||
    !principal.runAsUserId.trim() ||
    (principal.tenantId !== null &&
      (typeof principal.tenantId !== 'string' || !principal.tenantId.trim()))
  ) {
    throw new TypeError('A bound user and explicit tenant scope are required.');
  }
  for (const [name, value] of Object.entries({
    maxSteps,
    maxTokens,
    maxTotalTokens,
    deadline,
    requestTimeoutMs,
  })) {
    if (value !== undefined && (!Number.isSafeInteger(value) || value < 1)) {
      throw new RangeError(`${name} must be a positive safe integer.`);
    }
  }

  const allowedTools = Array.isArray(principal.allowedTools)
    ? [...principal.allowedTools]
    : [];
  const grants = new Set(allowedTools);
  const aliases = new Set<string>();
  const extraTools: PrincipalTool[] = [];
  for (const tool of tools) {
    const { slug, aiTool } = tool;
    if (!grants.has(slug)) continue;
    const name = aiTool.function.name;
    for (const alias of new Set([slug, name])) {
      if (!alias || aliases.has(alias)) {
        throw new TypeError('Granted headless tools must have distinct names.');
      }
      aliases.add(alias);
    }
    const { collection, action } = tool.operation;
    extraTools.push({
      slug,
      aiTool: { ...aiTool, function: { ...aiTool.function } },
      async execute({ run, args }) {
        run.assertToolAllowed(slug);
        await run.assertOperation(collection, action);
        signal?.throwIfAborted();
        return tool.execute({ run, args, db: run.context.database });
      },
    });
  }

  const result = await runToolLoop({
    ai,
    messages,
    principal: { ...principal, allowedTools },
    tools: [],
    extraTools,
    db,
    model,
    maxSteps,
    maxTokens,
    maxTotalTokens,
    deadline,
    requestTimeoutMs,
    signal,
    postgresRls,
    audit,
  });
  const { content, steps, stoppedReason, totalTokens, usageKnown, capReason } =
    result;
  if (stoppedReason === 'client_tools' || stoppedReason === 'approval') {
    throw new Error('Unexpected suspension in a headless tool turn.');
  }
  return {
    content: signal?.aborted ? '' : content,
    stoppedReason: signal?.aborted ? 'cancelled' : stoppedReason,
    steps,
    totalTokens,
    usageKnown,
    ...(capReason ? { capReason } : {}),
  };
}
