import { host } from '#lib/server/smrt.js';

// The owner's JSON transport for the document review components. The host
// refuses every principal but the owner's own browser session.
export const GET = host.intake.api;
export const POST = host.intake.api;
