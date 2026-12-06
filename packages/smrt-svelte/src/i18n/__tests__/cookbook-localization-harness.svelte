<script lang="ts">
import type { Cookbook } from '@happyvertical/smrt-types';
import type { I18nSnapshot } from '@happyvertical/smrt-ui/i18n';
import CookbookApp from '../../components/cookbook/CookbookApp.svelte';
import CookbookSectionPage from '../../components/cookbook/CookbookSectionPage.svelte';
import type { CookbookCatalog } from '../../components/cookbook/types.js';

let {
  snapshot,
  customLabel,
  onChange,
}: {
  snapshot: I18nSnapshot;
  customLabel?: string;
  onChange?: (cookbook: Cookbook) => void;
} = $props();
export function changeSnapshot(next: I18nSnapshot) {
  snapshot = next;
}
const catalog: CookbookCatalog = {
  recipes: [
    {
      id: 'test.menu',
      label: 'Menu',
      labelKey: 'app.recipe.menu',
      models: ['@test/app:Note'],
      nav: [
        {
          model: '@test/app:Note',
          label: 'Notes',
          labelKey: 'app.recipe.notes',
          description: 'Saved notes',
          descriptionKey: 'app.recipe.description',
        },
      ],
    },
  ],
  models: [{ id: '@test/app:Note', name: 'Note', packageId: 'app' }],
};
const cookbook = $derived({
  $schema: 'https://happyvertical.com/schemas/smrt/cookbook/v1.json',
  version: 1 as const,
  recipes: ['test.menu'],
  features: [],
  policies: [],
  ...(customLabel
    ? {
        layout: {
          version: 1 as const,
          items: { 'item:app:Note': { label: customLabel } },
        },
      }
    : {}),
} satisfies Cookbook);
</script>
<CookbookApp {catalog} {cookbook} i18n={snapshot} title="Demo" webmcp={false} oncookbookchange={onChange} config={{left:{initial:'expanded'}}}>
<CookbookSectionPage sectionId="section:test.menu" />
</CookbookApp>
