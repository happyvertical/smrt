// The shell owns token identity and permissions; inference owns the lifecycle.
import type { LocalMcpTokenStore } from '@happyvertical/smrt-app-runtime';
import {
  tokenCredentials as createCredentials,
  type McpTokenStoreLike,
} from '@happyvertical/smrt-inference/server';
import { ASSISTANT_USE_PERMISSION } from './settings.ts';

export {
  AGENT_TOKEN_TTL_SECONDS,
  type AgentCredentials,
  type McpTokenStoreLike,
} from '@happyvertical/smrt-inference/server';
export const AGENT_TOKEN_HOLDER = 'shell-assistant';

/** The person a turn runs for, in the workspace it runs in. */
export type TurnOwner = { readonly id: string; readonly tenantId: string };

/**
 * This store, issuing only as `owner`. There can be several owners: without a
 * session the store would act for the one who set the installation up.
 */
export function storeFor(
  store: Pick<LocalMcpTokenStore, 'issue' | 'revokeHolder'>,
  owner: TurnOwner,
): McpTokenStoreLike {
  const session = { userId: owner.id, tenantId: owner.tenantId };
  return {
    issue: (input) => store.issue(input, session),
    revokeHolder: (holder) => store.revokeHolder(holder),
  };
}

export function tokenCredentials(
  store: () => Promise<
    Pick<LocalMcpTokenStore, 'issue' | 'revokeHolder'> | undefined
  >,
  owner: TurnOwner,
) {
  const bound = async () => {
    const tokens = await store();
    return tokens && storeFor(tokens, owner);
  };
  return createCredentials(bound, {
    // One each: an owner's turn must not end another owner's.
    holder: `${AGENT_TOKEN_HOLDER}:${owner.id}`,
    label: 'Shell assistant',
    scopes: [ASSISTANT_USE_PERMISSION],
  });
}
