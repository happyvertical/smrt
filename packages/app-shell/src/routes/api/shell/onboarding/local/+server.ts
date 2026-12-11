/**
 * The welcome step's "Local model" buttons. Owner only, local profile only.
 *
 * `GET` -> { servers: [{ id, label, address, available }], active } for the
 * common local model servers (Ollama, LM Studio, llama.cpp, Lemonade).
 * `POST` { server } probes that server again, binds the first model it lists
 * as the local model server and chooses it for the assistant -> { engine,
 * server }; 409 when it is not running. No address or model is ever taken
 * from the request.
 */
import { onboardingRoutes } from '#lib/server/onboarding.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = (event) =>
  onboardingRoutes.localState(event as never);

export const POST: RequestHandler = (event) =>
  onboardingRoutes.local(event as never);
