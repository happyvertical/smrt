<script lang="ts">
import { createI18nContext, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import { untrack } from 'svelte';
import { messageCatalog as tenancy } from '../../../../../tenancy/src/i18n/catalog.js';
import TenantCard from '../../../../../tenancy/src/svelte/components/TenantCard.svelte';
import TenantSwitcher from '../../../../../tenancy/src/svelte/components/TenantSwitcher.svelte';
import { messageCatalog } from '../../../i18n/catalog.js';
import type { UsersAuthAdapter } from '../../auth.js';
import AccountSecurityPanel from '../AccountSecurityPanel.svelte';
import SignInForm from '../SignInForm.svelte';
import UserMenu from '../UserMenu.svelte';

let {
  locale = 'es',
  count = 1000,
  status = 'active',
  adapter = {},
  expanded = false,
  customLabel,
}: {
  locale?: string;
  count?: number;
  status?: string;
  adapter?: UsersAuthAdapter;
  customLabel?: string;
  expanded?: boolean;
} = $props();
function messages(locale: string) {
  return Object.fromEntries(
    [...messageCatalog.messages, ...tenancy.messages]
      .filter((entry) => entry.locale === (locale === 'ar' ? 'es' : locale))
      .map((entry) => [
        entry.key,
        expanded ? `${entry.template} — ${entry.template}` : entry.template,
      ]),
  );
}
const i18n = setI18nContext(
  createI18nContext({
    locale: untrack(() => locale),
    messages: messages(untrack(() => locale)),
  }),
);
const tenant = $derived({
  id: 't1',
  name: 'Organización de investigación internacional',
  slug: 'original-slug',
  status,
});
</script>
<div dir={i18n.locale === 'ar' ? 'rtl' : 'ltr'} style="max-inline-size: 320px; margin-inline: auto;">
  <button onclick={() => i18n.snapshot = { locale: i18n.locale === 'es' ? 'en' : 'es', messages: messages(i18n.locale === 'es' ? 'en' : 'es') }}>Switch locale</button>
  <div style="display:flex; justify-content:flex-end"><UserMenu user={{ name: 'Ana', email: 'ana@example.com' }} aria-label={customLabel} /></div>
  <TenantCard tenant={tenant as any} memberCount={count} actions onedit={() => {}} ondelete={() => {}} />
  <TenantSwitcher memberships={[{tenantId: 't1'}, {tenantId: 'missing'}] as any} tenants={new Map([['t1', tenant]]) as any} currentTenantId="t1" />
  <SignInForm {adapter} />
  <AccountSecurityPanel {adapter} sessions={[{id:'s1',label:'Laptop de Ana',lastActiveAt:'2026-12-02T00:30:00Z'}, {id:'s2',label:'Otro dispositivo',current:true}]} apiKeys={[{id:'k1',label:'Automation',lastUsedAt:'not-a-date'}]} />
</div>
