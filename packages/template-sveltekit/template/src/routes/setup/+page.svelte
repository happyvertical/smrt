<script lang="ts">
import { useI18n as useShellI18n } from '@happyvertical/smrt-ui/i18n';
import { M as ShellM } from '../../lib/i18n/surface.js';
const shellI18n = useShellI18n();
const shellT = shellI18n.t;

  import { enhance } from '$app/forms';
  import { OwnerSetupForm } from '@happyvertical/smrt-svelte/app';
  import type { PageProps } from './$types';

  let { data, form }: PageProps = $props();
</script>

<svelte:head><title>{shellT(ShellM["template_sveltekit.page.set_up_your_local_application"])}</title></svelte:head>

<OwnerSetupForm {data} {form} {enhance} title={data.productName ?? shellT(ShellM["template_sveltekit.brand.application_title"])} />
