/**
 * A local service said no, for a reason the caller may read. `status` is the
 * HTTP answer; the message holds no path, key or other internal detail.
 */
export class LocalServiceRefusal extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** A JSON answer that nothing keeps. */
export function serviceJson(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json',
      'cache-control': 'no-store',
    },
  });
}

/** The verified owner a service acts for. */
export interface LocalServiceOwner {
  id: string;
  tenantId: string;
}

/** What a tool call says about its caller; `smrt-app-mcp`'s principal fits. */
export interface LocalServiceCaller {
  kind?: string;
  /** Set for a bearer client; absent for the owner's own session. */
  identity?: unknown;
  scopes?: readonly string[];
}

/** Bearer clients need an explicit settings grant as well as live ownership. */
export const mayUseServiceTools = (
  caller: LocalServiceCaller,
  permission: string,
): boolean =>
  caller.kind === 'human' &&
  (!caller.identity || caller.scopes?.includes(permission) === true);

/** The app has no such service here (a hosted app): nothing to report. */
export const isNotOffered = (error: unknown): boolean =>
  (error as { code?: unknown } | null)?.code === 'not_found';
