import { host } from '#lib/server/smrt.js';

/** Backup: the choice, the schedule and how it went. Owner only. */
export const { GET, PUT } = host.backup.state;
