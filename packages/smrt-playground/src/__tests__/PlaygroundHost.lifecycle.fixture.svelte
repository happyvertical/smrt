<script lang="ts">
import { type I18nStore, setI18nContext } from '@happyvertical/smrt-ui/i18n';
import { untrack } from 'svelte';
import PlaygroundHost, {
  type Props as HostProps,
} from '../svelte/PlaygroundHost.svelte';
import type { SmrtPlaygroundModule } from '../types.js';

interface Props {
  store: I18nStore;
  modules: SmrtPlaygroundModule[];
  entryId: string;
  host?: HostProps;
}
let { store, modules, entryId, host = {} }: Props = $props();
setI18nContext(untrack(() => store));

export function replaceModules(next: SmrtPlaygroundModule[]) {
  modules = next;
}
export function selectEntry(id: string) {
  entryId = id;
}
</script>

<PlaygroundHost {modules} selectedEntryId={entryId} embedded={true} {...host} />
