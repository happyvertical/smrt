/**
 * WebMCP tools for the question screens, one per entry of the operation
 * registry. They call the same client the buttons call, so the server's
 * permission and tenancy checks are the same; a write also waits for the
 * person. Pure: registration lives in `ProjectQuestionTools.svelte`.
 */
import {
  PROJECT_QUESTION_OPERATIONS,
  type ProjectQuestionOperation,
  type ProjectQuestionOperationName,
  validateProjectQuestionInput,
} from '../../questions/operations.js';
import { ProjectQuestionsClientError } from './client.js';
import type { ProjectQuestionRecord, ProjectQuestionsClient } from './types.js';

export interface ProjectQuestionToolDependencies {
  client: () => ProjectQuestionsClient | undefined;
  /** Only `true` lets a write run. */
  confirm: (
    request: {
      operation: ProjectQuestionOperationName;
      input: Record<string, unknown>;
    },
    signal?: AbortSignal,
  ) => boolean | Promise<boolean>;
  /** After a write succeeded. */
  changed?: (
    question: ProjectQuestionRecord,
    operation: ProjectQuestionOperationName,
  ) => void;
}

export interface ProjectQuestionWebMcpTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: {
    readOnlyHint: boolean;
    destructiveHint: boolean;
    idempotentHint: boolean;
    openWorldHint: boolean;
    untrustedContentHint: boolean;
  };
  execute: (
    args: Record<string, unknown>,
    options?: { signal?: AbortSignal },
  ) => Promise<string>;
}

function createTool(
  operation: ProjectQuestionOperation,
  dependencies: ProjectQuestionToolDependencies,
): ProjectQuestionWebMcpTool {
  const write = operation.effect === 'write';
  return {
    name: operation.tool,
    description: operation.description,
    inputSchema: operation.inputSchema as unknown as Record<string, unknown>,
    annotations: {
      readOnlyHint: !write,
      destructiveHint: false,
      idempotentHint: operation.idempotent,
      openWorldHint: operation.openWorld,
      // Prompts, answers and notes are written by other people and agents.
      untrustedContentHint: true,
    },
    async execute(args, options) {
      // Checked before the person is asked, and copied so that what they see
      // is what is sent.
      const input = JSON.parse(JSON.stringify(args ?? {})) as Record<
        string,
        unknown
      >;
      const reason = validateProjectQuestionInput(operation.inputSchema, input);
      if (reason) throw new ProjectQuestionsClientError('invalid', reason);
      const client = dependencies.client();
      if (!client)
        throw new ProjectQuestionsClientError(
          'internal',
          'Questions are not set up for this application.',
        );
      if (operation.confirmation !== 'none') {
        const allowed = await dependencies.confirm(
          { operation: operation.name, input: structuredClone(input) },
          options?.signal,
        );
        if (allowed !== true || options?.signal?.aborted)
          throw new ProjectQuestionsClientError(
            'forbidden',
            'The person did not allow this action.',
          );
      }
      const call = client[operation.name] as (
        value: unknown,
      ) => Promise<{ question?: ProjectQuestionRecord }>;
      const result = await call.call(client, input);
      if (write && result.question)
        dependencies.changed?.(result.question, operation.name);
      return JSON.stringify(result);
    },
  };
}

/** Every registry operation as a WebMCP tool. */
export function createProjectQuestionWebMcpTools(
  dependencies: ProjectQuestionToolDependencies,
): ProjectQuestionWebMcpTool[] {
  return PROJECT_QUESTION_OPERATIONS.map((operation) =>
    createTool(operation, dependencies),
  );
}
