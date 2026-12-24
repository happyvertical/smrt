import { host } from '#lib/server/smrt.js';

/** Prepare a restore for the next start, or forget it. */
export const { POST, DELETE } = host.backup.restore;
