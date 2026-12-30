/**
 * The hand-over between the server bundle and the package's build entries
 * (#5546). `hooks.server.ts` runs inside the SvelteKit server bundle, and
 * `build/embed.js` / `build/index.js` sit beside it as separate modules, so a
 * module-level import cannot reach the bundle's copy of the shell state. The
 * bundle publishes its host controls under a registry symbol and the entries
 * read them after the handler has initialised.
 */
import type { SmrtSvelteKitRuntime } from '@happyvertical/smrt-app-runtime/sveltekit';
import type { LanRequestHandler } from '@happyvertical/smrt-desktop/lan';
import type {
  RemoteMcpOptions,
  RemoteWorkbookSourceCleanupResult,
  RemoteWorkbookSourceCleanupScope,
} from './remote-mcp-contract.js';
import type { Drain } from './shutdown.js';

/** `Symbol.for` key shared with `tools/embed-entry.js`. */
export const EMBED_SLOT = Symbol.for('@happyvertical/smrt-app-shell/embed');

/** Local desktop owner-menu and layout options for an embedded host. */
export interface DesktopSupportMenuOptions {
  /** Start with the bottom footer hidden. The user's Layout setting can show it. */
  hideFooterByDefault?: boolean;
}

export interface EmbedSlot {
  drain: Drain;
  getVerifiedSessionId: SmrtSvelteKitRuntime['getVerifiedSessionId'];
  enableDesktopSupportMenu(options?: DesktopSupportMenuOptions): void;
  configureRemoteMcp(options: RemoteMcpOptions): Promise<void>;
  cleanupExpiredRemoteWorkbookSource(
    scope: RemoteWorkbookSourceCleanupScope,
  ): Promise<RemoteWorkbookSourceCleanupResult>;
  /**
   * The operator commands (`operator.ts`), for `build/operator.js` only
   * (#5193): the exit code of one command line, run inside the bundle's shell.
   */
  operator?: {
    run(argv: readonly string[]): Promise<number>;
  };
  /**
   * Phone access (`phone-access.ts`), local profile only (#6447): the entry
   * hands over adapter-node's handler, which the bundle cannot reach itself.
   * Never rejects; the entry does not wait for it.
   */
  servePhones?(handler: LanRequestHandler): Promise<void>;
}

let desktopSupportMenu: DesktopSupportMenuOptions | undefined;

/** The trusted host's opt-in, set through the embed entry before serving. */
export function desktopSupportMenuOptions():
  | DesktopSupportMenuOptions
  | undefined {
  return desktopSupportMenu;
}

async function remoteMcpUnavailable(): Promise<never> {
  throw new Error('Remote MCP is unavailable in this process.');
}

export function registerEmbeddedDrain(
  drain: Drain,
  operator?: EmbedSlot['operator'],
  servePhones?: EmbedSlot['servePhones'],
  hostControls: Pick<
    EmbedSlot,
    | 'getVerifiedSessionId'
    | 'configureRemoteMcp'
    | 'cleanupExpiredRemoteWorkbookSource'
  > = {
    getVerifiedSessionId: async () => null,
    configureRemoteMcp: remoteMcpUnavailable,
    cleanupExpiredRemoteWorkbookSource: remoteMcpUnavailable,
  },
): void {
  (globalThis as Record<symbol, unknown>)[EMBED_SLOT] = {
    drain,
    ...hostControls,
    enableDesktopSupportMenu: (options) => {
      desktopSupportMenu ??= {
        hideFooterByDefault: options?.hideFooterByDefault,
      };
    },
    ...(operator ? { operator } : {}),
    ...(servePhones ? { servePhones } : {}),
  } satisfies EmbedSlot;
}
