import { createSessionLayoutLoad } from '@happyvertical/smrt-app-runtime/sveltekit';
import { buildI18nSnapshot } from '@happyvertical/smrt-svelte/i18n/server';
import { error, redirect } from '@sveltejs/kit';
import {
  asSettingsOwner,
  assistantSettings,
} from '#lib/server/agent-cli/service.js';
import { isDesktopWrapper } from '#lib/server/desktop.js';
import { desktopSupportMenuOptions } from '#lib/server/embed-slot.js';
import { shellProfile } from '#lib/server/host.js';
import { callerOf } from '#lib/server/http.js';
import { readLimitNotices } from '#lib/server/limit-notices.js';
import { productManual } from '#lib/server/manual.js';
import { PolicyError, principalFromLocals } from '#lib/server/owner.js';
import { phonePagesFor } from '#lib/server/phone-access.js';
import { staffDescription } from '#lib/server/staff-access.js';
import {
  accentCss as productAccentCss,
  accentSwatch as productAccentSwatch,
} from '#lib/ui/accent.js';
import { DEPENDS } from '#lib/ui/events.js';
import { isPluginRequest } from '#lib/ui/layout.js';
import { loadAttention, loadChanges, loadDescription } from '#lib/ui/load.js';
import { needsWelcome } from '#lib/ui/onboarding-client.js';
import { resolveAppearance } from '#lib/ui/theme.js';
import { transactionPrintRoute } from '#lib/ui/transaction-print.js';
import { productName as hostProductName } from '../engine/index.ts';
import { applicationCatalog } from '../i18n/application.js';
import {
  languageCookie,
  localeDirection,
  resolveRequestLocale,
} from '../i18n/locales.js';
import type { LayoutServerLoad } from './$types';

/**
 * Server-owned session summary (whether a user is signed in, the tenant the
 * session authorizes) plus the app's description for the owner. The menu, the
 * approvals badge and every page read the description from here; the live
 * store invalidates `smrt:shell` when it changes.
 */
const sessionLoad = createSessionLayoutLoad();

