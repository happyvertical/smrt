import { host } from '#lib/server/smrt.js';

/** Connect this computer to the hosted service, or disconnect it. */
export const { POST, DELETE } = host.backup.account;
