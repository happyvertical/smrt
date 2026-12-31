<!--
  The template catalog: a list (icon, name, one line) and, once one is chosen, a
  detail view that says what it creates before anything is added. The parent
  owns `selected` so its footer Back can step from the detail to the list.
-->
<script lang="ts">
import { Icon } from '@happyvertical/smrt-ui';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { M as ShellM } from '../../i18n/messages.js';
import type {
  TemplateIconName,
  TemplateSummary,
} from '../templates/catalog.js';

interface Props {
  templates: TemplateSummary[];
  /** The chosen template's id, or null for the list. */
  selected: string | null;
  busy?: boolean;
  onadd: (id: string) => void;
}

let {
  templates,
  selected = $bindable(null),
  busy = false,
  onadd,
}: Props = $props();
const t = useI18n().t;

// Material Design icon paths (24 x 24).
const PATHS: Record<TemplateIconName, string> = {
  people:
    'M16 11c1.66 0 2.99-1.34 2.99-3S17.66 5 16 5s-3 1.34-3 3 1.34 3 3 3zm-8 0c1.66 0 2.99-1.34 2.99-3S9.66 5 8 5 5 6.34 5 8s1.34 3 3 3zm0 2c-2.33 0-7 1.17-7 3.5V19h14v-2.5c0-2.33-4.67-3.5-7-3.5zm8 0c-.29 0-.62.02-.97.05 1.16.84 1.97 1.97 1.97 3.45V19h6v-2.5c0-2.33-4.67-3.5-7-3.5z',
  receipt:
    'M18 17H6v-2h12v2zm0-4H6v-2h12v2zm0-4H6V7h12v2zM3 22l1.5-1.5L6 22l1.5-1.5L9 22l1.5-1.5L12 22l1.5-1.5L15 22l1.5-1.5L18 22l1.5-1.5L21 22V2l-1.5 1.5L18 2l-1.5 1.5L15 2l-1.5 1.5L12 2l-1.5 1.5L9 2 7.5 3.5 6 2 4.5 3.5 3 2v20z',
  box: 'M20 2H4c-1 0-2 .9-2 2v3.01c0 .72.43 1.34 1 1.69V20c0 1.1 1.1 2 2 2h14c.9 0 2-.9 2-2V8.7c.57-.35 1-.97 1-1.69V4c0-1.1-1-2-2-2zm-5 12H9v-2h6v2zm5-7H4V4h16v3z',
  calendar:
    'M19 3h-1V1h-2v2H8V1H6v2H5c-1.11 0-1.99.9-1.99 2L3 19c0 1.1.89 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm0 16H5V8h14v11z',
  wrench:
    'M22.7 19l-9.1-9.1c.9-2.3.4-5-1.5-6.9-2-2-5-2.4-7.4-1.3L9 6 6 9 1.6 4.7C.4 7.1.9 10.1 2.9 12.1c1.9 1.9 4.6 2.4 6.9 1.5l9.1 9.1c.4.4 1 .4 1.4 0l2.3-2.3c.5-.4.5-1.1.1-1.4z',
  list: 'M3 13h2v-2H3v2zm0 4h2v-2H3v2zm0-8h2V7H3v2zm4 4h14v-2H7v2zm0 4h14v-2H7v2zM7 7v2h14V7H7z',
};

const chosen = $derived(templates.find((entry) => entry.id === selected));
</script>

