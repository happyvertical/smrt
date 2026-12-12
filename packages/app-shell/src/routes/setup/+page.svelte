<script lang="ts">
import { Card } from '@happyvertical/smrt-ui';
import { useI18n as useShellI18n } from '@happyvertical/smrt-ui/i18n';
import { M as ShellM } from '../../i18n/messages.js';

const shellI18n = useShellI18n();
const shellT = shellI18n.t;

import { OwnerSetupForm } from '@happyvertical/smrt-svelte/app';
import { enhance } from '$app/forms';
import type { PageProps } from './$types';

let { data, form }: PageProps = $props();
</script>

<svelte:head><title>{shellT(ShellM["app_shell.page.set_up_your_local_application"])}</title></svelte:head>

{#if data.desktop}
  <main id="smrt-admin-shell-main" tabindex="-1" class="smrt-app-shell__page" data-owner-setup="desktop">
    <Card padding="sm">
      <h1>{shellT(ShellM["app_shell.page.quit_and_reopen_the_app"])}</h1>
      <p class="smrt-app-shell__muted">
        {shellT(ShellM["app_shell.page.the_desktop_app_signs_you_in_on_its_own_if_you_see_this_page_quit_the_app_a"])}
      </p>
    </Card>
  </main>
{:else}
  <OwnerSetupForm {data} {form} {enhance} title={shellT(ShellM["app_shell.brand.application_title"])} />
{/if}
