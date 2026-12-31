<script lang="ts">
import { fieldWords } from '@happyvertical/smrt-svelte/operations/forms';
import { ShellSectionIcon } from '@happyvertical/smrt-svelte/workspace';
import { useI18n as useShellI18n } from '@happyvertical/smrt-ui/i18n';
import { M as ShellM } from '../../i18n/messages.js';
import type { PageProps } from './$types';

const shellT = useShellI18n().t;
let { data }: PageProps = $props();
</script>
<svelte:head><title>{shellT(ShellM['app_shell.actions.title'])}</title></svelte:head>
<div class="smrt-app-shell__page">
  <header class="smrt-app-shell__head"><h1>{shellT(ShellM['app_shell.actions.title'])}</h1></header>
  {#if data.groups.length === 0}<p class="smrt-app-shell__empty">{shellT(ShellM['app_shell.actions.none'])}</p>{/if}
  {#each data.groups as group (group.recipe)}
    <section class="smrt-app-shell-actions__group" aria-labelledby={`actions-${group.recipe}`}>
      <h2 class="smrt-app-shell-actions__heading" id={`actions-${group.recipe}`}>{fieldWords(group.recipe)}</h2>
      <ul class="smrt-app-shell__list">
        {#each group.actions as action (action.href)}
          <li class="smrt-app-shell-actions__item">
            <a class="smrt-app-shell-actions__link" href={action.href}>
              <ShellSectionIcon name="clipboard" size={20} />
              <span>
                <strong>{action.title}</strong>
                {#if action.description}<span class="smrt-app-shell-actions__summary">{action.description}</span>{/if}
              </span>
            </a>
          </li>
        {/each}
      </ul>
    </section>
  {/each}
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .smrt-app-shell-actions__group {
    margin-block-end: var(--smrt-spacing-lg);
  }

  .smrt-app-shell-actions__link {
    display: flex;
    align-items: center;
    gap: var(--smrt-spacing-sm);
    min-block-size: max(var(--smrt-touch-target-min), 3.5rem);
    padding-block: var(--smrt-spacing-sm);
  }

  .smrt-app-shell-actions__summary {
    display: block;
  }
}

@layer smrt.theme {
  .smrt-app-shell-actions__heading {
    font-size: var(--smrt-typography-title-medium-size);
  }

  .smrt-app-shell-actions__item {
    border-block-end: var(--smrt-hairline);
  }

  .smrt-app-shell-actions__link {
    color: var(--smrt-color-on-surface);
    text-decoration: none;
  }

  .smrt-app-shell-actions__summary {
    color: var(--smrt-color-on-surface-variant);
    font-size: var(--smrt-typography-body-small-size);
  }

  .smrt-app-shell-actions__link:hover strong,
  .smrt-app-shell-actions__link:focus-visible strong {
    color: var(--smrt-color-primary);
    text-decoration: underline;
  }
}
</style>
