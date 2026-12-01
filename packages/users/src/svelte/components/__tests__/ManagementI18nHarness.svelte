<script lang="ts">
import { createI18nContext, setI18nContext } from '@happyvertical/smrt-ui/i18n';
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
}: {
  view?: 'form' | 'list' | 'card' | 'invite';
  loading?: boolean;
  failed?: boolean;
  locale?: string;
  status?: string;
  onsubmit?: (...args: any[]) => void | Promise<void>;
} = $props();
const i18n = setI18nContext(
  createI18nContext({
    locale: untrack(() => locale),
    messages: spanishMessages,
  }),
);
</script>

<div dir={locale === 'ar' ? 'rtl' : 'ltr'}>
  <button onclick={() => i18n.snapshot = { locale: 'en', messages: {} }}>Switch locale</button>
  {#if view === 'form'}
    <UserForm {onsubmit} {loading} oncancel={() => {}} />
  {:else if view === 'invite'}
    <InviteUserModal open tenant={{ name: 'Organización con un nombre muy largo' } as any} roles={[{ id: 'member', slug: 'member', name: 'Miembro' }] as any} {onsubmit} {loading} onclose={() => {}} />
  {:else}
    <UserList users={view === 'card' ? [{ user: { id: '1', email: 'ana@example.com', status } as any, profile: { name: 'Ana' } as any }] : []} {loading} {failed} />
  {/if}
</div>
