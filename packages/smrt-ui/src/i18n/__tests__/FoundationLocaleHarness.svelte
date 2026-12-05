<script lang="ts">
import Calendar from '../../components/calendar/Calendar.svelte';
import MessageBubble from '../../components/chat/MessageBubble.svelte';
import ReactionPicker from '../../components/chat/ReactionPicker.svelte';
import TypingIndicator from '../../components/chat/TypingIndicator.svelte';
import CollectionList from '../../components/data/CollectionList.svelte';
import CollectionToolbar from '../../components/data/CollectionToolbar.svelte';
import SearchInput from '../../components/forms/SearchInput.svelte';
import TagsInput from '../../components/forms/TagsInput.svelte';
import PermissionPicker from '../../components/permissions/PermissionPicker.svelte';
import Pagination from '../../components/ui/Pagination.svelte';
import { messageCatalog } from '../catalog.js';
import { createI18nContext, setI18nContext } from '../context.svelte.js';

let {
  initialLocale = 'es',
  malicious = false,
}: { initialLocale?: string; malicious?: boolean } = $props();
function snapshot(locale: string) {
  return {
    locale,
    messages: Object.fromEntries(
      messageCatalog.messages
        .filter((m) => m.locale === locale)
        .map((m) => [m.key, m.template]),
    ),
  };
}
const i18n = setI18nContext(createI18nContext(snapshot(initialLocale)));
let count = $state(0);
let tags = $state(['<strong>Ada</strong>']);
const missing = $derived(i18n.t('app.unknown'));
const fallback = $derived(i18n.t('ui.collection_list.empty'));
if (malicious)
  i18n.snapshot = {
    locale: 'es',
    messages: { 'ui.collection_list.empty': '<img src=x onerror=bad()>' },
  };
</script>
<button onclick={() => i18n.snapshot = snapshot(i18n.locale === 'es' ? 'en' : 'es')}>Switch locale</button>
<button onclick={() => count++}>Add result</button>
<button onclick={() => i18n.snapshot = {locale: 'ar', messages: {}}}>Fallback locale</button>
<output data-testid="missing">{missing}</output><output data-testid="fallback">{fallback}</output>
<CollectionToolbar resultCount={count} selectedCount={2} views={['list','grid','table']}>
  {#snippet bulkActions()}<span>User action</span>{/snippet}
</CollectionToolbar>
<CollectionList items={[]} />
<SearchInput value="" onsearch={() => {}} />
<SearchInput value="" label="Caller search" placeholder="Caller placeholder" onsearch={() => {}} />
<TagsInput label="User tags" bind:values={tags} />
<TypingIndicator names={['Ada','Bob']} /><ReactionPicker />
<MessageBubble content="User text" timestamp={new Date('2026-01-02T12:34:00Z')} />
<Pagination currentPage={1} totalPages={4} onPageChange={() => {}} />
<PermissionPicker permissions={[{slug:'construction.read', name:'User supplied name', category:'User category'}]} />
<Calendar year={2026} month={0} />
