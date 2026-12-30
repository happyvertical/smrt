import type { McpSelfIssuer } from '@happyvertical/smrt-app-mcp/auth';
import type { SmrtOAuthAuthorizationService } from '@happyvertical/smrt-users';

export const REMOTE_MCP_SCOPE = 'app-shell.remote';
export const REMOTE_MCP_PATH = '/mcp/remote';
export const REMOTE_MCP_METADATA_PATH =
  '/.well-known/oauth-protected-resource/mcp/remote';

export type RemoteMcpEligibility = (input: {
  tenantId: string;
  userId: string;
  toolName: string;
}) => boolean | Promise<boolean>;

/** Exact owner and app for a host's workbook-retention job. */
export interface RemoteWorkbookSourceCleanupScope {
  tenantId: string;
  userId: string;
  appId: string;
}
export type RemoteWorkbookSourceCleanupResult =
  | 'cleared'
  | 'absent'
  | 'unexpired';

/** Operator opt-in through the published `./embed` entry. */
export interface RemoteMcpOptions {
  /** Exact public HTTPS resource (audience), including `/mcp/remote`. */
  resource: string;
  /** The SDK authorization server used by the host's OAuth endpoints. */
  server: {
    discovery(): { readonly issuer: string };
    verifyAccessToken: McpSelfIssuer['verifyAccessToken'];
  };
  /** The SMRT consent service used by the host's OAuth endpoints. */
  authorization: Pick<
    SmrtOAuthAuthorizationService,
    'validateAccessTokenClaims' | 'validateDurableAccessTokenClaims'
  >;
  /** A single consent mode for this resource. Defaults to session-bound. */
  consent?: 'session' | 'durable';
  /** Checked live for each listed or called tool. Only exact `true` allows. */
  isEligible: RemoteMcpEligibility;
  /** Exact HTTPS origins allowed to serve workbook attachments. */
  workbookDownloadOrigins?: readonly string[];
}
