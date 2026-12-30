import { remoteMcpRoutes } from '#lib/server/remote-mcp.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = (event) => remoteMcpRoutes.metadata(event);
