/** REST client for the `createProjectQuestionSurface().rest()` adapter. */
import type { ProjectQuestionOperationName } from '../../questions/operations.js';
import type { ProjectQuestionsClient } from './types.js';

/**
 * Method and path per operation. A copy of `PROJECT_QUESTION_OPERATIONS`, kept
 * so the browser bundle does not need the server entry; a test holds the two
 * equal.
 */
export const PROJECT_QUESTION_CLIENT_ROUTES: Readonly<
  Record<ProjectQuestionOperationName, readonly ['GET' | 'POST', string]>
> = Object.freeze({
  ask: ['POST', '/questions'],
  get: ['GET', '/questions/:questionId'],
  list: ['GET', '/questions'],
  count: ['GET', '/questions/count'],
  answer: ['POST', '/questions/:questionId/answer'],
  retryEffect: ['POST', '/questions/:questionId/retry-effect'],
  dismiss: ['POST', '/questions/:questionId/dismiss'],
  reopen: ['POST', '/questions/:questionId/reopen'],
  assign: ['POST', '/questions/:questionId/assign'],
  history: ['GET', '/questions/:questionId/history'],
});

export type ProjectQuestionsClientErrorCode =
  | 'unauthenticated'
  | 'forbidden'
  | 'not_found'
  | 'conflict'
  | 'invalid'
  | 'internal'
  | 'network';

export class ProjectQuestionsClientError extends Error {
  constructor(
    readonly code: ProjectQuestionsClientErrorCode,
    message: string,
    readonly status = 0,
  ) {
    super(message);
    this.name = 'ProjectQuestionsClientError';
  }
}

const CODES: Record<number, ProjectQuestionsClientErrorCode> = {
  400: 'invalid',
  401: 'unauthenticated',
  403: 'forbidden',
  404: 'not_found',
  409: 'conflict',
};

export interface ProjectQuestionsRestClientOptions {
  /** Where the host mounted `rest()`, e.g. `/api/v1`. */
  basePath: string;
  fetch?: typeof fetch;
  /** Extra headers, e.g. a CSRF token. */
  headers?: () => Record<string, string>;
}

export function createProjectQuestionsRestClient(
  options: ProjectQuestionsRestClientOptions,
): ProjectQuestionsClient {
  const base = options.basePath.replace(/\/+$/, '');

  async function call(
    name: ProjectQuestionOperationName,
    input: object = {},
  ): Promise<never> {
    const [method, template] = PROJECT_QUESTION_CLIENT_ROUTES[name];
    const rest: Record<string, unknown> = { ...input };
    const path = template.replace(/:(\w+)/g, (_match, key: string) => {
      const value = String(rest[key] ?? '');
      delete rest[key];
      // `.` and `..` would be resolved away by URL parsing.
      if (!value || value === '.' || value === '..')
        throw new ProjectQuestionsClientError('invalid', `${key} is required`);
      return encodeURIComponent(value);
    });
    const headers: Record<string, string> = {
      accept: 'application/json',
      ...options.headers?.(),
    };
    let url = `${base}${path}`;
    let body: string | undefined;
    if (method === 'GET') {
      const query = new URLSearchParams();
      for (const [key, value] of Object.entries(rest)) {
        if (value === undefined) continue;
        query.set(
          key,
          typeof value === 'object' ? JSON.stringify(value) : String(value),
        );
      }
      if ([...query].length) url += `?${query}`;
    } else {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(rest);
    }
    let response: Response;
    try {
      response = await (options.fetch ?? fetch)(url, {
        method,
        headers,
        body,
        credentials: 'same-origin',
      });
    } catch {
      throw new ProjectQuestionsClientError('network', 'The request failed.');
    }
    const payload = await response.json().catch(() => null);
    if (!response.ok || !payload || typeof payload !== 'object') {
      throw new ProjectQuestionsClientError(
        CODES[response.status] ?? 'internal',
        typeof payload?.error?.message === 'string'
          ? payload.error.message
          : 'The request failed.',
        response.status,
      );
    }
    return payload as never;
  }

  return {
    ask: (input) => call('ask', input),
    get: (input) => call('get', input),
    list: (input) => call('list', input),
    count: (input) => call('count', input),
    answer: (input) => call('answer', input),
    retryEffect: (input) => call('retryEffect', input),
    dismiss: (input) => call('dismiss', input),
    reopen: (input) => call('reopen', input),
    assign: (input) => call('assign', input),
    history: (input) => call('history', input),
  };
}
