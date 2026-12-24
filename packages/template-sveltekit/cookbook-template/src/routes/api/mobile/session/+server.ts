import { host } from '#lib/server/smrt.js';

/** Who a paired phone acts as. A 404 for anything but a paired phone. */
export const { GET, DELETE } = host.phones.session;
