import type { AssistantApprovalView } from '../../../assistant-turn-events.js';
import type { AssistantTransport } from './assistant-transport.js';

const READ_LIMIT_MS = 15_000;
const reading = new WeakMap<
  AssistantTransport,
  Map<string | undefined, Promise<AssistantApprovalView[] | undefined>>
>();

/**
 * A thread's approvals. Every card in a thread needs the same list, so cards
 * asking at the same moment share one request instead of queueing for it.
 */
export function sharedApprovals(
  transport: AssistantTransport,
  threadId?: string,
): Promise<AssistantApprovalView[] | undefined> {
  const threads = reading.get(transport) ?? new Map();
  reading.set(transport, threads);
  const current = threads.get(threadId);
  if (current) return current;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const request = Promise.race([
    Promise.resolve(transport.listApprovals?.(threadId)),
    // A stalled read answers nothing, and the cards ask again.
    new Promise<undefined>((resolve) => {
      timer = setTimeout(resolve, READ_LIMIT_MS, undefined);
    }),
  ]).finally(() => {
    clearTimeout(timer);
    if (threads.get(threadId) === request) threads.delete(threadId);
  });
  threads.set(threadId, request);
  return request;
}
