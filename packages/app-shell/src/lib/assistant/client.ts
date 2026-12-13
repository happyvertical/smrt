// Browser calls for the dock. The turn is a streamed POST; Stop aborts the
// fetch, which the server sees as a disconnect and ends the turn.

import { type Feedback, ownedFeedback } from '../../i18n/feedback.js';
import { M } from '../../i18n/messages.js';
import {
  englishTranslate,
  type InterfaceTranslator,
} from '../../i18n/translate.js';
import { targetPath } from '../ui/target.ts';
import type { ApprovalView } from '../ui/types.ts';
import type {
  AssistantStatus,
  ThreadMessage,
  ThreadSummary,
  TurnEvent,
} from './events.ts';
import { SseParser } from './stream.ts';

type Fetch = typeof fetch;

export class UnavailableError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly action?: { label: string; href: string },
  ) {
    super(message);
  }
}

export class AssistantRequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly feedback?: Feedback,
  ) {
    super(message);
  }
}

export function createLocalizedAssistantClient(
  translate: InterfaceTranslator = englishTranslate,
) {
  async function getJson<T>(
    path: string,
    doFetch: Fetch,
    init?: RequestInit,
  ): Promise<T> {
    let response: Response;
    try {
      response = init
        ? await doFetch(targetPath(path, 'live'), init)
        : await doFetch(targetPath(path, 'live'));
    } catch {
      throw new AssistantRequestError(0, translate('app_shell.client.offline'));
    }
    const body = (await response.json().catch(() => null)) as
      | (T & { error?: string })
      | null;
    if (!response.ok)
      throw new AssistantRequestError(
        response.status,
        body?.error ??
          translate('app_shell.client.request_failed', {
            status: response.status,
          }),
      );
    return body as T;
  }

  const fetchStatus = (doFetch: Fetch = fetch) =>
    getJson<AssistantStatus>('/api/assistant/status', doFetch);

  async function fetchThreads(doFetch: Fetch = fetch) {
    return (
      await getJson<{ threads: ThreadSummary[] }>(
        '/api/assistant/threads',
        doFetch,
      )
    ).threads;
  }

  const fetchThread = (id: string, doFetch: Fetch = fetch) =>
    getJson<{ thread: ThreadSummary; messages: ThreadMessage[] }>(
      `/api/assistant/threads/${encodeURIComponent(id)}`,
      doFetch,
    );

  const startBlankSetup = (doFetch: Fetch = fetch) =>
    getJson<{ thread: ThreadSummary; messages: ThreadMessage[] } | null>(
      '/api/assistant/turn',
      doFetch,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ setup: 'blank' }),
      },
    );

  async function fetchPendingApprovals(doFetch: Fetch = fetch) {
    const body = await getJson<{ approvals: ApprovalView[] }>(
      '/api/shell/approvals?status=pending',
      doFetch,
    );
    return body.approvals;
  }

  /** Approve or deny a card through the existing approvals route. */
  async function answerApproval(
    id: string,
    approve: boolean,
    doFetch: Fetch = fetch,
  ): Promise<{
    status: 'approved' | 'denied' | 'failed' | 'unknown';
    error?: string;
  }> {
    let response: Response;
    try {
      response = await doFetch(
        targetPath(`/api/shell/approvals/${encodeURIComponent(id)}`, 'live'),
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ approve }),
        },
      );
    } catch {
      throw new AssistantRequestError(0, translate('app_shell.client.offline'));
    }
    const body = (await response.json().catch(() => null)) as {
      status?: 'approved' | 'denied' | 'failed' | 'unknown';
      error?: string;
    } | null;
    if (!response.ok || !body?.status)
      throw new AssistantRequestError(
        response.status,
        body?.error ??
          translate('app_shell.client.request_failed', {
            status: response.status,
          }),
      );
    return {
      status: body.status,
      ...(body.error ? { error: body.error } : {}),
    };
  }

  /**
   * Run one turn, calling `onEvent` for each streamed event. Resolves when the
   * stream ends (or `signal` aborts). Throws {@link UnavailableError} for the
   * typed 503 and {@link AssistantRequestError} for other failures.
   */
  async function streamTurn(
    input: { message: string; threadId: string | null; signal: AbortSignal },
    onEvent: (event: TurnEvent) => void,
    doFetch: Fetch = fetch,
  ): Promise<void> {
    let response: Response;
    try {
      response = await doFetch(targetPath('/api/assistant/turn', 'live'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          message: input.message,
          ...(input.threadId ? { threadId: input.threadId } : {}),
        }),
        signal: input.signal,
      });
    } catch (error) {
      if (input.signal.aborted) return;
      const key = M['app_shell.client.offline'];
      throw new AssistantRequestError(0, translate(key), ownedFeedback(key));
    }
    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as {
        type?: string;
        code?: string;
        error?: string;
        uiFeedback?: unknown;
        action?: { label: string; href: string };
      } | null;
      if (response.status === 503 && body?.type === 'unavailable')
        throw new UnavailableError(
          body.error ?? translate('app_shell.client.unavailable'),
          body.code ?? 'unavailable',
          body.action,
        );
      const key = M['app_shell.client.request_failed'];
      const variables = { status: String(response.status) };
      const error = body?.error;
      const feedback =
        response.status === 409 && body?.uiFeedback === 'turn_busy'
          ? ownedFeedback(M['app_shell.assistant_panel.turn_busy'])
          : error == null
            ? ownedFeedback(key, variables)
            : undefined;
      throw new AssistantRequestError(
        response.status,
        error ?? translate(key, variables),
        feedback,
      );
    }
    if (!response.body) return;
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const parser = new SseParser();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        for (const event of parser.push(
          decoder.decode(value, { stream: true }),
        ))
          onEvent(event);
      }
    } catch {
      if (!input.signal.aborted) {
        const key = M['app_shell.client.connection_dropped'];
        throw new AssistantRequestError(0, translate(key), ownedFeedback(key));
      }
    }
  }

  return {
    AssistantRequestError,
    UnavailableError,
    fetchStatus,
    fetchThreads,
    fetchThread,
    startBlankSetup,
    fetchPendingApprovals,
    answerApproval,
    streamTurn,
  };
}
export const {
  fetchStatus,
  fetchThreads,
  fetchThread,
  fetchPendingApprovals,
  answerApproval,
  streamTurn,
} = createLocalizedAssistantClient();
