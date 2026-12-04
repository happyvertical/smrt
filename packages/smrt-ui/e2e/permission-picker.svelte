<script lang="ts">
import '../src/themes/styles/smrt.css';
import PasswordInput from '../src/components/forms/PasswordInput.svelte';
import PermissionPicker from '../src/components/permissions/PermissionPicker.svelte';
import { spanishMessages } from '../src/i18n/catalog.es.js';
import { createI18nContext, setI18nContext } from '../src/i18n/context.svelte.js';

let { scheme = 'light', nativeContract = false }: {
  scheme?: 'light' | 'dark';
  nativeContract?: boolean;
} = $props();
const i18n = setI18nContext(createI18nContext());
const english = { locale: 'en', messages: {} };
const spanish = {
  locale: 'es',
  messages: {
    ...Object.fromEntries(spanishMessages.map(({ key, template }) => [key, template])),
    'ui.password_input.mismatch_message': '',
  },
};
const nativePermissions = [
  { slug: '.read', name: 'Pending grant' },
  { slug: '.write', name: 'Original grant' },
  { slug: 'authored.en', name: 'English authored', category: 'Other' },
  { slug: 'authored.es', name: 'Spanish authored', category: 'Otros' },
];
let selected = $state(['.write']);
function retryGrants() {
  selected = ['.write'];
}
$effect(() => {
  if (!nativeContract) return;
  window.addEventListener('permission-picker:host-retry', retryGrants);
  return () => window.removeEventListener('permission-picker:host-retry', retryGrants);
});
const longSlug = `construction.${'extraordinarily_long_unbroken_permission_segment_'.repeat(4)}manage`;
const permissions = [
  { slug: 'projects.read', name: 'Read projects', category: 'Projects' },
  { slug: longSlug, name: `Manage ${'SpecialistConstructionRecords'.repeat(4)}`, category: 'Construction' },
];
</script>

<main data-theme="smrt" data-color-scheme={scheme}>
  {#if nativeContract}
    <form aria-label="Role grants">
      <PermissionPicker permissions={nativePermissions} name="grant" {selected} />
    </form>
    <form aria-label="Credential form" onsubmit={(event) => event.preventDefault()}>
      <PasswordInput id="credential" name="password" minlength={8} required confirm />
      <button type="submit">Check credentials</button>
    </form>
    <button type="button" onclick={() => i18n.snapshot = i18n.locale === 'es' ? english : spanish}>Switch locale</button>
    <button type="button" onclick={retryGrants}>Retry grants</button>
  {:else}
    <form aria-label="Role grants">
      <PermissionPicker {permissions} selected={[longSlug]} />
    </form>
  {/if}
</main>

<style>
  :global(html, body) { margin: 0; }
  main { min-block-size: 100vh; padding: var(--smrt-spacing-4); color: var(--smrt-color-on-surface); background: var(--smrt-color-surface); font-family: var(--smrt-font-family); }
</style>
