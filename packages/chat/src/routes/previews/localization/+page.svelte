<script lang="ts">
import { createI18nContext, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import { Button } from '@happyvertical/smrt-ui/ui';
import { untrack } from 'svelte';
import { messageCatalog as comments } from '../../../../../comments/src/i18n/catalog.js';
import RecordComments from '../../../../../comments/src/svelte/RecordComments.svelte';
import { messageCatalog as messages } from '../../../../../messages/src/i18n/catalog.js';
import RecipientInput from '../../../../../messages/src/svelte/components/RecipientInput.svelte';
import { messageCatalog as reactions } from '../../../../../reactions/src/i18n/catalog.js';
import PollCard from '../../../../../reactions/src/svelte/PollCard.svelte';
import ReactionBar from '../../../../../reactions/src/svelte/ReactionBar.svelte';
import { messageCatalog as chat } from '../../../i18n/catalog.js';
import ToolCallDisplay from '../../../svelte/components/agent/ToolCallDisplay.svelte';
import UserPresence from '../../../svelte/components/shared/UserPresence.svelte';
import { L } from '../../../svelte/strings.js';

let { data }: { data: { locale: string; direction: 'ltr' | 'rtl' } } = $props();
const inventory = [
  ...chat.messages,
  ...messages.messages,
  ...comments.messages,
  ...reactions.messages,
];
function snapshot(locale: string) {
  return {
    locale,
    messages: Object.fromEntries(
      inventory
        .filter((row) => row.locale === locale)
        .map((row) => [row.key, row.template]),
    ),
  };
}
const store = setI18nContext(
  createI18nContext(snapshot(untrack(() => data.locale))),
);
const { t } = store;
let recipients = $state<
  import('../../../../../messages/src/svelte/types.js').RecipientEntry[]
>([]);
const noop = async () => {};
</script>
<svelte:head><title>{t(L['chat.localization.preview'])}</title></svelte:head>
<main lang={store.locale} dir={data.direction}>
  <h1>{t(L['chat.localization.preview'])}</h1>
  <Button type="button" data-switch labelWhitespace="trim" onclick={() => { store.snapshot = snapshot(store.locale === 'es' ? 'en' : 'es'); }}>{t(L['chat.localization.switch'])}</Button>
  <UserPresence status="online" showLabel />
  <RecipientInput {recipients} onchange={(next) => recipients = next} />
  <RecordComments contextKey="preview" comments={[{ id: '1', authorLabel: 'Customer — preserve literal author', body: 'User-authored body: keep this text unchanged.' }]} onsubmit={noop} onreply={noop} />
  <ReactionBar reactions={[{ kind: 'insightful', count: 1200, selected: true }, { kind: 'celebrate', count: 1, selected: false }]} onChange={noop} />
  <PollCard poll={{ id: 'p', question: 'User-authored poll question?', options: [{ id: 'one', label: 'A long user-authored option label that should wrap gracefully on narrow screens' }], selectedOptionId: null, closed: true, results: { one: 2 }, totalVotes: 2 }} onVote={noop} />
  <ToolCallDisplay toolCall={{ toolCallId: 'tool', toolName: 'literal.tool.identifier', status: 'running', arguments: { literal: 'Host data' } }} />
</main>
<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
main { box-sizing: border-box; max-inline-size: 44rem; margin-inline: auto; padding: 1rem; display: grid; gap: 1.25rem; overflow-wrap: anywhere; }
main :global(button) { white-space: normal; max-inline-size: 100%; }
}
</style>
