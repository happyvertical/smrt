import { host } from '#lib/server/smrt.js';

/** Phone access: off until the owner turns it on. Owner only. */
export const { GET, PUT } = host.phones.state;
