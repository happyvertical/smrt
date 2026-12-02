<script lang="ts">
import { formatLocalizedDate, useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button } from '@happyvertical/smrt-ui/ui';
import type {
  AccountApiKey,
  AccountSession,
  UsersAuthAdapter,
} from '../auth.js';
import '../auth.js';
export interface Props {
  /** Authorized server-side revocation callbacks. */
  adapter: UsersAuthAdapter;
  /** Sanitized sessions owned by the current account. */
  sessions?: AccountSession[];
  /** Sanitized API-key metadata owned by the current account. */
  apiKeys?: AccountApiKey[];
}
let { adapter, sessions = [], apiKeys = [] }: Props = $props();
const i18n = useI18n();
const { t } = i18n;
function formatActivity(value: string) {
  return formatLocalizedDate(value, {
    locale: i18n.locale,
    timeZone: 'UTC',
    options: { dateStyle: 'medium', timeStyle: 'short' },
    fallback: value,
  });
}
let error = $state('');
let pending = $state<string | null>(null);
async function revoke(kind: 'session' | 'api-key', id: string) {
  error = '';
  pending = `${kind}:${id}`;
  try {
    if (kind === 'session') {
      await adapter.revokeSession?.(id);
    } else {
      await adapter.revokeApiKey?.(id);
    }
  } catch {
    error =
      kind === 'session'
        ? 'users.auth.unable_to_revoke_session'
        : 'users.auth.unable_to_revoke_api_key';
  } finally {
    pending = null;
  }
}
</script>
<section class="smrt-account-security-panel__root" aria-labelledby="account-security-title" data-smrt-component="AccountSecurityPanel"><h2 id="account-security-title">{t('users.auth.account_security')}</h2>{#if error}<p role="alert">{t(error)}</p>{/if}<h3>{t('users.auth.signed_in_sessions')}</h3>{#if sessions.length}<ul>{#each sessions as session (session.id)}<li><div><strong>{session.label}</strong>{#if session.current}<span>{t('users.auth.current_session')}</span>{/if}{#if session.lastActiveAt}<small>{t('users.auth.last_active',{value:formatActivity(session.lastActiveAt)})}</small>{/if}</div><Button variant="secondary" size="sm" onclick={()=>revoke('session',session.id)} disabled={session.current||!adapter.revokeSession} loading={pending===`session:${session.id}`}>{t('users.auth.sign_out')}</Button></li>{/each}</ul>{:else}<p>{t('users.auth.no_active_sessions')}</p>{/if}<h3>{t('users.auth.api_keys')}</h3>{#if apiKeys.length}<ul>{#each apiKeys as key (key.id)}<li><div><strong>{key.label}</strong>{#if key.lastUsedAt}<small>{t('users.auth.last_used',{value:formatActivity(key.lastUsedAt)})}</small>{/if}</div><Button variant="secondary" size="sm" onclick={()=>revoke('api-key',key.id)} disabled={!adapter.revokeApiKey} loading={pending===`api-key:${key.id}`}>{t('users.auth.revoke')}</Button></li>{/each}</ul>{:else}<p>{t('users.auth.no_api_keys')}</p>{/if}</section>
<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-account-security-panel__root {
    display:grid;
    gap:var(--smrt-spacing-sm,.5rem);
  }
  h2,h3,p {
    margin:0;
  }
  h3 {
    margin-top:var(--smrt-spacing-sm,.5rem);
  }
  ul {
    list-style:none;
    padding:0;
    margin:0;
    display:grid;
    gap:var(--smrt-spacing-sm,.5rem);
  }
  li {
    display:flex;
    flex-wrap:wrap;
    justify-content:space-between;
    align-items:center;
    gap:var(--smrt-spacing-md,1rem);
    padding:var(--smrt-spacing-sm,.5rem);
  }
  li div {
    display:grid;
    min-inline-size:0;
    overflow-wrap:anywhere;
    gap:var(--smrt-spacing-2,.25rem);
  }
}

@layer smrt.theme {
  .smrt-account-security-panel__root {
    color:var(--smrt-color-on-surface);
  }
  h2 {
    font:var(--smrt-typography-title-large-font);
  }
  h3 {
    font:var(--smrt-typography-title-small-font);
  }
  p[role=alert] {
    color:var(--smrt-color-error);
  }
  li {
    background:var(--smrt-color-surface-container-low);
    border-radius:var(--smrt-radius-sm,.25rem);
  }
  small,span {
    color:var(--smrt-color-on-surface-variant);
  }
  span {
    font:var(--smrt-typography-label-small-font);
  }
}

</style>
