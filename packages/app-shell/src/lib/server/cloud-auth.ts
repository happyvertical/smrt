// Sign-in for the cloud profile: the hosted identity provider (OIDC, the
// providers configured under `packages.users.auth.oidc` in smrt.config).
//
// `smrt-users` verifies the provider's response (state, nonce, issuer, signed
// claims) and finds or creates the user. This module only decides WHICH TENANT
// the new session is for: the account's own workspace, created with its owner
// membership on the first sign-in (`accounts.ts`). The session is minted fresh
// by `smrt-users` for that tenant on every sign-in; a presented session cookie
// is never reused, and the tenant never comes from the request.
//
// The routes exist only in the cloud profile: on the desktop they are a 404.
import { getUsersOidcConfig } from '@happyvertical/smrt-users';
import type { OidcSvelteKitOptions } from '@happyvertical/smrt-users/sveltekit';
import { ownerTenantFor } from './accounts.ts';
import { getAccountsDb, requireCloudProfile, shellProfile } from './host.ts';

/** Where a signed-in person lands, and where a failed sign-in returns. */
const SUCCESS_PATH = '/';
const FAILURE_PATH = '/?signin=failed';

export async function cloudSignInOptions(): Promise<OidcSvelteKitOptions> {
  await requireCloudProfile('Sign-in with an account');
  const db = await getAccountsDb();
  return {
    db,
    tenantId: async (result) =>
      ownerTenantFor(db, {
        id: result.user.id as string,
        name: (result.claims as { name?: string }).name,
        email: (result.claims as { email?: string }).email,
      }),
    successRedirect: SUCCESS_PATH,
    failureRedirect: (error) => {
      logSignInFailure(error);
      return FAILURE_PATH;
    },
  };
}

const EMAIL = /[^\s@"'<>]+@[^\s@"'<>]+/gu;

/**
 * Why a sign-in failed, server-side only (#6117): the redirect itself says
 * nothing. The error's class, code and message (addresses redacted, at most
 * 500 characters); never the request, the authorization code, state, cookies or
 * tokens. A provider `error` / `error_description` returned to the callback is
 * part of the message: it is caller-controlled, so it is bounded BEFORE the
 * redaction regex runs (an unbounded scan would cost quadratic time).
 */
export function logSignInFailure(
  error: unknown,
  log: (line: string) => void = (line) => process.stderr.write(`${line}\n`),
): void {
  const code = (error as { code?: unknown } | null)?.code;
  log(
    JSON.stringify({
      level: 'warn',
      event: 'oidc_sign_in_failed',
      error: error instanceof Error ? error.name : typeof error,
      ...(typeof code === 'string' ? { code } : {}),
      message:
        error instanceof Error
          ? error.message.slice(0, 1000).replace(EMAIL, '<email>').slice(0, 500)
          : undefined,
    }),
  );
}

/**
 * Where a signed-out visitor starts signing in: the login route of the
 * operator's identity provider (`packages.users.auth.oidc` in smrt.config: its
 * `defaultProvider`, or the only provider there is). Null on the desktop, and
 * when nothing, or no single provider, is configured: the landing page then says
 * so rather than guess one. The name is a key of the operator's config, never
 * request input, and is encoded into the path.
 */
export function signInHrefFor(
  config: {
    defaultProvider?: string;
    providers?: Record<string, unknown>;
  } = getUsersOidcConfig(),
): string | null {
  const providers = Object.keys(config.providers ?? {});
  const name =
    config.defaultProvider && providers.includes(config.defaultProvider)
      ? config.defaultProvider
      : providers.length === 1
        ? providers[0]
        : null;
  return name ? `/auth/${encodeURIComponent(name)}/login` : null;
}

/** The signed-out landing's sign-in link: cloud only (the desktop has no accounts). */
export async function cloudSignInHref(): Promise<string | null> {
  return (await shellProfile()) === 'cloud' ? signInHrefFor() : null;
}
