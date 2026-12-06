<script lang="ts">
import type { Membership, Role, Tenant } from '@happyvertical/smrt-types';
import { untrack } from 'svelte';
import MessageBubble from '../../components/chat/MessageBubble.svelte';
import type { ControlInteractionRegistry } from '../../components/forms/control-interaction.js';
import RelationInput from '../../components/forms/RelationInput.svelte';
import StagedControlReview from '../../components/forms/StagedControlReview.svelte';
import type { StagedControlReviewLabels } from '../../components/forms/staged-control-review.js';
import MembershipCard from '../../components/memberships/MembershipCard.svelte';
import type { I18nSnapshot } from '../context.svelte.js';
import { createI18nContext, setI18nContext } from '../context.svelte.js';

let {
  snapshot,
  mode,
  status = 'active',
  labels,
  registry,
}: {
  snapshot: I18nSnapshot;
  mode: 'chat' | 'membership' | 'relation' | 'staged';
  status?: string;
  labels?: Partial<StagedControlReviewLabels>;
  registry?: ControlInteractionRegistry;
} = $props();
const store = setI18nContext(createI18nContext(untrack(() => snapshot)));
$effect(() => {
  store.snapshot = snapshot;
});
const membership = $derived({
  status,
  created_at: '2026-01-02T03:04:05Z',
} as unknown as Membership);
</script>
{#if mode==='chat'}<MessageBubble role="agent" author="Ada" content="Caller body" /><MessageBubble role="agent" content="Fallback author" />
{:else if mode==='membership'}<MembershipCard {membership} tenant={{name:'Caller tenant'} as Tenant} role={{name:'Caller role'} as Role} />
{:else if mode==='relation'}<RelationInput name="relation" label="Customer XML" search={async()=>[]} onCreate={async()=>({id:'new',label:'Caller'})} />
{:else if registry}<StagedControlReview {registry} formId="profile" {labels} />{/if}
