import { remoteMcpRoutes } from '#lib/server/remote-mcp.js';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = (event) => remoteMcpRoutes.post(event);
