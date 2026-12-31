// Document intake, for the owner's own browser session only
// (`#lib/server/documents.ts`): a bearer credential, an agent, a paired phone
// and anyone who is not the owner are refused, and the hosted app answers 404.
//
//   GET  /api/shell/documents/items                          list
//   POST /api/shell/documents/items                          add one PDF (multipart `file`)
//   GET  /api/shell/documents/items/:id                      one document
//   POST /api/shell/documents/items/:id/resolve              close as handled (If-Match)
//   GET  /api/shell/documents/items/:id/evidence/:evidenceId the stored original
//   GET  /api/shell/documents/items/:id/share                may online AI read it
//   POST /api/shell/documents/items/:id/share                {"on": true|false}
//
// Answers carry a status and a stable code, never a message from below.
import {
  intakeFailureResponse,
  intakeJson,
} from '@happyvertical/smrt-ingestion/local-intake';
import {
  DOCUMENTS_API_BASE,
  documentSession,
  documentShared,
  handleDocumentsApi,
  IntakeError,
  shareDocument,
} from '#lib/server/documents.js';
import { guarded, ownerOf } from '#lib/server/http.js';
import type { RequestHandler } from './$types';

const SHARE = new RegExp(
  `^${DOCUMENTS_API_BASE}/items/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/share$`,
  'i',
);
/** `{"on": true}` and nothing near this size is anything else. */
const MAX_SHARE_BYTES = 64;

const respond: RequestHandler = guarded(async (event) => {
  // Nobody is a 401 and anyone but the owner a 403, as on every shell route,
  // before anything says whether documents are on here. Then the owner's own
  // browser session (`documentSession`), before a method, a header or a body
  // is looked at.
  await ownerOf(event);
  try {
    await documentSession(event, event.request.method !== 'GET');
  } catch (error) {
    return intakeFailureResponse(error);
  }
  const share = SHARE.exec(event.url.pathname.replace(/\/+$/, ''));
  if (!share) return handleDocumentsApi(event);
  try {
    // A cross-site request the browser itself labels as such is refused.
    const site = event.request.headers.get('sec-fetch-site');
    if (site && site !== 'same-origin' && site !== 'none')
      throw new IntakeError('forbidden', 'Only the owner can do this.');
    if (event.request.method === 'GET')
      return intakeJson({ shared: await documentShared(event, share[1]) });
    if (
      !/^application\/json\b/i.test(
        event.request.headers.get('content-type') ?? '',
      )
    )
      throw new IntakeError('unsupported', 'Send JSON.');
    // Never buffer more than the choice itself: the server's body limit is the
    // size of a document.
    if (
      !(Number(event.request.headers.get('content-length')) <= MAX_SHARE_BYTES)
    )
      throw new IntakeError('invalid', 'That request could not be read.');
    const text = await event.request.text();
    let on: unknown;
    try {
      if (text.length > MAX_SHARE_BYTES) throw new Error('too large');
      on = (JSON.parse(text) as { on?: unknown } | null)?.on;
    } catch {
      throw new IntakeError('invalid', 'That request could not be read.');
    }
    if (typeof on !== 'boolean')
      throw new IntakeError('invalid', 'That request could not be read.');
    await shareDocument(event, share[1], on);
    return intakeJson({ shared: on });
  } catch (error) {
    return intakeFailureResponse(error);
  }
});

export const GET = respond;
export const POST = respond;
