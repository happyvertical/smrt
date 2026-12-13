<!--
  The small mark beside a local model server's name on the Local Models
  buttons. Ollama and Lemonade show their own logos (unmodified, bundled);
  any other detected server gets a generic server icon.
  Trademarks of their respective owners; used to identify the product.
  The name is visible next to it, so the mark is decorative (alt="").
-->
<script lang="ts">
import { LEMONADE_MARK, OLLAMA_MARK } from './local-server-marks.js';

const { id }: { id: string } = $props();
</script>

{#if id === 'ollama'}
  <svg class="smrt-connect-ai__mark smrt-connect-ai__mark-light" viewBox={OLLAMA_MARK.light.viewBox} aria-hidden="true" focusable="false"><path fill-rule="evenodd" clip-rule="evenodd" d={OLLAMA_MARK.light.d} fill="black" /></svg>
  <svg class="smrt-connect-ai__mark smrt-connect-ai__mark-dark" viewBox={OLLAMA_MARK.dark.viewBox} aria-hidden="true" focusable="false"><path fill-rule="evenodd" clip-rule="evenodd" d={OLLAMA_MARK.dark.d} fill="white" /></svg>
{:else if id === 'lemonade'}
  <img class="smrt-connect-ai__mark" src={LEMONADE_MARK} alt="" width="24" height="24" />
{:else}
  <svg class="smrt-connect-ai__mark smrt-connect-ai__mark-generic" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="3" y="4" width="18" height="6" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.5" /><rect x="3" y="14" width="18" height="6" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.5" /><circle cx="7" cy="7" r="1" fill="currentColor" /><circle cx="7" cy="17" r="1" fill="currentColor" /></svg>
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .smrt-connect-ai__mark {
    inline-size: 1.5rem;
    block-size: 1.5rem;
    flex: none;
    object-fit: contain;
  }
  .smrt-connect-ai__mark-dark {
    display: none;
  }
  :global([data-color-scheme='dark']) .smrt-connect-ai__mark-light {
    display: none;
  }
  :global([data-color-scheme='dark']) .smrt-connect-ai__mark-dark {
    display: inline;
  }
}
</style>
