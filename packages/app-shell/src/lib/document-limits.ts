/**
 * The largest PDF document intake takes (the intake's own limit; a test pins
 * the two equal) and the request that carries it, which adds the multipart
 * framing. The adapter-node startup wrapper accepts the larger of this and
 * the workbook import ceiling; every route still enforces its own.
 */
export const DOCUMENT_MAX_BYTES = 50 * 1024 * 1024;
export const DOCUMENT_BODY_MAX_BYTES = DOCUMENT_MAX_BYTES + 512 * 1024;
