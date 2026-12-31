// Addresses of document intake (#6711), for the pages. The server names the
// same base in `lib/server/documents.ts`; a test pins them equal.

/** Where the owner's document routes are mounted. */
export const DOCUMENTS_API_BASE = '/api/shell/documents';

/** The page of one document. */
export const documentHref = (itemId: string): string =>
  `/documents/${encodeURIComponent(itemId)}`;

/** Where the owner's choice about AI for one document is read and saved. */
export const documentShareUrl = (itemId: string): string =>
  `${DOCUMENTS_API_BASE}/items/${encodeURIComponent(itemId)}/share`;
