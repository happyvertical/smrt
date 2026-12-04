<script lang="ts">
import { createToaster, ToastViewport } from '@happyvertical/smrt-ui/feedback';
import { createI18nContext, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import { untrack } from 'svelte';
import { messageCatalog } from '../../../i18n/catalog.js';
import {
  createOverviewAssistant,
  type OverviewAssistantOptions,
} from '../assistant.svelte.js';
import { createOverviewAssistantSurface } from '../assistant-surface.js';
import { createOverview } from '../controller.svelte.js';
import OverviewAssistantUndo from '../OverviewAssistantUndo.svelte';
import OverviewGrid from '../OverviewGrid.svelte';
import { sectionOverviewDefaults } from '../section-defaults.js';
import type { OverviewOverride } from '../types.js';
import { coreRegistry } from './app-fixtures.js';

const {
  override,
  customCaptions = false,
}: {
  override?: OverviewOverride;
  customCaptions?: boolean;
} = $props();
function snapshot(locale: string) {
  return {
    locale,
    messages: {
      ...Object.fromEntries(
        messageCatalog.messages
          .filter((entry) => entry.locale === locale)
          .map(({ key, template }) => [key, template]),
      ),
      'test.model': locale === 'es' ? 'Evento {model}' : 'Event',
    },
  };
}
const store = setI18nContext(createI18nContext(snapshot('en')));
const registry = coreRegistry();
const definition = {
  id: 'test-overview',
  models: ['events:Event'],
  defaults: sectionOverviewDefaults({
    dataWidgets: true,
    lead: {
      id: 'events:Event',
      name: 'Event',
      plural: 'Events',
      nameKey: 'test.model',
    },
  }),
};
let current = $state.raw<OverviewOverride | null>(
  untrack(() => override ?? null),
);
const controller = createOverview({
  definition,
  registry,
  override: () => current,
  onchange: (next) => {
    current = next;
  },
});
const toaster = createToaster();
const captions: OverviewAssistantOptions = untrack(() =>
  customCaptions
    ? {
        message: () => 'The assistant updated this overview.',
        undoLabel: 'Undo',
      }
    : {},
);
const assistant = createOverviewAssistant(controller, {
  toaster,
  translate: store.t,
  ...captions,
});

export function setLocale(locale: string) {
  store.snapshot = snapshot(locale);
}
export function describeTitles() {
  const server = createOverviewAssistantSurface({
    definition,
    registry,
    override: current,
    revision: null,
    canCustomize: true,
    persist: () => ({ ok: true }),
    translate: (key) => store.t(key),
  });
  return [assistant.describe(), server.describe()].map((description) =>
    description.widgets.find(({ id }) => id === 'latest'),
  );
}
export function resize() {
  return assistant.apply([{ op: 'resize', id: 'latest', span: 3 }]);
}
export function readOverride() {
  return current;
}
</script>
<OverviewGrid {controller} editing={true} models={[{value:'events:Event',label:'Event'}]} />
<OverviewAssistantUndo {assistant} />
<ToastViewport {toaster} />