const loadShell = async (event: Parameters<LayoutServerLoad>[0]) => {
  event.depends(DEPENDS.shell);
  event.depends(DEPENDS.changes);
  const { session } = sessionLoad(event);
  // As a plugin view in Claude, Codex or ChatGPT the shell has no chat of its
  // own (the host app is the chat).
  const embedded = isPluginRequest({
    secFetchDest: event.request.headers.get('sec-fetch-dest'),
    embed: event.url.searchParams.get('embed'),
  });
  if (!session.authenticated)
    return {
      session,
      description: null,
      changes: null,
      embedded,
      onboardingComplete: false,
      limitNotices: [],
    };
  // Staff (#5197) get the filtered description (granted models only): never
  // the owner's `/api/shell/describe`, no changes, no onboarding.
  let caller: Awaited<ReturnType<typeof callerOf>> | null = null;
  try {
    caller = await callerOf(event);
  } catch (e) {
    // Not signed in, or not a member: the owner path below answers as before.
    if (!(e instanceof PolicyError)) throw e;
  }
  // The print page verifies the caller and its own document reads. It needs
  // the locale, without loading record menus, approvals or assistant settings.
  if (event.route?.id === transactionPrintRoute)
    return {
      session,
      description: null,
      changes: null,
      embedded,
      onboardingComplete: true,
      limitNotices: [],
    };
  if (caller?.kind === 'staff')
    return {
      session,
      description: await staffDescription(caller.principal),
      changes: null,
      embedded,
      onboardingComplete: true,
      limitNotices: [],
    };
  // Check ownership before reading the saved copy. Signed-in members have no shell.
  const liveResult = await loadDescription(event.fetch, 'live');
  // Records and the structure the owner sees are always live: changes waiting
  // (#5178) never replace the view, they wait beside it.
  const result = liveResult;
  const liveDescription = liveResult.ok ? liveResult.description : null;
  const description = result.ok ? result.description : null;
  // A paired phone arrives from this computer's own loopback address.
  const onPhone = (await phonePagesFor(event)) !== null;
  // The ONE source of the waiting count: the header pill, /changes and
  // History all read it from here.
  const changes = description ? await loadChanges(event.fetch) : null;
  // The attention queue (approvals, changes waiting): its count is the header's.
  event.depends(DEPENDS.approvals);
  const attention = description ? await loadAttention(event.fetch) : null;
  // First run: an owner with an empty app who has not finished or skipped the
  // welcome steps is sent there once. A template in progress stays resumable
  // after publish, including when it was explicitly started in the hosted app.
  const owner = principalFromLocals(event.locals);
  let onboardingComplete = false;
  if (description && owner) {
    const settings = await asSettingsOwner(owner, () =>
      assistantSettings().read(),
    ).catch(() => null);
    const modelCount = Object.keys(description.models).length;
    const templatePending = settings?.onboardingTemplate != null;
    onboardingComplete =
      !templatePending && (settings?.onboarding != null || modelCount > 0);
    if (
      settings &&
      (templatePending || (await shellProfile()) === 'local') &&
      needsWelcome({
        pathname: event.url.pathname,
        modelCount,
        onboarding: settings.onboarding,
        templatePending,
        waitingChanges: (changes?.count ?? 0) > 0,
      })
    ) {
      // First setup is done on the computer, never on a paired phone. An
      // address that is not there stays a 404.
      if (onPhone && event.route.id)
        error(
          503,
          event.locals.i18n?.messages['ui.phone_pages.setup'] ?? 'Not set up',
        );
      // The embed flag survives the redirect (the iframe header does anyway).
      if (!onPhone)
        redirect(
          303,
          event.url.searchParams.get('embed') === 'plugin'
            ? '/welcome?embed=plugin'
            : '/welcome',
        );
    }
  }
  // Caps and limits that refused someone's request (#5198): the owner is told
  // even when the refused caller was not them. Never for a plugin view.
  const limitNotices =
    description && owner
      ? readLimitNotices(
          (await shellProfile()) === 'cloud' ? owner.tenantId : null,
        )
      : [];
  return {
    session,
    desktopSupportMenu:
      !embedded &&
      !onPhone &&
      caller?.kind === 'owner' &&
      description !== null &&
      desktopSupportMenuOptions() !== undefined &&
      (await shellProfile()) === 'local',
    description,
    liveDescription,
    changes,
    attention,
    recordDictationScope:
      caller?.kind === 'owner' &&
      session.user?.id &&
      !embedded &&
      !onPhone &&
      !isDesktopWrapper() &&
      ['localhost', '127.0.0.1', '[::1]'].includes(event.url.hostname) &&
      (await shellProfile()) === 'local'
        ? JSON.stringify([session.user.id, session.activeTenantId])
        : null,
    // Help exists only when the product ships a manual.
    hasHelp: description !== null && productManual() !== null,
    embedded,
    onboardingComplete,
    limitNotices,
  };
};

/** Tracked page loads resolve one request-local snapshot, including every lazy shell route. */
export const load: LayoutServerLoad = async (event) => {
  const explicit = event.url.searchParams.get('lang');
  event.depends('smrt:i18n');
  const locale = resolveRequestLocale({
    explicit,
    cookie: event.cookies.get(languageCookie),
    acceptLanguage: event.request.headers.get('accept-language'),
  });
  const i18n = await buildI18nSnapshot({
    locale,
    defaultLocale: 'en',
    tenantId: event.locals.tenantId ?? null,
    catalog: applicationCatalog,
  });
  const direction = localeDirection(locale);
  event.locals.i18n = i18n;
  event.locals.direction = direction;
  const printing = event.route?.id === transactionPrintRoute;
  // The host's product name, for the places with no description (signed out).
  const productName = hostProductName();
  const hideFooterByDefault =
    !printing &&
    desktopSupportMenuOptions()?.hideFooterByDefault === true &&
    (await shellProfile()) === 'local';
  // The product's accent colour (config), as CSS the layout puts in <head>.
  const accentCss = printing ? '' : productAccentCss();
  const accent = printing ? null : productAccentSwatch();
  // The look: the owner's saved choice over the product's default theme
  // (`SMRT_APP_SHELL_THEME` and its related defaults), rendered before paint.
  const viewer = principalFromLocals(event.locals);
  const saved =
    viewer && !printing
      ? await asSettingsOwner(viewer, () => assistantSettings().read()).catch(
          () => null,
        )
      : null;
  const appearance = resolveAppearance(saved);
  // What a paired phone may open; null on this computer.
  const phonePages = await phonePagesFor(event);
  return {
    ...(await loadShell(event)),
    phonePages,
    i18n,
    direction,
    productName,
    hideFooterByDefault,
    accentCss,
    accent,
    appearance,
  };
};
