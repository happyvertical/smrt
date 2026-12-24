/**
 * The same event as a plain page read. SvelteKit draws the page again with the
 * form's own POST event after an action, and a status route that answers only
 * GET would refuse it. Session, cookies and locals are unchanged.
 */
export function asPageRead<E extends { request: Request; url: URL }>(
  event: E,
): E {
  const headers = new Headers(event.request.headers);
  for (const name of ['content-length', 'content-type', 'transfer-encoding'])
    headers.delete(name);
  return Object.create(event, {
    request: {
      value: new Request(event.url, { headers, signal: event.request.signal }),
      enumerable: true,
    },
  }) as E;
}
