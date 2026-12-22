<script lang="ts">
import '@happyvertical/smrt-ui/themes/styles/base.css';
import '@happyvertical/smrt-ui/themes/styles/happyvertical.css';
import { ThemeProvider } from '@happyvertical/smrt-ui/themes';
import { Button } from '@happyvertical/smrt-ui/ui';
import TenantNav from '../src/components/workspace/admin-shell/TenantNav.svelte';

const query = new URLSearchParams(location.search);
const profile = query.has('classic') ? 'classic' : undefined;
const requestedDensity = query.get('density');
const density =
  requestedDensity === 'compact' || requestedDensity === 'touch'
    ? requestedDensity
    : undefined;
const items = [{ href: '/jobs', label: 'Jobs', icon: 'settings' }];
</script>

<ThemeProvider preset="happyvertical" colorScheme="light" comfortableControls={profile} {density} persist={false} scope="local">
  <main>
    <Button href="/jobs/new">Add job</Button>
    <form>
      <Button type="submit">Add project</Button>
    </form>
    <Button size="sm">Small action</Button>
    <Button density="touch">Touch action</Button>
    <Button density="comfortable">Local comfortable action</Button>
    <TenantNav {items} currentHref="/jobs" aria-label="Job navigation" />
    <TenantNav {items} currentHref="/jobs" aria-label="Job rail" collapsed />
    <ThemeProvider preset="happyvertical" colorScheme="light" {density} persist={false}>
      <Button>Nested action</Button>
    </ThemeProvider>
    <ThemeProvider preset="happyvertical" colorScheme="light" comfortableControls="current" {density} persist={false}>
      <Button>Current action</Button>
    </ThemeProvider>
  </main>
</ThemeProvider>

<style>
  main {
    line-height: 18px;
  }

  form :global(button) {
    min-block-size: 48px;
  }
</style>
