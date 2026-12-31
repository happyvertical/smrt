import { createOwnerSetupPage } from '@happyvertical/smrt-app-runtime/sveltekit';
import { templateText } from '#lib/i18n/messages.js';
import { bootstrapCommerceTenant } from '#lib/server/commerce.js';
import { nativeLanguageSnapshot } from '#lib/server/i18n.js';
import { runtime } from '#lib/server/smrt.js';

/**
 * Local-profile, loopback-only, single-use owner bootstrap. The runtime
 * removes the `pnpm app:setup` onboarding hand-off files once the claim commits.
 * When the app installs commerce, the claimed tenant is initialized for it.
 */
const setupOptions = {
  onOwnerClaimed: async ({ tenantId }: { tenantId: string }) => {
    // The runtime ignores hook errors because the claim has committed, so
    // report a failure here; rerunning the bootstrap is safe.
    try {
      await bootstrapCommerceTenant(
        (await runtime.localRuntime()).db,
        tenantId,
      );
    } catch (error) {
      console.error(`Commerce bootstrap failed for tenant ${tenantId}`, error);
    }
  },
};

const page = createOwnerSetupPage(runtime, setupOptions);
export const load = page.load;

/** Native action feedback belongs to this app; the shared SDK defaults stay intact. */
export const actions = {
  default: async (
    event: Parameters<typeof page.actions.default>[0] &
      Parameters<typeof nativeLanguageSnapshot>[0],
  ) => {
    const i18n = await nativeLanguageSnapshot(event);
    return createOwnerSetupPage(runtime, {
      ...setupOptions,
      messages: {
        setup_disabled: templateText(i18n, 'app.setup.setup_disabled'),
        setup_unavailable: templateText(i18n, 'app.setup.setup_unavailable'),
        setup_invalid_input: templateText(
          i18n,
          'app.setup.setup_invalid_input',
        ),
        setup_invalid: templateText(i18n, 'app.setup.setup_invalid'),
        setup_conflict: templateText(i18n, 'app.setup.setup_conflict'),
      },
    }).actions.default(event);
  },
};
