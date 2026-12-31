import type { McpWorkflowToolDefinition } from '@happyvertical/smrt-app-mcp';
import {
  mountMcpAppRoute,
  principalFromSessionLocals,
} from '@happyvertical/smrt-app-mcp/sveltekit';
import {
  languageOperationDefinitions,
  languageOperationSchema,
} from '@happyvertical/smrt-languages';
import { setLanguagePreference } from '#lib/server/language-preference.js';
import {
  languageOperationFailure,
  languageOperations,
} from '#lib/server/languages.js';
import { runtime } from '#lib/server/smrt.js';
import type { RequestHandler } from './$types';

/** Session-only management endpoint. A bearer must NEVER inherit an accompanying cookie. */
export const POST: RequestHandler = async (event) => {
  if (event.request.headers.has('authorization'))
    return new Response(null, { status: 401 });
  // Adapt SvelteKit's typed Locals interface to the public minimal event shape.
  const mcpEvent = {
    request: event.request,
    url: event.url,
    locals: { ...event.locals },
  };
  if (!event.locals.sessionId || !principalFromSessionLocals(mcpEvent))
    return new Response(null, { status: 401 });
  try {
    const execute = languageOperations(event.locals);
    const workflowTools: McpWorkflowToolDefinition[] =
      languageOperationDefinitions.map((definition) => ({
        name: definition.name,
        description: `Language settings: ${definition.operation}. Scope selects the verified workspace or authorized application.`,
        inputSchema: languageOperationSchema(definition.operation),
        outputSchema: {
          type: 'object',
          properties: { result: {} },
          required: ['result'],
          additionalProperties: false,
        },
        effect: definition.effect,
        idempotent: !['fillEnqueue', 'fillRetry'].includes(
          definition.operation,
        ),
        openWorld: ['fillEnqueue', 'fillRetry'].includes(definition.operation),
        requiresConfirm: ['reset', 'fillEnqueue', 'fillRetry'].includes(
          definition.operation,
        ),
        execute: async ({ arguments: input }) => {
          // The mount owns `confirm`; it is transport metadata, never a domain option.
          if (
            Object.hasOwn(input, 'operation') ||
            (Object.hasOwn(input, 'confirm') &&
              !['reset', 'fillEnqueue', 'fillRetry'].includes(
                definition.operation,
              ))
          )
            throw new TypeError('Unknown language tool argument');
          const { confirm: _confirm, ...args } = input;
          const result = await execute({
            ...args,
            operation: definition.operation,
          });
          return {
            content: [{ type: 'text', text: JSON.stringify(result) }],
            structuredContent: { result },
          };
        },
        mapError: (cause) => {
          const failure = languageOperationFailure(cause);
          return {
            code: failure.status === 403 ? 'access_denied' : 'invalid_input',
            message: failure.error,
          };
        },
      }));
    workflowTools.push({
      name: 'languages_locale_set',
      description:
        'Persist an enabled interface locale in the requesting HTTP client cookie. This does not change another browser.',
      inputSchema: {
        type: 'object',
        properties: {
          locale: { type: 'string', minLength: 1, maxLength: 100 },
        },
        required: ['locale'],
        additionalProperties: false,
      },
      outputSchema: {
        type: 'object',
        properties: {
          locale: { type: 'string' },
          preferenceTarget: { type: 'string', enum: ['request-client'] },
        },
        required: ['locale', 'preferenceTarget'],
        additionalProperties: false,
      },
      effect: 'write',
      idempotent: true,
      openWorld: false,
      execute: async ({ arguments: input }) => {
        // Public enabled-locale policy, without language management permission.
        const { locale, preferenceTarget } = await setLanguagePreference(
          input,
          event,
        );
        const result = { locale, preferenceTarget };
        return {
          content: [{ type: 'text', text: JSON.stringify(result) }],
          structuredContent: result,
        };
      },
      mapError: () => ({
        code: 'invalid_input',
        message: 'Invalid language preference',
      }),
    });
    // No generated model tools. [] permits authenticated discovery; domain authorization
    // still checks every call against the verified session and live application gate.
    return await mountMcpAppRoute({
      runtime,
      auth: null,
      models: [],
      requiredScopes: [],
      workflowTools,
      legacy: 'stateless',
      awaitResponseCompletion: true,
    })(mcpEvent);
  } catch (cause) {
    const { status, error } = languageOperationFailure(cause);
    return Response.json({ error }, { status });
  }
};
