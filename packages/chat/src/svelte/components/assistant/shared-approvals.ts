import type { AssistantApprovalView } from '../../../assistant-turn-events.js';
import type { AssistantTransport } from './assistant-transport.js';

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
  const request = Promise.resolve(transport.listApprovals?.(threadId)).finally(
    () => {
      if (threads.get(threadId) === request) threads.delete(threadId);
    },
  );
  threads.set(threadId, request);
  return request;
}
