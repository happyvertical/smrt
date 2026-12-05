<script lang="ts">
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { useI18n } from '@happyvertical/smrt-ui/i18n';
  import { EmptyState } from '@happyvertical/smrt-ui/layout';
  import { Button } from '@happyvertical/smrt-ui/ui';
  const { t } = useI18n();
  let ready = $state(false);
  onMount(() => { ready = true; });
</script>

<!-- Fixture-only controls exercise the public SvelteKit client navigation API. -->
<Button disabled={!ready} onclick={() => goto('/_test/i18n?lang=en')}>English</Button>
<Button disabled={!ready} onclick={() => goto('/_test/i18n?lang=es')}>Español</Button>
<Button disabled={!ready} onclick={() => goto('/_test/i18n?lang=ar')}>العربية</Button>
<EmptyState title={t('app.home.empty')} />
