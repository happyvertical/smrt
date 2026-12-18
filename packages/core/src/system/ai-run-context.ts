import type { AiRunContext } from './ai-run-calls.js';

/**
 * Whether a value is an {@link AiRunContext}. Kept in a leaf with only a type
 * import so `class.ts` can ask without loading the AI-run machinery (#6350).
 */
export function isAiRunContext(value: unknown): value is AiRunContext {
  const context = value as Partial<AiRunContext> | null;
  return Boolean(
    context &&
      typeof context === 'object' &&
      typeof context.runId === 'string' &&
      context.db &&
      typeof (context.db as { query?: unknown }).query === 'function',
  );
}
