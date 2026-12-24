<script lang="ts">
import { PhoneAccessSettings } from '@happyvertical/smrt-svelte/settings';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { PageHeader } from '@happyvertical/smrt-ui/layout';
import { M } from '../../../lib/i18n/cookbook.js';
import type { PageProps } from './$types';

let { data }: PageProps = $props();
const { t } = useI18n();
const setup = $derived(!!data.onboarding && !data.onboarding.completed);
</script>

<svelte:head><title>{t(M['cookbook.phone_access.title'])}</title></svelte:head>

<main class="service">
  <PageHeader
    title={t(M['cookbook.phone_access.title'])}
    subtitle={t(M['cookbook.phone_access.intro'])}
    parents={setup
      ? [{ href: '/onboarding', label: t(M['cookbook.onboarding.return']) }]
      : [{ href: '/settings', label: t(M['cookbook.settings.title']) }]}
  />
  <PhoneAccessSettings initial={data.service} />
</main>

<style>
  @layer smrt.reset, smrt.structure, smrt.theme;

  @layer smrt.structure {
    .service {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      gap: var(--smrt-spacing-lg, 1.25rem);
      max-inline-size: 48rem;
      padding: var(--smrt-spacing-xl, 1.5rem);
    }
    @media (max-width: 30rem) {
      .service {
        padding: var(--smrt-spacing-md, 1rem);
      }
    }
  }
</style>
