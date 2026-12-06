<script lang="ts">
import { untrack } from 'svelte';
import { setI18nContext, type I18nStore } from '@happyvertical/smrt-ui/i18n';
import CopyButton from '../src/lib/components/CopyButton.svelte';
import SectionIcons from '../src/lib/components/SectionIcons.svelte';
import SpecsPanel from '../src/lib/components/SpecsPanel.svelte';
import ThemeSection from '../src/lib/components/ThemeSection.svelte';
import { ThemeProvider } from '@happyvertical/smrt-ui/themes';

let { store, label = 'Mi café {name}' }: { store: I18nStore; label?: string } = $props();
setI18nContext(untrack(() => store));
</script>

<main>
  <SectionIcons section="invoicing" {label} />
  <SpecsPanel />
  <CopyButton text={label} {label} write={async () => {}} />
  <ThemeProvider><ThemeSection /></ThemeProvider>
</main>
