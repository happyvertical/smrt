import type { ApplicationData } from './application-data.js';
import {
  type RegisterWebMcpBespokeToolOptions,
  registerWebMcpBespokeTool,
  type WebMcpRegistrationDisposer,
} from './webmcp.js';

/** Expose the owner's current redacted view diagnostics for its lifetime. */
export function registerApplicationInspection(
  data: ApplicationData,
  options?: RegisterWebMcpBespokeToolOptions,
): WebMcpRegistrationDisposer {
  let closed = false;
  let registration: WebMcpRegistrationDisposer | undefined;
  const unbind = data.onDispose(() => {
    closed = true;
    registration?.();
  });
  if (closed) return Object.assign(unbind, { ready: Promise.resolve() });

  try {
    registration = registerWebMcpBespokeTool(
      {
        name: 'smrt_application_data_inspect',
        description: 'Inspect application view status, freshness and activity.',
        annotations: {
          readOnlyHint: true,
          idempotentHint: true,
          openWorldHint: false,
        },
        inputSchema: {
          type: 'object',
          properties: {},
          additionalProperties: false,
        },
        execute(args) {
          if (closed) throw new Error('Application data is disposed');
          const prototype = Object.getPrototypeOf(args);
          if (
            (prototype !== Object.prototype && prototype !== null) ||
            Reflect.ownKeys(args).length !== 0
          ) {
            throw new Error('Application inspection takes no arguments');
          }
          return JSON.stringify(data.diagnostics());
        },
      },
      options,
    );
  } catch (error) {
    unbind();
    throw error;
  }
  // A browser registration callback can synchronously dispose its owner.
  if (closed) registration();
  void registration.ready.catch(unbind);
  return Object.assign(
    () => {
      unbind();
      registration?.();
    },
    { ready: registration.ready },
  );
}
