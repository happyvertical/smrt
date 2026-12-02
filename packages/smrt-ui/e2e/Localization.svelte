<script lang="ts">
import '../src/themes/styles/material.css';
import '../src/styles/tokens.css';
import ThemeProvider from '../src/themes/ThemeProvider.svelte';
import SemanticLocaleHarness from '../src/i18n/__tests__/SemanticLocaleHarness.svelte';
import FoundationLocaleHarness from '../src/i18n/__tests__/FoundationLocaleHarness.svelte';
</script>
<ThemeProvider preset="material" colorScheme="light" scope="local"><main><FoundationLocaleHarness /><SemanticLocaleHarness /></main></ThemeProvider>
<style>
main { max-inline-size: 100%; padding: 0.75rem; box-sizing: border-box; overflow-wrap: anywhere; }
:global(body) { margin:0; }
</style>