{#if chosen}
  <div class="smrt-app-shell-templates__detail">
    <div class="smrt-app-shell-templates__head">
      <span class="smrt-app-shell-templates__icon"><Icon path={PATHS[chosen.icon]} size={28} /></span>
      <div>
        <h2>{chosen.name}</h2>
        <p class="smrt-app-shell__muted">{chosen.description}</p>
      </div>
    </div>
    {#if chosen.recipes?.length}
      <h3>{t(ShellM['app_shell.templates.turns_on'])}</h3>
      <ul class="smrt-app-shell-templates__models">
        {#each chosen.recipes as recipe (recipe.id)}
          <li><strong>{recipe.label}</strong></li>
        {/each}
      </ul>
    {/if}
    {#if chosen.models.length}
    <h3>{t(ShellM['app_shell.templates.creates'])}</h3>
    <ul class="smrt-app-shell-templates__models">
      {#each chosen.models as model (model.name)}
        <li>
          <strong>{model.label}</strong> <span class="smrt-app-shell__muted">{model.fields.join(', ')}</span>
          {#each model.relationships ?? [] as relationship}
            <p class="smrt-app-shell-templates__relationship smrt-app-shell__muted">
              {t(ShellM['app_shell.templates.relationship'], relationship)}
            </p>
          {/each}
        </li>
      {/each}
    </ul>
    {/if}
    <div>
      <button type="button" class="smrt-app-shell__btn smrt-app-shell__btn-primary" disabled={busy} onclick={() => onadd(chosen.id)}>
        {busy ? t(ShellM['app_shell.templates.adding']) : t(ShellM['app_shell.templates.add'])}
      </button>
    </div>
  </div>
{:else if templates.length === 0}
  <p>{t(ShellM['app_shell.templates.empty'])}</p>
{:else}
  <div class="smrt-app-shell-templates__list">
    {#each templates as entry (entry.id)}
      <button type="button" class="smrt-app-shell-templates__item" onclick={() => (selected = entry.id)} disabled={busy}>
        <span class="smrt-app-shell-templates__icon"><Icon path={PATHS[entry.icon]} size={24} /></span>
        <span class="smrt-app-shell-templates__text">
          <strong>{entry.name}</strong>
          <span>{entry.description}</span>
        </span>
      </button>
    {/each}
  </div>
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-app-shell-templates__list {
    display: grid;
    gap: var(--smrt-spacing-3, 0.75rem);
  }
  .smrt-app-shell-templates__item {
    display: flex;
    align-items: center;
    gap: var(--smrt-spacing-4, 1rem);
    padding: var(--smrt-spacing-4, 1rem);
    cursor: pointer;
  }
  .smrt-app-shell-templates__text {
    display: grid;
    gap: var(--smrt-spacing-1, 0.25rem);
  }
  .smrt-app-shell-templates__icon {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    inline-size: 2.75rem;
    block-size: 2.75rem;
  }
  .smrt-app-shell-templates__detail {
    display: grid;
    gap: var(--smrt-spacing-4, 1rem);
  }
  .smrt-app-shell-templates__head {
    display: flex;
    align-items: center;
    gap: var(--smrt-spacing-4, 1rem);
  }
  .smrt-app-shell-templates__head h2,
  .smrt-app-shell-templates__head p,
  .smrt-app-shell-templates__detail h3 {
    margin: 0;
  }
  .smrt-app-shell-templates__relationship {
    margin-block: var(--smrt-spacing-1, 0.25rem) 0;
  }
  .smrt-app-shell-templates__models {
    display: grid;
    gap: var(--smrt-spacing-2, 0.5rem);
    margin: 0;
    padding-inline-start: var(--smrt-spacing-5, 1.25rem);
  }
}
@layer smrt.theme {
  .smrt-app-shell-templates__item {
    border: 0.0625rem solid var(--smrt-color-outline-variant);
    border-radius: var(--smrt-radius-md);
    background: var(--smrt-color-surface);
    color: var(--smrt-color-on-surface);
    font: inherit;
    text-align: start;
  }
  .smrt-app-shell-templates__item > .smrt-app-shell-templates__text > span {
    color: var(--smrt-color-on-surface-variant);
  }
  .smrt-app-shell-templates__item:hover:not(:disabled) {
    border-color: var(--smrt-color-primary);
  }
  .smrt-app-shell-templates__item:focus-visible {
    outline: medium solid var(--smrt-color-primary);
    outline-offset: 0.125rem;
  }
  .smrt-app-shell-templates__icon {
    border-radius: var(--smrt-radius-full);
    background: var(--smrt-color-primary-container);
    color: var(--smrt-color-on-primary-container);
  }
}
</style>
