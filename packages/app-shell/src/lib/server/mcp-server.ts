// The merged MCP server the /mcp route mounts: an `McpAppServer` whose catalog
// is the shell's tools plus the app's tools, with every list and call going
// through policy.ts. `tools/list` is never cached by clients (the catalog
// changes with each definition change).
import {
  McpAccessError,
  type McpAppPrincipal,
  type McpAppServer,
} from '@happyvertical/smrt-app-mcp';
import { dispatchTool, shellMcpServer } from './catalog.ts';
import { shellProfile } from './host.ts';
import { HttpError } from './http.ts';
import {
  ASK_HELP_TOOL,
  answerLocalHelp,
  describeLocalHelp,
  LOCAL_HELP_TARGETS_TOOL,
} from './local-help.ts';
import { productManual } from './manual.ts';
import { isOwner, PolicyError, type Principal } from './owner.ts';
import { ownerError, ownerSafe } from './owner-text.ts';
import { authorizeCall, mayUse, requireMayUse, toolsFor } from './policy.ts';
import { type CallScope, LIVE_SCOPE } from './target.ts';

function asPrincipal(p: McpAppPrincipal | null | undefined): Principal | null {
  if (!p?.id || !p.tenantId) return null;
  // Every key comes with a tenant binding and an identity. One whose identity
  // got lost on the way must not pass for the signed-in browser: it is nobody.
  if (p.tenantBinding && !p.identity) return null;
  return {
    id: p.id,
    tenantId: p.tenantId,
    scopes: p.scopes,
    kind: p.kind ?? 'unknown',
    ...(p.identity ? { identity: p.identity } : {}),
  };
}

function denied(error: unknown): never {
  error = ownerError(error, 'mcp');
  if (error instanceof PolicyError)
    throw new McpAccessError(
      error.status === 401 ? 401 : error.status,
      error.message,
    );
  throw error;
}

/**
 * Which copies one MCP endpoint serves. The /mcp route builds one server per
 * request-named scope (`?target=live|draft`, or `?scope=assistant`), so the
 * copy is fixed by the URL the client was configured with, never by state a
 * previous call left behind. Default: live.
 */
const LOCAL_HELP_TOOLS = [ASK_HELP_TOOL, LOCAL_HELP_TARGETS_TOOL];
const isLocalHelpTool = (name: string) =>
  LOCAL_HELP_TOOLS.some((tool) => tool.name === name);

export type ScopeResolver = (
  principal: Principal,
) => CallScope | Promise<CallScope>;

export function createShellMcpServer(
  resolveScope: ScopeResolver = () => LIVE_SCOPE,
  options: { tools?: 'none'; localHelp?: boolean } = {},
): McpAppServer {
  return {
    get serverInfo() {
      return shellMcpServer().serverInfo;
    },
    async getToolsListCacheHint() {
      return { ttlMs: 0, cacheScope: 'private' as const };
    },
    async listTools({ principal }) {
      if (options.tools === 'none') return [];
      const who = asPrincipal(principal);
      // A request without a principal lists nothing; the scope is only
      // resolved for someone who can see tools.
      const tools = await ownerSafe('mcp tools/list', async () =>
        toolsFor(who, who ? await resolveScope(who) : LIVE_SCOPE),
      );
      const includeHelp =
        options.localHelp &&
        who &&
        mayUse(who, ASK_HELP_TOOL.name) &&
        (await isOwner(who)) &&
        (await shellProfile()) === 'local' &&
        productManual();
      const advertised = includeHelp
        ? [
            ...tools.filter((tool) => !isLocalHelpTool(tool.name)),
            ...LOCAL_HELP_TOOLS,
          ]
        : tools;
      return advertised.map(
        ({ name, description, inputSchema, annotations }) => ({
          name,
          description,
          inputSchema,
          ...(annotations ? { annotations } : {}),
        }),
      ) as never;
    },
    async callTool({ name, arguments: args, principal, signal }) {
      if (options.tools === 'none')
        throw new McpAccessError(
          403,
          'Workbook planning cannot use app tools.',
        );
      const who = asPrincipal(principal);
      // The explicit Help operation is independent of the user's app catalog,
      // which would require opening the app definition and engine.
      if (options.localHelp && isLocalHelpTool(name)) {
        try {
          if (who) requireMayUse(who, name);
          const reply =
            name === ASK_HELP_TOOL.name
              ? await answerLocalHelp(who, args ?? {}, signal)
              : await describeLocalHelp(who, args ?? {});
          return {
            content: [{ type: 'text', text: JSON.stringify(reply) }],
            structuredContent: reply,
          };
        } catch (error) {
          if (error instanceof HttpError)
            throw new McpAccessError(error.status, error.message);
          denied(error);
        }
      }
      let tool: Awaited<ReturnType<typeof authorizeCall>>;
      let scope: CallScope = LIVE_SCOPE;
      try {
        scope = who ? await resolveScope(who) : LIVE_SCOPE;
        tool = await authorizeCall(who, name, scope);
      } catch (e) {
        denied(e);
      }
      const result = await ownerSafe('mcp tools/call', () =>
        dispatchTool(
          principal as McpAppPrincipal & { id: string },
          tool,
          args ?? {},
          scope,
        ),
      );
      // The host-only `pending` marker never goes to a client.
      const {
        pending: _pending,
        reportFailure: _reportFailure,
        ...wire
      } = result;
      return wire as never;
    },
  };
}
