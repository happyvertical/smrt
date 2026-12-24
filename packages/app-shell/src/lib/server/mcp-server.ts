// The merged MCP server the /mcp route mounts: an `McpAppServer` whose catalog
// is the shell's tools plus the app's tools, with every list and call going
// through policy.ts. `tools/list` is never cached by clients (the catalog
// changes with each definition change).
import {
  McpAccessError,
  type McpAppPrincipal,
  type McpAppServer,
} from '@happyvertical/smrt-app-mcp';
import { allowsAppearanceMcp, isAppearanceTool } from './appearance.ts';
import { allowsBackupMcp, isBackupTool } from './backup.ts';
import { dispatchTool, shellMcpServer } from './catalog.ts';
import { shellProfile } from './host.ts';
import { HttpError } from './http.ts';
import {
  ASK_HELP_TOOL,
  answerLocalHelp,
  describeLocalHelp,
  LOCAL_HELP_TARGETS_TOOL,
} from './local-help.ts';
import {
  allowsManagedModelMcp,
  isManagedModelTool,
} from './managed-model-tools.ts';
import { productManual } from './manual.ts';
import { isOwner, PolicyError, type Principal } from './owner.ts';
import { ownerError, ownerSafe } from './owner-text.ts';
import { allowsPhoneAccessMcp, isPhoneAccessTool } from './phone-access.ts';
import { authorizeCall, toolsFor } from './policy.ts';
import { type CallScope, LIVE_SCOPE } from './target.ts';

function asPrincipal(p: McpAppPrincipal | null | undefined) {
  return p?.id && p.tenantId
    ? { id: p.id, tenantId: p.tenantId, scopes: p.scopes }
    : null;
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
        (await isOwner(who)) &&
        (await shellProfile()) === 'local' &&
        productManual();
      const advertised = includeHelp
        ? [
            ...tools.filter((tool) => !isLocalHelpTool(tool.name)),
            ...LOCAL_HELP_TOOLS,
          ]
        : tools;
      return advertised
        .filter(
          (tool) =>
            !isAppearanceTool(tool.name) ||
            (principal && allowsAppearanceMcp(principal)),
        )
        .filter(
          (tool) =>
            !isManagedModelTool(tool.name) ||
            (principal && allowsManagedModelMcp(principal)),
        )
        .filter(
          (tool) =>
            !isPhoneAccessTool(tool.name) ||
            (principal && allowsPhoneAccessMcp(principal)),
        )
        .filter(
          (tool) =>
            !isBackupTool(tool.name) ||
            (principal && allowsBackupMcp(principal)),
        )
        .map(({ name, description, inputSchema, annotations }) => ({
          name,
          description,
          inputSchema,
          ...(annotations ? { annotations } : {}),
        })) as never;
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
        if (
          principal &&
          isAppearanceTool(name) &&
          !allowsAppearanceMcp(principal)
        )
          throw new PolicyError(403, 'appearance tool unavailable');
        if (
          principal &&
          isManagedModelTool(name) &&
          !allowsManagedModelMcp(principal)
        )
          throw new PolicyError(403, 'managed model tool unavailable');
        if (
          principal &&
          isPhoneAccessTool(name) &&
          !allowsPhoneAccessMcp(principal)
        )
          throw new PolicyError(403, 'phone access tool unavailable');
        if (principal && isBackupTool(name) && !allowsBackupMcp(principal))
          throw new PolicyError(403, 'backup tool unavailable');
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
