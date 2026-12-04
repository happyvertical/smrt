<script lang="ts">
import EditForm from '../../screens/EditForm.svelte';
import type { ScreenCollectionDefinition } from '../../screens/types.js';
import { getCookbookContext } from '../context.js';

let {
  definition,
  entryId,
}: { definition?: ScreenCollectionDefinition; entryId?: string } = $props();
const ctx = getCookbookContext();
const projected = $derived(
  definition ? ctx.screenDefinition?.(definition, entryId) : undefined,
);
const references = {
  '@happyvertical/smrt-profiles:Profile': {
    definition: {
      objectRef: '@happyvertical/smrt-profiles:Profile',
      className: 'Profile',
      name: 'profiles',
      fields: { name: { type: 'text' as const } },
    },
    source: {
      list: async () => [{ id: 'profile-one', name: 'Existing actor' }],
    },
  },
};
</script>
{#if projected}<EditForm definition={projected} {references} onsubmit={()=>{}} /><pre data-testid="projected-fields">{JSON.stringify(projected)}</pre>{/if}
<button onclick={()=>ctx.setOverride('section:other',{version:1,changed:{latest:{span:2}}})}>Edit other section</button>
<pre data-testid="absent-override">{JSON.stringify(ctx.overrideFor('section:later'))}</pre>

<span data-testid="available-page">{ctx.shell.overviews['section:later']?.definition.id ?? 'absent'}</span>
