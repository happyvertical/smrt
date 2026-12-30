/** Server-managed API keys and Nostr credentials are unavailable in local WebViews. */
export async function loadProfileServerAuth(): Promise<
  Awaited<ReturnType<typeof import('./server-auth.js').loadProfileServerAuth>>
> {
  throw new Error('Profile server authentication requires a server runtime');
}
