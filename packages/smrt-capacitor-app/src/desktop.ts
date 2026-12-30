import {
  readTicketUnverified,
  ticketEndpoints,
} from '@happyvertical/smrt-connection-ticket';
import type { ConnectedDesktopTransport } from './connections-contract.js';

interface NativeDesktopReply {
  status: number;
  body: string;
  headers: Record<string, string>;
}

/** Native bridge for desktop pairing and pinned HTTP. The device token stays native. */
export interface SmrtDesktopPlugin {
  pair(options: {
    requestId: string;
    ticket: string;
    deviceName: string;
    endpoints: string[];
    pin: string;
  }): Promise<{ pairingId: string }>;
  request(options: {
    requestId: string;
    pairingId: string;
    path: string;
    method: string;
    headers: Record<string, string>;
    body?: string;
  }): Promise<NativeDesktopReply>;
  cancel(options: { requestId: string }): Promise<void>;
  forget(options: { pairingId: string }): Promise<void>;
}

/** Maximum request or response body for the Android desktop bridge. */
export const MAX_ANDROID_DESKTOP_BODY_BYTES = 16 * 1024 * 1024;

function desktopPlugin(): SmrtDesktopPlugin {
  const cap = (
    globalThis as {
      Capacitor?: {
        getPlatform?: () => string;
        isPluginAvailable?: (name: string) => boolean;
        Plugins?: { SmrtDesktop?: SmrtDesktopPlugin };
      };
    }
  ).Capacitor;
  const plugin = cap?.Plugins?.SmrtDesktop;
  if (
    !plugin ||
    cap?.getPlatform?.() !== 'android' ||
    cap?.isPluginAvailable?.('SmrtDesktop') !== true
  ) {
    throw new Error('Desktop pairing requires the installed Android app.');
  }
  return plugin;
}

async function encodeBody(
  body: BodyInit | null | undefined,
): Promise<string | undefined> {
  if (body == null) return undefined;
  let bytes: Uint8Array;
  if (typeof body === 'string') {
    if (body.length > MAX_ANDROID_DESKTOP_BODY_BYTES)
      throw new RangeError('Desktop request is too large.');
    bytes = new TextEncoder().encode(body);
  } else if (body instanceof Blob) {
    if (body.size > MAX_ANDROID_DESKTOP_BODY_BYTES)
      throw new RangeError('Desktop request is too large.');
    bytes = new Uint8Array(await body.arrayBuffer());
  } else {
    throw new TypeError('Desktop requests accept a string or Blob body.');
  }
  if (bytes.byteLength > MAX_ANDROID_DESKTOP_BODY_BYTES)
    throw new RangeError('Desktop request is too large.');
  const chunkSize = 8190;
  const encoded: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    encoded.push(
      btoa(String.fromCharCode(...bytes.subarray(offset, offset + chunkSize))),
    );
  }
  return encoded.join('');
}

async function withAbort<T>(
  plugin: SmrtDesktopPlugin,
  signal: AbortSignal | null | undefined,
  run: (requestId: string) => Promise<T>,
  onAbortedResult?: (result: T) => Promise<void>,
): Promise<T> {
  signal?.throwIfAborted();
  const requestId = crypto.randomUUID();
  const cancel = () => {
    void plugin.cancel({ requestId }).catch(() => undefined);
  };
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    const result = await run(requestId);
    if (signal?.aborted) await onAbortedResult?.(result);
    signal?.throwIfAborted();
    return result;
  } catch (error) {
    signal?.throwIfAborted();
    throw error;
  } finally {
    signal?.removeEventListener('abort', cancel);
  }
}

/** Adapt the installed Android bridge to the bundled connection runtime. */
export function createAndroidDesktopTransport(
  pluginOverride?: SmrtDesktopPlugin,
): ConnectedDesktopTransport {
  const native = () => pluginOverride ?? desktopPlugin();
  return {
    async pair(text, deviceName, signal) {
      const ticket = text.replace(/\s+/gu, '');
      const claims = readTicketUnverified(ticket);
      if (!claims.scope.includes('smrt.lan.pair')) {
        throw new TypeError('The ticket cannot pair a phone.');
      }
      const endpoints = ticketEndpoints(claims).filter((endpoint) => {
        const url = new URL(endpoint);
        return (
          (url.protocol === 'https:' || url.protocol === 'wss:') &&
          url.pathname === '/' &&
          !url.search
        );
      });
      if (endpoints.length === 0) {
        throw new TypeError('Desktop pairing needs a direct HTTPS address.');
      }
      const plugin = native();
      const pairing = await withAbort(
        plugin,
        signal,
        (requestId) =>
          plugin.pair({
            requestId,
            ticket,
            deviceName,
            endpoints,
            pin: claims.pin,
          }),
        (pairing) => plugin.forget(pairing),
      );
      return { ...pairing, pin: claims.pin };
    },
    async request(pairing, path, init) {
      let body: string | undefined;
      try {
        body = await encodeBody(init.body);
      } catch (error) {
        if (error instanceof RangeError)
          return new Response(null, { status: 413 });
        throw error;
      }
      const headers = Object.fromEntries(new Headers(init.headers));
      const plugin = native();
      const answer = await withAbort(plugin, init.signal, (requestId) =>
        plugin.request({
          requestId,
          pairingId: pairing.pairingId,
          path,
          method: init.method ?? 'GET',
          headers,
          body,
        }),
      );
      const bytes =
        init.method === 'HEAD' || [204, 205, 304].includes(answer.status)
          ? null
          : Uint8Array.from(atob(answer.body), (char) => char.charCodeAt(0));
      return new Response(bytes, {
        status: answer.status,
        headers: answer.headers,
      });
    },
    forget(pairing) {
      return native().forget({ pairingId: pairing.pairingId });
    },
  };
}
