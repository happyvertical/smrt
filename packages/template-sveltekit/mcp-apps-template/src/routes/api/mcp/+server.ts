import { createInferenceHistoryMcpTools, createInferenceTranscriptMcpTool } from '@happyvertical/smrt-inference/server';
import { inferenceSettingsController } from '#lib/server/settings.js';
import type { McpWorkflowToolDefinition } from '@happyvertical/smrt-app-mcp';
import { mountMcpAppRoute } from '@happyvertical/smrt-app-mcp/sveltekit';
import { openAiDisplayMetadata, withOpenAiEntrypoints } from '@happyvertical/smrt-mcp-openai';

import { Note } from '#lib/objects/Note.js';
import { runtime } from '#lib/server/smrt.js';

const NOTE_RESOURCE_URI = 'ui://smrt-app/v1/notes.html';
const noteResourceHtml = `<!doctype html><html lang="en"><head><title>Notes</title></head><body><main tabindex="-1"><h1>Notes</h1><p>Use the host controls to review your authorized notes.</p></main></body></html>`;

const notesOverview: McpWorkflowToolDefinition = withOpenAiEntrypoints(
  {
    name: 'notes_overview',
    description: 'Open the authorized item overview.',
    title: 'Notes',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    outputSchema: {
      type: 'object',
      properties: { state: { type: 'string' } },
      required: ['state'],
      additionalProperties: false,
    },
    effect: 'read',
    idempotent: true,
    openWorld: false,
    ui: { resourceUri: NOTE_RESOURCE_URI },
    async execute() {
      return {
        content: [{ type: 'text', text: 'Note overview is ready.' }],
        structuredContent: { state: 'ready' },
      };
    },
  },
  ['global'],
);

/**
 * Stateless SDK-v2 Streamable HTTP MCP endpoint for this app's own `Note`.
 * `runtime` supplies the request database, the bearer adapter for the profile
 * it resolves per request, and the principal binding. Locally the principal
 * is the signed session (user, authorized tenant, and permission slugs), or
 * an owner-minted bearer token from `smrt app token` for a local MCP client
 * such as the `smrt-mcp-bridge` stdio bridge. Hosted profiles verify a bearer
 * access token and map it through the runtime's membership-backed
 * `resolveMcpPrincipal` (pass an explicit `auth` built with
 * `createHostedMcpResourceAuth({ ..., resolvePrincipal })` to override it).
 * A bearer principal is bound into the request permission
 * context (under `database-rls`, its own RLS transaction) with its scopes
 * capped to live permissions. Every principal needs `notes.read`, so only
 * read-only tools are published until per-operation authorization exists;
 * browser requests from a foreign `Origin` are refused.
 */
export const POST = mountMcpAppRoute({
  runtime,
  models: [Note],
  requiredScopes: ['notes.read'],
  effects: ['read'],
  workflowTools: [notesOverview, ...createInferenceHistoryMcpTools(inferenceSettingsController()), createInferenceTranscriptMcpTool(() => runtime.database())],
  resources: [
    {
      uri: NOTE_RESOURCE_URI,
      version: 'v1',
      name: 'Notes',
      html: noteResourceHtml,
      csp: {},
      metadata: openAiDisplayMetadata({ availableDisplayModes: ['inline'] }),
    },
  ],
});
