<script lang="ts">
import { getThemeContext } from '@happyvertical/smrt-ui/themes';
import ThemeBridge from '../src/lib/components/ThemeBridge.svelte';

let { expose }: { expose: (context: ReturnType<typeof getThemeContext>) => void } =
  $props();
expose(getThemeContext());
</script>

<ThemeBridge />
