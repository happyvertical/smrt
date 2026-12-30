/**
 * Types of `@happyvertical/smrt-app-shell/embed` (#5546). The runtime is
 * `build/embed.js` (`tools/embed-entry.js`, written by `svelte.config.js`),
 * which `package.json` maps beside these declarations; nothing imports this
 * file for its values.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import type {
  RemoteMcpOptions,
  RemoteWorkbookSourceCleanupResult,
  RemoteWorkbookSourceCleanupScope,
} from './remote-mcp-contract.js';
import type {
  Drain,
  DrainCall,
  ShutdownResult,
  ShutdownStep,
  StepStatus,
} from './shutdown.ts';

export type {
  RemoteMcpEligibility,
  RemoteMcpOptions,
  RemoteWorkbookSourceCleanupResult,
  RemoteWorkbookSourceCleanupScope,
} from './remote-mcp-contract.js';
export type { Drain, DrainCall, ShutdownResult, ShutdownStep, StepStatus };

/** Request listener for `http.createServer`, or middleware for Express/Connect/Polka. */
export declare const handler: (
  req: IncomingMessage,
  res: ServerResponse,
  next?: (error?: unknown) => void,
) => unknown;

/** Resolve the browser's live session row ID for a trusted in-process host. */
export declare function getVerifiedSessionId(
  req: IncomingMessage,
): Promise<string | null>;

/**
 * Stop taking new work and close the shell: end event streams, wait for
 * running imports, close every open app. Does not close a listener, install a
 * signal handler or exit. Call it after your readiness endpoint answers 503.
 * Safe to call twice (the same promise); never rejects; resolves by the
 * `SMRT_APP_SHELL_SHUTDOWN_MS` deadline (default 30 s) plus one second.
 */
export declare const drain: Drain;

/**
 * Opt the local desktop owner's account menu into the host-owned
 * `/_desktop/support` link. Call after importing and before serving requests.
 * The host serves the destination on the same listener.
 */
export declare function enableDesktopSupportMenu(
  options?: import('./embed-slot.js').DesktopSupportMenuOptions,
): void;

/** Configure the cloud remote MCP resource once, before serving requests. */
export declare function configureRemoteMcp(
  options: RemoteMcpOptions,
): Promise<void>;

/**
 * Erase the expired private workbook source for one exact cloud tenant,
 * current owner and app. A cleared or absent result confirms no private
 * workbook source remains. An unexpired result permits a later retry.
 */
export declare function cleanupExpiredRemoteWorkbookSource(
  scope: RemoteWorkbookSourceCleanupScope,
): Promise<RemoteWorkbookSourceCleanupResult>;
