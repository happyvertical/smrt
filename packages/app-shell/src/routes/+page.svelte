<script lang="ts">
import { ShellSectionIcon } from '@happyvertical/smrt-svelte/workspace';
import { Icon } from '@happyvertical/smrt-ui';
import { useI18n as useShellI18n } from '@happyvertical/smrt-ui/i18n';
import ContextHelpButton from '#lib/components/ContextHelpButton.svelte';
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
const { buildMenu, modelHref } = $derived(
  createLocalizedMenu(shellT, shellI18n.locale),
);

import { documentDrafts } from '#lib/ui/document-drafts.js';
import { canOpenTask, taskHref } from '#lib/ui/experience.js';
import { createLocalizedGreeting } from '#lib/ui/greeting.js';
import { createLocalizedMenu, modelNavigation } from '#lib/ui/menu.js';
import type { Description } from '#lib/ui/types.js';
import type { PageProps } from './$types';

let { data }: PageProps = $props();

const description = $derived(data.description);
const models = $derived(Object.entries(description?.models ?? {}));
const experience = $derived(description?.experience);
const navigation = $derived(modelNavigation(description));
const modelIcons = $derived(
  new Map(buildMenu(description).map(({ id, icon }) => [id, icon])),
);

const tasks = $derived(
  description && experience
    ? experience.tasks.filter(
        (task) =>
          canOpenTask(description, task) &&
          (task.kind !== 'create' ||
            (description.salePosting?.line.model !== task.model &&
              !description.transactions?.some(
                ({ lines }) => lines.model === task.model,
              ))),
      )
    : [],
);
const drafts = $derived(
  description
    ? documentDrafts(description).filter(
        (draft) =>
          !tasks.some(
            (task) => task.kind === 'create' && task.model === draft.model,
          ),
      )
    : [],
);
const appTitle = $derived(
  description?.name ??
    data.productName ??
    shellT(ShellM['app_shell.page.my_app']),
);
const experienceTitle = $derived(experience?.title.trim());
const title = $derived(
  experienceTitle &&
    normalizeHeading(experienceTitle) !== 'home' &&
    normalizeHeading(experienceTitle) !==
      normalizeHeading(shellT(ShellM['app_shell.menu.home_3a7869']))
    ? experienceTitle
    : appTitle,
);
const experienceDescription = $derived(experience?.description?.trim());
const subtitle = $derived(
  experienceDescription &&
    normalizeHeading(experienceDescription) !== normalizeHeading(title) &&
    normalizeHeading(experienceDescription) !==
      normalizeHeading(experienceTitle)
    ? experienceDescription
    : undefined,
);
const browseModels = $derived.by(() => {
  const taskModels = new Set(
    tasks.filter((task) => task.kind === 'browse').map((task) => task.model),
  );
  return navigation.primary.filter((model) => !taskModels.has(model));
});

function normalizeHeading(value = ''): string {
  return value
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[.!?]+$/, '')
    .toLowerCase();
}
const hello = $derived(greeting(data.session.user));
</script>

<svelte:head><title>{title}</title></svelte:head>

