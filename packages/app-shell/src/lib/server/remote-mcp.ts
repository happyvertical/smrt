import { createMcpResourceAuth } from '@happyvertical/smrt-app-mcp/auth';
import {
  mountMcpProtectedResourceMetadataRoute,
  mountMcpRoute,
} from '@happyvertical/smrt-app-mcp/sveltekit';
import {
  HttpBadRequestError,
  HttpPayloadTooLargeError,
  readBoundedBody,
} from '@happyvertical/smrt-core/http';
import { withSystemContext } from '@happyvertical/smrt-tenancy';
import type { RequestEvent } from '@sveltejs/kit';
import { shellProfile } from './host.ts';
import { isOwner } from './owner.ts';
import {
  REMOTE_MCP_METADATA_PATH,
  REMOTE_MCP_PATH,
  REMOTE_MCP_SCOPE,
  type RemoteMcpOptions,
} from './remote-mcp-contract.ts';
import { createRemoteMcpServer } from './remote-mcp-tools.ts';
import { runtime } from './smrt.ts';

const REMOTE_MCP_MAX_BODY_BYTES = 24 * 1024;

function createRemoteMcp(options: RemoteMcpOptions) {
  const {
    resource,
    server,
    authorization,
    isEligible,
    workbookDownloadOrigins,
    consent = 'session',
  } = options;
  const url = new URL(resource);
  if (resource !== `${url.origin}${REMOTE_MCP_PATH}`) {
    throw new TypeError(
      `Remote MCP requires an exact HTTPS ${REMOTE_MCP_PATH} resource.`,
    );
  }
  if (typeof isEligible !== 'function') {
    throw new TypeError('Remote MCP requires a live eligibility callback.');
  }
  if (consent !== 'session' && consent !== 'durable') {
    throw new TypeError('Remote MCP requires a supported consent mode.');
  }
  const issuer = server.discovery().issuer;
  const auth = createMcpResourceAuth({
    profile: 'cloud',
    resource,
    issuer,
    scopes: [REMOTE_MCP_SCOPE],
    // In-process verification uses the SDK server's own key and revocation store.
    algorithms: ['RS256', 'ES256'],
    selfIssuer: {
      issuer,
      async verifyAccessToken(token, audience) {
        const claims = await server.verifyAccessToken(token, audience);
        if (claims.iss !== issuer || claims.aud !== resource) {
          throw new Error(
            'Remote MCP requires the exact token audience and issuer.',
          );
        }
        return claims;
      },
      async validateGrant(claims) {
        if (claims.scope !== REMOTE_MCP_SCOPE) return false;
        return withSystemContext(async () => {
          // The SMRT service checks the live consent, session or durable
          // authority, and scope bindings. Use only the configured grant mode.
          const payload = { ...claims };
          const session =
            consent === 'session'
              ? await authorization.validateAccessTokenClaims(payload)
              : null;
          const durable =
            consent === 'durable'
              ? await authorization.validateDurableAccessTokenClaims(payload)
              : null;
          const id = session?.user.id ?? durable?.subject;
          const tenantId = session?.tenantId ?? durable?.tenantId;
          return (
            !!id &&
            !!tenantId &&
            id === claims.sub &&
            tenantId === claims.tenant_id
          );
        });
      },
    },
    async resolvePrincipal({ claims }) {
      // The shared bearer adapter calls this only after the subject and tenant
      // have been matched against the current grant above.
      const id = claims?.sub;
      const tenantId = claims?.tenant_id;
      return typeof id === 'string' && typeof tenantId === 'string'
        ? { id, tenantId, kind: 'human', tenantBinding: 'direct' }
        : null;
    },
  });
  const mcp = createRemoteMcpServer(
    isEligible,
    url.origin,
    workbookDownloadOrigins,
  );
  const metadata = mountMcpProtectedResourceMetadataRoute(auth);
  return {
    origin: url.origin,
    metadata,
    async post(event: RequestEvent) {
      let body: Uint8Array<ArrayBuffer>;
      try {
        body = new Uint8Array(
          await readBoundedBody(event.request, REMOTE_MCP_MAX_BODY_BYTES),
        );
      } catch (error) {
        if (error instanceof HttpPayloadTooLargeError) return rejected(413);
        if (error instanceof HttpBadRequestError) return rejected(400);
        throw error;
      }
      const { selectedTenantId, selectedTenantSlug } = event.locals;
      const handler = mountMcpRoute(mcp, {
        auth,
        checkOrigin: true,
        legacy: 'stateless',
        resolvePrincipal: () => null,
        bindPrincipal: (principal, run) => {
          if (
            (selectedTenantId || selectedTenantSlug) &&
            selectedTenantId !== principal.tenantId
          ) {
            throw new Error('Remote MCP tenant mismatch.');
          }
          return runtime.runAsPrincipal(principal, async (bound) => {
            if (
              !bound.tenantId ||
              !(await isOwner({ id: bound.id, tenantId: bound.tenantId }))
            ) {
              throw new Error('Remote MCP requires the current owner.');
            }
            // The runtime binds the direct live membership and caps its RBAC
            // context. Dispatch separately keeps the verified OAuth scope.
            return run();
          });
        },
      });
      const request = new Request(event.request.url, {
        method: 'POST',
        headers: event.request.headers,
        signal: event.request.signal,
        body,
      });
      const response = await handler({ request, url: event.url });
      response.headers.set('Cache-Control', 'no-store');
      return response;
    },
  };
}

let installed: ReturnType<typeof createRemoteMcp> | undefined;

export async function configureRemoteMcp(
  options: RemoteMcpOptions,
): Promise<void> {
  if ((await shellProfile()) !== 'cloud') {
    throw new Error('Remote MCP is available only in the cloud profile.');
  }
  if (installed) throw new Error('Remote MCP has already been configured.');
  installed = createRemoteMcp(options);
}

async function remoteFor(event: RequestEvent, path: string) {
  if (
    !installed ||
    event.url.origin !== installed.origin ||
    event.url.pathname !== path ||
    event.url.search ||
    (await shellProfile()) !== 'cloud'
  )
    return null;
  return installed;
}

function rejected(status: number): Response {
  return new Response(null, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  });
}

export const remoteMcpRoutes = {
  async post(event: RequestEvent): Promise<Response> {
    const remote = await remoteFor(event, REMOTE_MCP_PATH);
    return remote ? remote.post(event) : rejected(404);
  },
  async metadata(event: RequestEvent): Promise<Response> {
    const remote = await remoteFor(event, REMOTE_MCP_METADATA_PATH);
    return remote
      ? remote.metadata({ request: event.request, url: event.url })
      : rejected(404);
  },
};
