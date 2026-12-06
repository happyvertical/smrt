/**
 * YouTube connect provider: Google OAuth 2.0 authorization code with PKCE,
 * offline refresh token custody, and a confidential client (client_id and
 * client_secret in the x-www-form-urlencoded token request body).
 */

import type {
  SocialConnectProvider,
  SocialProfile,
  SocialTokenSet,
} from './types.js';
import { SocialConnectError } from './types.js';

export const YOUTUBE_AUTHORIZE_URL =
  'https://accounts.google.com/o/oauth2/v2/auth';
export const YOUTUBE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const YOUTUBE_CHANNELS_URL =
  'https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true';

export const YOUTUBE_DEFAULT_SCOPES = [
  'https://www.googleapis.com/auth/youtube.upload',
  'https://www.googleapis.com/auth/youtube.readonly',
];

interface GoogleTokenBody {
  access_token?: unknown;
  refresh_token?: unknown;
  token_type?: unknown;
  expires_in?: unknown;
  scope?: unknown;
}

interface YouTubeChannelsBody {
  items?: Array<{
    id?: unknown;
    snippet?: {
      title?: unknown;
      customUrl?: unknown;
    };
  }>;
}

export const youtubeConnectProvider: SocialConnectProvider = {
  platform: 'youtube',
  label: 'YouTube',
  clientEnv: {
    clientId: 'YOUTUBE_CLIENT_ID',
    clientSecret: 'YOUTUBE_CLIENT_SECRET',
  },
  defaultScopes: YOUTUBE_DEFAULT_SCOPES,
  usesPkce: true,
  requiresRefreshToken: true,

  buildAuthorizeUrl({ client, redirectUri, state, scopes, codeChallenge }) {
    const url = new URL(YOUTUBE_AUTHORIZE_URL);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('client_id', client.clientId);
    url.searchParams.set('redirect_uri', redirectUri);
    url.searchParams.set('scope', scopes.join(' '));
    url.searchParams.set('state', state);
    url.searchParams.set('access_type', 'offline');
    url.searchParams.set('prompt', 'consent');
    if (codeChallenge) {
      url.searchParams.set('code_challenge', codeChallenge);
      url.searchParams.set('code_challenge_method', 'S256');
    }
    return url.toString();
  },

  async exchangeCode({
    client,
    redirectUri,
    code,
    codeVerifier,
    fetch: fetchImpl,
  }) {
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
      client_id: client.clientId,
      client_secret: client.clientSecret,
    });
    if (codeVerifier) body.set('code_verifier', codeVerifier);

    const response = await fetchImpl(YOUTUBE_TOKEN_URL, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/json',
      },
      body,
    });
    const json = (await response
      .json()
      .catch(() => null)) as GoogleTokenBody | null;
    if (
      !response.ok ||
      typeof json?.access_token !== 'string' ||
      !json.access_token
    ) {
      // Never echo the response body: it can carry provider detail we do not
      // control. Status is enough to debug.
      throw new SocialConnectError(
        'token_exchange_failed',
        `YouTube rejected the authorization code (HTTP ${response.status}).`,
      );
    }
    const tokens: SocialTokenSet = {
      accessToken: json.access_token,
      tokenType:
        typeof json.token_type === 'string' ? json.token_type : undefined,
      scopes:
        typeof json.scope === 'string' && json.scope
          ? json.scope.split(/\s+/).filter(Boolean)
          : [],
    };
    if (typeof json.refresh_token === 'string' && json.refresh_token) {
      tokens.refreshToken = json.refresh_token;
    }
    if (
      typeof json.expires_in === 'number' &&
      Number.isFinite(json.expires_in)
    ) {
      tokens.expiresAt = new Date(Date.now() + json.expires_in * 1000);
    }
    return tokens;
  },

  async fetchProfile(accessToken, fetchImpl): Promise<SocialProfile> {
    const response = await fetchImpl(YOUTUBE_CHANNELS_URL, {
      headers: {
        authorization: `Bearer ${accessToken}`,
        accept: 'application/json',
      },
    });
    const json = (await response
      .json()
      .catch(() => null)) as YouTubeChannelsBody | null;
    if (!response.ok) {
      // Never echo the response body: status is enough to debug.
      throw new SocialConnectError(
        'profile_lookup_failed',
        `Could not read the YouTube channel after connecting (HTTP ${response.status}).`,
      );
    }
    const channel = Array.isArray(json?.items) ? json.items[0] : undefined;
    if (!channel || typeof channel.id !== 'string' || !channel.id.trim()) {
      throw new SocialConnectError(
        'profile_lookup_failed',
        'No YouTube channel was found for this Google account.',
      );
    }

    const id = channel.id.trim();
    const title =
      typeof channel.snippet?.title === 'string'
        ? channel.snippet.title.trim()
        : '';
    const rawCustomUrl =
      typeof channel.snippet?.customUrl === 'string'
        ? channel.snippet.customUrl.trim()
        : '';
    // YouTube returns customUrl as an `@handle`; strip any leading `@` so
    // flow.ts's `@${profile.username}` formatting never yields `@@handle`.
    const strippedHandle = rawCustomUrl.replace(/^@+/, '');
    const username = strippedHandle || title || id;
    const url = strippedHandle
      ? `https://www.youtube.com/@${strippedHandle}`
      : `https://www.youtube.com/channel/${encodeURIComponent(id)}`;

    return {
      id,
      username,
      name: title || null,
      url,
    };
  },

  // Matches @happyvertical/social YouTubeConfig + @happyvertical/garrula
  // refreshKind('youtube', credentials) requirements.
  toCredentials(tokens, profile, client) {
    const credentials: Record<string, unknown> = {
      authType: 'oauth2',
      accessToken: tokens.accessToken,
      clientId: client.clientId,
      clientSecret: client.clientSecret,
      channelId: profile.id,
      scopes: tokens.scopes,
    };
    if (tokens.refreshToken) credentials.refreshToken = tokens.refreshToken;
    if (tokens.tokenType) credentials.tokenType = tokens.tokenType;
    if (tokens.expiresAt) {
      credentials.expiresAt = tokens.expiresAt.toISOString();
      credentials.tokenExpiresAt = credentials.expiresAt;
    }
    return credentials;
  },
};
