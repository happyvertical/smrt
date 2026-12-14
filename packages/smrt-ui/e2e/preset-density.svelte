<script lang="ts">
import '../src/themes/styles/all.css';
import '../src/themes/styles/base.css';
import Input from '../src/components/forms/Input.svelte';
import Select from '../src/components/forms/Select.svelte';
import Button from '../src/components/ui/Button.svelte';
import ThemeProvider from '../src/themes/ThemeProvider.svelte';
import type { ThemeDensity, ThemePreset } from '../src/themes/types.js';

let { preset, density, inlineVariables }: {
  preset: ThemePreset;
  density: ThemeDensity;
  inlineVariables: boolean;
} = $props();
</script>

<ThemeProvider {preset} {density} {inlineVariables} colorScheme="light" persist={false} scope="local">
  <div data-default-controls>
    <Button>Save</Button>
    <Button href="/details">Details</Button>
    <Input aria-label="Name" />
    <Select aria-label="Status"><option>Active</option></Select>
  </div>
</ThemeProvider>
