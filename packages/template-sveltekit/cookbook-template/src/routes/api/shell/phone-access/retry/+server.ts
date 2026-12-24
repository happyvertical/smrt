import { host } from '#lib/server/smrt.js';

/** Start phone access again after a problem. */
export const { POST } = host.phones.retry;
