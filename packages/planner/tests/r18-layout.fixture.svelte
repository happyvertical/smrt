<script lang="ts">
import { useAdminShell } from '@happyvertical/smrt-svelte/workspace';

const shell = useAdminShell();
</script>

<button type="button" onclick={() => shell.revealPanelTemporarily('top')}>Open scope in fixture</button>
