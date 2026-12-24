<script lang="ts">
import { ThemeProvider } from '@happyvertical/smrt-ui/themes';
import type { ComponentProps } from 'svelte';
import OnboardingPage from '../../cookbook-template/src/routes/onboarding/+page.svelte';
const { data }: ComponentProps<typeof OnboardingPage> = $props();
</script>
<ThemeProvider persist={false}><OnboardingPage {data} /></ThemeProvider>
