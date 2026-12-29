import type { RequestEvent } from '@sveltejs/kit';
import { origin } from './nativeCookbookApp.js';
import type { application } from './nativeCookbookApp.js';
import { pdf } from './pdf.js';

type App = Awaited<ReturnType<typeof application>>;

export interface IntakeRequestOptions {
  /** The owner's session cookie (default), a wrong one, or none. */
  session?: 'owner' | 'none' | 'forged';
  /** Sent as the Origin header; `null` omits it. */
  origin?: string | null;
  headers?: Record<string, string>;
  /** Replaces the multipart body. */
  body?: BodyInit;
  contentType?: string;
}

/** A browser request to a host route, as the host's real handler sees it. */
export function intakeEvent(
  app: App,
  path: string,
  method: 'GET' | 'POST',
  options: IntakeRequestOptions = {},
  body?: BodyInit,
): RequestEvent {
  const url = new URL(path, origin);
  const sent = options.origin === undefined ? origin : options.origin;
  const sid =
    options.session === 'none'
      ? undefined
      : options.session === 'forged'
        ? 'not-a-session'
        : app.owner.sessionToken;
  return {
    url,
    request: new Request(url, {
      method,
      headers: {
        host: url.host,
        ...(sent === null ? {} : { origin: sent }),
        ...(options.contentType ? { 'content-type': options.contentType } : {}),
        ...options.headers,
      },
      ...(body === undefined ? {} : { body }),
    }),
    params: {},
    locals: {},
    cookies: {
      get: (name: string) => (name === 'sid' ? sid : undefined),
      getAll: () => [],
    },
    getClientAddress: () => '127.0.0.1',
    route: { id: null },
  } as unknown as RequestEvent;
}

/** Post one file to `host.intake.upload` and return the raw response. */
export async function uploadFile(
  app: App,
  file: { bytes: Uint8Array; name: string } | { pages: string[]; name?: string },
  options: IntakeRequestOptions = {},
) {
  const host = app.host();
  const form = new FormData();
  const bytes = 'bytes' in file ? file.bytes : pdf(file.pages);
  form.set(
    'file',
    new File([bytes], file.name ?? 'document.pdf', {
      type: 'application/pdf',
    }),
  );
  const event = intakeEvent(app, '/fixture/intake', 'POST', options, options.body ?? form);
  return host.handle({
    event,
    resolve: async (owned) => host.intake.upload(owned),
  });
}

/** One item's state and text, read through the owner's session. */
export async function readItem(app: App, id: string) {
  const host = app.host();
  const event = intakeEvent(app, '/fixture/intake', 'GET');
  return host.handle({
    event,
    resolve: async (owned) => {
      try {
        return Response.json(await host.intake.get(owned, id));
      } catch (error) {
        const code = (error as { code?: string }).code ?? 'error';
        return Response.json({ code }, { status: code === 'forbidden' ? 403 : 503 });
      }
    },
  });
}

/** One request to the owner's JSON transport (`/api/intake/**`), as the host's real handler sees it. */
export async function intakeApi(
  app: App,
  path: string,
  method: 'GET' | 'POST' = 'GET',
  options: IntakeRequestOptions = {},
  body?: BodyInit,
) {
  const host = app.host();
  const event = intakeEvent(app, path, method, options, body ?? options.body);
  return host.handle({
    event,
    resolve: async (owned) => host.intake.api(owned),
  });
}

/** The nav's attention state and the owner's full queue, read through the host as the page loads would. */
export async function attentionOf(app: App, options: IntakeRequestOptions = {}) {
  const host = app.host();
  const event = intakeEvent(app, '/fixture/attention', 'GET', options);
  return host.handle({
    event,
    resolve: async (owned) =>
      Response.json({
        state: await host.attention.state(owned),
        list: await host.attention.list(owned).catch(() => null),
      }),
  }).then(
    (response) =>
      response.json() as Promise<{
        state: { ok: boolean; count?: number } | null;
        list: {
          items: Array<{
            id: string;
            title: string;
            href: string;
            data: Record<string, unknown>;
          }>;
          unavailable: string[];
        } | null;
      }>,
  );
}
