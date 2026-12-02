/**
 * Request foundation from `@happyvertical/smrt-app-runtime/sveltekit`, in
 * order: the fail-closed startup gate (`init`), URL tenant selection
 * (`locals.selectedTenant*`, never authority; tenant headers are ignored), the
 * signed session (the only source of tenant context and permissions), and
 * `locals.tenantContext` published only for the verified session tenant.
 *
 * Membership-gated tenant switching belongs in an explicit action using
 * `switchSessionTenant()` from `@happyvertical/smrt-users/sveltekit`.
 * Configure the runtime in `#lib/server/smrt`.
 */

import type { Handle } from '@sveltejs/kit/hooks';
import { installInferenceOverrides } from '#lib/server/settings.js';
import { runtime } from '#lib/server/smrt.js';

export const { init } = runtime;

// Page loads resolve locale/snapshots inside the verified runtime context.
// This hook only fills HTML attributes after those loads; APIs do no i18n reads.
export const handle: Handle = ({ event, resolve }) => runtime.handle({
  event,
  resolve: async (authorizedEvent, options) => {
    return resolve(authorizedEvent, {
      ...options,
      transformPageChunk: async (chunk) => {
        const html = options?.transformPageChunk
          ? (await options.transformPageChunk(chunk)) ?? chunk.html
          : chunk.html;
        return html.replaceAll('%smrt.locale%', authorizedEvent.locals.i18n?.locale ?? 'en')
          .replaceAll('%smrt.direction%', authorizedEvent.locals.direction ?? 'ltr');
      },
    });
  },
});

// Tier bindings, aliases and fusions saved on the Inference settings page
// apply to every inference call (lazy: the database resolves in `init`).
installInferenceOverrides();
