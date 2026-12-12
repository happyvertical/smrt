/**
 * `POST /mcp`: the one MCP endpoint (Streamable HTTP, stateless). Its catalog
 * is the shell's generated tools (App builder methods, Approval.decide and
 * pending) plus the user app's generated tools, under one policy
 * (`#lib/server/policy`): the owner has all of it; a staff member (#5197) has
 * only the app's record tools their grants allow, run as their own principal,
 * and no shell or builder tool. Risky calls (`<model>_delete`, risky builder
 * methods) return `pending_approval` and wait for the owner.
 *
 * The scope is named by the URL a client was configured with, never by state
 * an earlier call left behind:
 *   /mcp                  the live app (default). Record tools work on live;
 *                         every structural tool becomes a change waiting for
 *                         the owner (builder tools never reach live).
 *   /mcp?scope=assistant  the assistant's split, resolved per call from the
 *                         owner's state.
 *   /mcp?scope=import-plan  private workbook planning: no tools; every call denied.
 * `?target=` is refused (400), and anything else is a 400 too.
 *
 * Auth: the owner's session cookie, or an owner-minted local MCP token
 * (`Authorization: Bearer`). `tools/list` is not cached by clients: the
 * catalog changes with each definition change. This transport is stateless,
 * so `notifications/tools/list_changed` cannot be pushed here; live clients
 * (the UI, the assistant) learn of changes from `GET /api/events`.
 */
import { createHostedMcpResourceAuth } from '@happyvertical/smrt-app-mcp/auth';
import {
  mountMcpRoute,
  principalFromSessionLocals,
} from '@happyvertical/smrt-app-mcp/sveltekit';
import { assistantScope } from '#lib/server/assistant/scope.js';
import { errorResponse } from '#lib/server/http.js';
import { createShellMcpServer } from '#lib/server/mcp-server.js';
import { runtime } from '#lib/server/smrt.js';
import { mcpScopeKey, scopeFor } from '#lib/server/target.js';
import type { RequestHandler } from './$types';

const auth = createHostedMcpResourceAuth({ profile: 'local', runtime });

function mount(
  resolve: Parameters<typeof createShellMcpServer>[0],
  options?: Parameters<typeof createShellMcpServer>[1],
) {
  return mountMcpRoute(createShellMcpServer(resolve, options), {
    checkOrigin: true,
    resolvePrincipal: principalFromSessionLocals,
    auth,
    bindPrincipal: (principal, run) => runtime.runAsPrincipal(principal, run),
  });
}

type Handler = ReturnType<typeof mount>;
const handlers: Record<'live' | 'assistant' | 'import-plan', Handler> = {
  live: mount(() => scopeFor('live'), { localHelp: true }),
  assistant: mount((principal) => assistantScope(principal)),
  'import-plan': mount(() => scopeFor('live'), { tools: 'none' }),
};

export const POST: RequestHandler = (event) => {
  let handler: Handler;
  try {
    handler = handlers[mcpScopeKey(event.url.searchParams)];
  } catch (error) {
    return Promise.resolve(errorResponse(error));
  }
  return handler(event as never);
};
