<script lang="ts">
import {
  createI18nContext,
  type I18nSnapshot,
  setI18nContext,
} from '@happyvertical/smrt-ui/i18n';
import { type ComponentProps, untrack } from 'svelte';
import CommandPalette from '../../command-palette/CommandPalette.svelte';
import { createCommandPalette } from '../../command-palette/controller.svelte.js';
import { createModelProviders } from '../../command-palette/providers.js';
import ImportExport from '../../import-export/ImportExport.svelte';
import DetailScreen from '../DetailScreen.svelte';
import EditForm from '../EditForm.svelte';
import ListScreen from '../ListScreen.svelte';

let {
  snapshot,
  navigate,
  io,
  detail,
  edit,
  list,
}: {
  snapshot: I18nSnapshot;
  navigate?: (href: string) => void;
  io?: ComponentProps<typeof ImportExport>;
  detail?: ComponentProps<typeof DetailScreen>;
  edit?: ComponentProps<typeof EditForm>;
  list?: ComponentProps<typeof ListScreen>;
} = $props();

const i18n = setI18nContext(createI18nContext(untrack(() => snapshot)));
$effect(() => {
  i18n.snapshot = snapshot;
});

const palette = createCommandPalette({
  navigate: (href) => navigate?.(href),
  providers: [
    ...createModelProviders({
      manifest: {
        objects: {
          '@happyvertical/smrt-catalog:Widget': {
            className: 'Widget',
            qualifiedName: '@happyvertical/smrt-catalog:Widget',
            collection: 'widgets',
            decoratorConfig: {},
            fields: { name: { type: 'text' } },
          },
        },
      },
      translate: i18n.t,
      hasMessage: i18n.hasMessage,
    }),
    {
      id: 'literal',
      label: 'Authored group',
      items: () => [
        {
          id: 'owner',
          title: 'Authored {SKU}',
          href: '/literal',
          shortcut: 'Shift+P',
        },
      ],
    },
  ],
});
</script>

{#if io}
  <ImportExport {...io} />
{:else if detail}
  <DetailScreen {...detail} />
{:else if edit}
  <EditForm {...edit} />
{:else if list}
  <ListScreen {...list} />
{:else}
  <CommandPalette {palette} hotkeys={['Shift+K']} />
{/if}
