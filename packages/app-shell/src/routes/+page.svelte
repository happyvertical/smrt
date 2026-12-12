<script lang="ts">
import { Button, Card } from '@happyvertical/smrt-ui';
import { Alert } from '@happyvertical/smrt-ui/feedback';
import { useI18n as useShellI18n } from '@happyvertical/smrt-ui/i18n';
import { EmptyState } from '@happyvertical/smrt-ui/layout';
import { M as ShellM } from '../i18n/messages.js';

const shellI18n = useShellI18n();
const shellT = shellI18n.t;
const setupLinkMarker = '\uE000';
const setupParts = $derived(
  shellT(ShellM['app_shell.home.local_setup'], {
    setupLink: setupLinkMarker,
  }).split(setupLinkMarker),
);
const { greeting } = $derived(
  createLocalizedGreeting(shellT, shellI18n.locale),
);
const { modelHref } = $derived(createLocalizedMenu(shellT, shellI18n.locale));

import { createLocalizedGreeting } from '#lib/ui/greeting.js';
import { createLocalizedMenu } from '#lib/ui/menu.js';
import type { PageProps } from './$types';

let { data }: PageProps = $props();

const description = $derived(data.description);
const models = $derived(Object.entries(description?.models ?? {}));
const hello = $derived(greeting(data.session.user));
</script>

<svelte:head><title>{description?.name ?? data.productName ?? shellT(ShellM["app_shell.page.my_app"])}</title></svelte:head>

<div class="smrt-app-shell__page" data-smrt-component="AppShellHome">
  {#if !data.session.authenticated}
    <header class="smrt-app-shell__head" data-smrt-part="header"><h1>{data.productName ?? shellT(ShellM["app_shell.page.my_app"])}</h1></header>
    <Card padding="sm" data-smrt-part="panel">
      <p><strong>{shellT(ShellM["app_shell.page.you_are_signed_out"])}</strong></p>
      {#if data.hosted}
        {#if data.signInFailed}
          <Alert variant="warning" class="smrt-app-shell__notice">
            <span data-smrt-part="status">
              {shellT(ShellM["app_shell.page.that_signin_did_not_work_try_again"])}
            </span>
          </Alert>
        {/if}
        {#if data.signIn}
          <p>
            <Button href={data.signIn} data-smrt-part="trigger">{shellT(ShellM["app_shell.page.sign_in"])}</Button>
          </p>
        {:else}
          <p class="smrt-app-shell__muted">
            {shellT(ShellM["app_shell.page.signin_is_not_set_up_for_this_app_yet"])}
          </p>
        {/if}
      {:else if data.desktop}
        <p class="smrt-app-shell__muted">
          {shellT(ShellM["app_shell.page.quit_and_reopen_the_app_to_sign_back_in"])}
        </p>
      {:else}
        <p class="smrt-app-shell__muted">
          {#snippet setupLink()}<a class="smrt-app-shell__link" href="/setup">{shellT(ShellM["app_shell.page.set_up_the_owner"])}</a>{/snippet}
          {#each setupParts as part, i}{#if i > 0}{@render setupLink()}{/if}{part}{/each}
        </p>
      {/if}
    </Card>
  {:else if !description}
    <header class="smrt-app-shell__head" data-smrt-part="header"><h1>{data.productName ?? shellT(ShellM["app_shell.page.my_app"])}</h1></header>
    <Alert variant="warning" role="status" class="smrt-app-shell__notice">
      <span data-smrt-part="status">
        {shellT(ShellM["app_shell.page.only_the_owner_of_this_app_can_see_its_data"])}
      </span>
    </Alert>
  {:else}
    <header class="smrt-app-shell__head" data-smrt-part="header">
      <div>
        <h1>{description.name}</h1>
        <p class="smrt-app-shell__sub">{hello}</p>
      </div>
      {#if description.pendingApprovals > 0}
        <Button href="/approvals" data-smrt-part="trigger">
          {shellT(ShellM[description.pendingApprovals === 1 ? 'app_shell.home.pending_approval_one' : 'app_shell.home.pending_approval_other'], {
            count: new Intl.NumberFormat(shellI18n.locale).format(description.pendingApprovals),
          })}
        </Button>
      {/if}
    </header>

    {#if models.length === 0 && description.staff}
      <div data-smrt-part="empty">
        <EmptyState
          description={shellT(ShellM["app_shell.page.nothing_has_been_shared_with_you_yet"])}
          icon={null}
          size="sm"
        />
      </div>
    {:else if models.length === 0}
      <div data-smrt-part="empty">
        <EmptyState
          title={shellT(ShellM["app_shell.page.your_app_is_empty"])}
          titleElement="p"
          description={shellT(ShellM["app_shell.page.ask_the_assistant_to_build_something_for_example_track_my_chores_with_a_due"])}
          icon={null}
          size="sm"
        >
          {#snippet action()}
            <Button href="/import" data-smrt-part="trigger">{shellT(ShellM["app_shell.page.import_a_workbook"])}</Button>
          {/snippet}
        </EmptyState>
      </div>
    {:else}
      <h2 class="smrt-app-shell-home__sr-only" data-smrt-part="label">{shellT(ShellM["app_shell.page.your_data"])}</h2>
      <ul class="smrt-app-shell__tiles" data-smrt-part="list">
        {#each models as [name, model] (name)}
          {@const c = data.counts[name]}
          <li>
            <Card as="a" padding="sm" class="smrt-app-shell__tile" href={modelHref(name)} data-smrt-part="link">
              <strong>{c ? `${c.count}${c.capped ? '+' : ''}` : '–'}</strong>
              <span>{model.label || name}</span>
              <span class="smrt-app-shell__muted" data-smrt-part="description">
                {shellT(ShellM[c?.count===1?'app_shell.home.records_one':'app_shell.home.records_other'])}
              </span>
            </Card>
          </li>
        {/each}
      </ul>
    {/if}
  {/if}
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .smrt-app-shell-home__sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  .smrt-app-shell__tiles :global(.smrt-app-shell__tile span) {
    display: block;
  }
}
</style>
