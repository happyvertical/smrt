<script lang="ts">
import {
  createI18nContext,
  type I18nStore,
  setI18nContext,
} from '@happyvertical/smrt-ui/i18n';
import { messageCatalog as uiCatalog } from '@happyvertical/smrt-ui/i18n/catalog';
import { untrack } from 'svelte';
import { spanishMessages } from '../../../i18n/spanish.js';
import InviteUserModal from '../InviteUserModal.svelte';
import UserForm from '../UserForm.svelte';
import UserList from '../UserList.svelte';

let {
  view = 'form',
  loading = false,
  failed = false,
  locale = 'es',
  status = 'active',
  onsubmit = () => {},
  onclose = () => {},
  onstore,
}: {
  view?: 'form' | 'list' | 'card' | 'invite';
  loading?: boolean;
  failed?: boolean;
  locale?: string;
  status?: string;
  onsubmit?: (...args: any[]) => void | Promise<void>;
  onclose?: () => void;
  onstore?: (store: I18nStore) => void;
} = $props();
const sharedModalMessages = Object.fromEntries(
  uiCatalog.messages
    .filter(({ key, locale }) => key === 'ui.modal.close' && locale === 'es')
    .map(({ key, template }) => [key, template]),
);
const i18n = setI18nContext(
  createI18nContext({
    locale: untrack(() => locale),
    messages: { ...spanishMessages, ...sharedModalMessages },
  }),
);
untrack(() => onstore?.(i18n));
</script>

<div dir={locale === 'ar' ? 'rtl' : 'ltr'}>
  <button onclick={() => i18n.snapshot = { locale: 'en', messages: {} }}>Switch locale</button>
  {#if view === 'form'}
    <UserForm {onsubmit} {loading} oncancel={() => {}} />
  {:else if view === 'invite'}
    <InviteUserModal open tenant={{ name: 'Organización con un nombre muy largo' } as any} roles={[{ id: 'member', slug: 'member', name: 'Miembro' }] as any} {onsubmit} {loading} {onclose} />
  {:else}
    <UserList users={view === 'card' ? [{ user: { id: '1', email: 'ana@example.com', status } as any, profile: { name: 'Ana' } as any }] : []} {loading} {failed} />
  {/if}
</div>
