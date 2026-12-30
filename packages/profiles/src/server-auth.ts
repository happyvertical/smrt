/** Node profile authentication facilities, loaded only when explicitly invoked. */
export async function loadProfileServerAuth() {
  const [apiKeys, nostr, apiKey, identities] = await Promise.all([
    import('./collections/ApiKeyCollection.js'),
    import('./collections/NostrIdentityCollection.js'),
    import('./models/ApiKey.js'),
    import('./auth/resolveIdentity.js'),
  ]);
  return {
    ...apiKeys,
    ...nostr,
    ...apiKey,
    reuseExistingOidcIdentityForProfile:
      identities.reuseExistingOidcIdentityForProfile,
  };
}
