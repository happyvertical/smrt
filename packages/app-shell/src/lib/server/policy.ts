// ONE policy for every tool surface (the /mcp route, the assistant's tool
// allow-list). The owner sees and calls everything in the merged catalog. An
// ACTIVE staff member (#5197) sees only the app's record tools their grants
// allow (no shell or builder tool), run as the staff principal; anyone else
// sees nothing and every call is refused. Risky app tools are not
// refused here: the call is accepted and turned into an Approval (builder.ts).
//
// A key does only what it was made for, whoever holds it: `mayUse` limits each
// tool by the key's own permissions, for listing and calling alike. The
// signed-in browser and the in-app assistant carry no key and are not limited.
//
// The assistant worker reuses these two functions as its allow-list:
//   toolsFor(principal)          the tools this principal may see (owner: all)
//   authorizeCall(principal, n)  the tool, or a PolicyError (401/403/404)
import type { McpAppPrincipal } from '@happyvertical/smrt-app-mcp';
import { ASSISTANT_USE_PERMISSION } from './agent-cli/settings.ts';
import { allowsAppearanceMcp, isAppearanceTool } from './appearance.ts';
import { allowsBackupMcp, isBackupTool } from './backup.ts';
import {
  type CatalogResponse,
  type CatalogTool,
  dispatchTool,
  listCatalog,
  listStaffCatalog,
} from './catalog.ts';
import {
  allowsManagedModelMcp,
  isManagedModelTool,
} from './managed-model-tools.ts';
import { isOwner, PolicyError, type Principal, staffRoleOf } from './owner.ts';
import { allowsPhoneAccessMcp, isPhoneAccessTool } from './phone-access.ts';
import { type CallScope, LIVE_SCOPE } from './target.ts';

function asMcp(principal: Principal): McpAppPrincipal {
  return {
    id: principal.id,
    tenantId: principal.tenantId,
    kind: 'human',
    scopes: [...(principal.scopes ?? [])],
    ...(principal.identity ? { identity: principal.identity } : {}),
  };
}

/**
 * May this principal's key use this tool? Appearance, on-device model, phone
 * and backup tools each need their own permission on the key; every other
 * tool, the app's record tools and Help included, needs `assistant.use`.
 * Always yes for tools of the second kind when there is no key.
 */
export function mayUse(principal: Principal, name: string): boolean {
  const who = { ...asMcp(principal), kind: principal.kind ?? 'human' };
  if (isAppearanceTool(name)) return allowsAppearanceMcp(who);
  if (isManagedModelTool(name)) return allowsManagedModelMcp(who);
  if (isPhoneAccessTool(name)) return allowsPhoneAccessMcp(who);
  if (isBackupTool(name)) return allowsBackupMcp(who);
  return (
    !principal.identity ||
    principal.scopes?.includes(ASSISTANT_USE_PERMISSION) === true
  );
}

/** {@link mayUse}, or a 403. */
export function requireMayUse(principal: Principal, name: string): void {
  if (!mayUse(principal, name))
    throw new PolicyError(403, 'this connection may not use this tool');
}

/**
 * The tools this principal may see: all for the owner, the granted record
 * tools for staff, nothing for anyone else, less what their key does not
 * cover. `scope` names the copies the request is about (default: live); it
 * picks which copy's app tools are listed.
 */
export async function toolsFor(
  principal: Principal | null | undefined,
  scope: CallScope = LIVE_SCOPE,
): Promise<CatalogTool[]> {
  if (!principal) return [];
  const covered = (tools: CatalogTool[]) =>
    tools.filter((tool) => mayUse(principal, tool.name));
  if (await isOwner(principal))
    return covered(await listCatalog(asMcp(principal), scope));
  if ((await staffRoleOf(principal)) !== null)
    return covered(await listStaffCatalog(asMcp(principal)));
  return [];
}

/**
 * Check a call before dispatch and return the catalog entry it resolves to.
 * Throws {@link PolicyError}: 401 without a principal, 403 for a non-owner,
 * 403 for a name their key does not cover or that is not in their catalog.
 */
export async function authorizeCall(
  principal: Principal | null | undefined,
  name: string,
  scope: CallScope = LIVE_SCOPE,
): Promise<CatalogTool> {
  if (!principal?.id || !principal.tenantId)
    throw new PolicyError(401, 'sign in first');
  requireMayUse(principal, name);
  if (!(await isOwner(principal))) {
    if ((await staffRoleOf(principal)) === null)
      throw new PolicyError(403, 'only the owner can use these tools');
    const staffTool = (await listStaffCatalog(asMcp(principal))).find(
      (t) => t.name === name,
    );
    if (!staffTool) throw new PolicyError(403, 'unknown tool');
    return staffTool;
  }
  const tool = (await listCatalog(asMcp(principal), scope)).find(
    (t) => t.name === name,
  );
  if (!tool) throw new PolicyError(403, 'unknown tool');
  return tool;
}

/** Authorize and run one call: the assistant's and /mcp's single entry. */
export async function callTool(
  principal: Principal | null | undefined,
  name: string,
  args: Record<string, unknown> = {},
  scope: CallScope = LIVE_SCOPE,
): Promise<CatalogResponse> {
  const tool = await authorizeCall(principal, name, scope);
  return dispatchTool(
    asMcp(principal as Principal) as never,
    tool,
    args,
    scope,
  );
}

export { asMcp as toMcpPrincipal };