<div class="smrt-app-shell__page" data-smrt-component="AppShellHome">
  {#if !data.session.authenticated}
    <header class="smrt-app-shell__head" data-smrt-part="header"><h1>{data.productName ?? shellT(ShellM["app_shell.page.my_app"])}</h1></header>
    <div class="smrt-app-shell__card" data-smrt-part="panel">
      <p><strong>{shellT(ShellM["app_shell.page.you_are_signed_out"])}</strong></p>
      {#if data.hosted}
        {#if data.signInFailed}
          <p class="smrt-app-shell__alert smrt-app-shell__alert-warn" role="alert" data-smrt-part="status">
            {shellT(ShellM["app_shell.page.that_signin_did_not_work_try_again"])}
          </p>
        {/if}
        {#if data.signIn}
          <p>
            <a class="smrt-app-shell__btn smrt-app-shell__btn-primary" href={data.signIn} data-smrt-part="trigger">{shellT(ShellM["app_shell.page.sign_in"])}</a>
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
    </div>
  {:else if !description}
    <header class="smrt-app-shell__head" data-smrt-part="header"><h1>{data.productName ?? shellT(ShellM["app_shell.page.my_app"])}</h1></header>
    <p class="smrt-app-shell__alert smrt-app-shell__alert-warn" role="status" data-smrt-part="status">
      {shellT(ShellM["app_shell.page.only_the_owner_of_this_app_can_see_its_data"])}
    </p>
  {:else}
    <header class="smrt-app-shell__head" data-smrt-part="header">
      <div>
        <div class="smrt-app-shell__heading-label"><h1>{title}</h1><ContextHelpButton /></div>
        {#if subtitle}
          <p class="smrt-app-shell__sub">{subtitle}</p>
        {:else if !experience}
          <p class="smrt-app-shell__sub">{hello}</p>
        {/if}
      </div>
      {#if description.pendingApprovals > 0}
        <a class="smrt-app-shell__btn smrt-app-shell__btn-primary" href="/approvals" data-smrt-part="trigger">
          {shellT(ShellM[description.pendingApprovals === 1 ? 'app_shell.home.pending_approval_one' : 'app_shell.home.pending_approval_other'], {
            count: new Intl.NumberFormat(shellI18n.locale).format(description.pendingApprovals),
          })}
        </a>
      {/if}
    </header>

    {#if drafts.length && !experience}
      <ul class="smrt-app-shell__tiles" data-smrt-part="list">
        {#each drafts as draft (draft.model)}
          <li>
            <a class="smrt-app-shell__tile smrt-app-shell-home__task" href={`${modelHref(draft.model)}/new`} data-smrt-part="link">
              {shellT(ShellM[draft.label])}
              {#if drafts.filter((candidate) => candidate.kind === draft.kind).length > 1}
                <span class="smrt-app-shell__muted">{description.models[draft.model].label}</span>
              {/if}
            </a>
          </li>
        {/each}
      </ul>
    {/if}

    {#if models.length === 0 && description.staff}
      <div class="smrt-app-shell__empty" data-smrt-part="empty">
        <p class="smrt-app-shell__muted" data-smrt-part="description">
          {shellT(ShellM["app_shell.page.nothing_has_been_shared_with_you_yet"])}
        </p>
      </div>
    {:else if models.length === 0}
      <div class="smrt-app-shell__empty" data-smrt-part="empty">
        <p><strong>{shellT(ShellM["app_shell.page.your_app_is_empty"])}</strong></p>
        {#if !data.phonePages}<a class="smrt-app-shell__btn smrt-app-shell__btn-primary" href="/import" data-smrt-part="trigger">{shellT(ShellM["app_shell.page.import_a_workbook"])}</a>{/if}
        <p class="smrt-app-shell__muted" data-smrt-part="description">
          {shellT(ShellM["app_shell.page.ask_the_assistant_to_build_something_for_example_track_my_chores_with_a_due"])}
        </p>
      </div>
    {:else if experience}
      {#if tasks.length || drafts.length}
        <ul class="smrt-app-shell__tiles" data-smrt-part="list">
          {#each tasks as task (task.id)}
            <li>
              {@render taskLink(taskHref(task), task.label, task.kind === 'create' ? 'add' : modelIcons.get(`model:${task.model}`))}
            </li>
          {/each}
          {#each drafts as draft (draft.model)}
            <li>
              {@render taskLink(`${modelHref(draft.model)}/new`, shellT(ShellM[draft.label]), modelIcons.get(`model:${draft.model}`),
                drafts.filter((candidate) => candidate.kind === draft.kind).length > 1
                  ? description.models[draft.model].label
                  : undefined)}
            </li>
          {/each}
        </ul>
      {/if}
      {#if browseModels.length}
        <nav aria-label={shellT(ShellM['app_shell.page.your_data'])}>
          {@render modelLinks(browseModels, description)}
        </nav>
      {/if}
      {#if navigation.secondary.length}
        <details class="smrt-app-shell__card">
          <summary>{shellT(ShellM['app_shell.home.other_records'])}</summary>
          {@render modelLinks(navigation.secondary, description)}
        </details>
      {/if}
    {:else}
      <h2 class="smrt-app-shell-home__sr-only" data-smrt-part="label">{shellT(ShellM["app_shell.page.your_data"])}</h2>
      <ul class="smrt-app-shell__tiles" data-smrt-part="list">
        {#each models as [name, model] (name)}
          {@const c = data.counts[name]}
          <li>
            <a class="smrt-app-shell__tile" href={modelHref(name)} data-smrt-part="link">
              <strong>{c ? `${c.count}${c.capped ? '+' : ''}` : '–'}</strong>
              <span>{model.label || name}</span>
              <span class="smrt-app-shell__muted" data-smrt-part="description">
                {shellT(ShellM[c?.count===1?'app_shell.home.records_one':'app_shell.home.records_other'])}
              </span>
            </a>
          </li>
        {/each}
      </ul>
    {/if}
  {/if}
</div>

{#snippet taskLink(href: string, label: string, icon?: string, note?: string)}
  <a class="smrt-app-shell__tile smrt-app-shell-home__task" {href} data-smrt-part="link">
    {#if icon}<ShellSectionIcon name={icon} />{/if}
    <span>
      {label}
      {#if note}<span class="smrt-app-shell__muted">{note}</span>{/if}
    </span>
    <span class="smrt-app-shell-home__forward"><Icon name="chevron-right" size={18} /></span>
  </a>
{/snippet}

{#snippet modelLinks(names: string[], app: Description)}
  <ul class="smrt-app-shell-home__models">
    {#each names as model (model)}
      <li><a class="smrt-app-shell__link" href={modelHref(model)}>{app.models[model].label || model}</a></li>
    {/each}
  </ul>
{/snippet}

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
  .smrt-app-shell-home__models {
    display: flex;
    flex-wrap: wrap;
    gap: var(--smrt-spacing-sm, 0.5rem) var(--smrt-spacing-lg, 1rem);
    padding: 0;
    list-style: none;
  }
  .smrt-app-shell-home__task {
    display: flex;
    align-items: center;
    gap: var(--smrt-spacing-sm);
    min-block-size: 3.5rem;
  }
  .smrt-app-shell-home__forward {
    display: flex;
    margin-inline-start: auto;
  }
  .smrt-app-shell__tile span {
    display: block;
  }
}
@layer smrt.theme {
  .smrt-app-shell-home__task {
    font-weight: var(--smrt-typography-title-medium-weight, 600);
  }
}
</style>
