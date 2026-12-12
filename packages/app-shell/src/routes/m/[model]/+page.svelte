<script lang="ts">
import { Button } from '@happyvertical/smrt-ui';
import { useI18n as useShellI18n } from '@happyvertical/smrt-ui/i18n';
import { interfaceCount } from '../../../i18n/count.js';
import { M as ShellM } from '../../../i18n/messages.js';

const shellI18n = useShellI18n();
const shellT = shellI18n.t;
const { fieldLabel, recordLabel } = $derived(
  createLocalizedFields(shellT, shellI18n.locale),
);
const { modelHref } = $derived(createLocalizedMenu(shellT, shellI18n.locale));
const { formulaWords } = $derived(
  createLocalizedFormula(shellT, shellI18n.locale),
);

import RecordList from '#lib/components/RecordList.svelte';
import { can } from '#lib/ui/access.js';
import { createLocalizedFields } from '#lib/ui/fields.js';
import { createLocalizedFormula } from '#lib/ui/formula.js';
import { createLocalizedMenu } from '#lib/ui/menu.js';
import { prefilledNewHref } from '#lib/ui/related.js';
import type { PageProps } from './$types';

let { data }: PageProps = $props();

const description = $derived(data.description);
const info = $derived(description?.models[data.model]);
const filter = $derived(data.filter);
const filterTarget = $derived(
  filter ? data.references[filter.ref]?.find((r) => r.id === filter.id) : null,
);
const filterLabel = $derived(
  filter && filterTarget
    ? recordLabel(description?.models[filter.ref], filterTarget)
    : (filter?.id ?? ''),
);
const newHref = $derived(
  filter
    ? prefilledNewHref(data.model, filter.field, filter.id)
    : `${modelHref(data.model)}/new`,
);
</script>

<svelte:head><title>{info?.label ?? data.model}</title></svelte:head>

{#if description && info}
  <div class="smrt-app-shell__page">
    <header class="smrt-app-shell__head">
      <div>
        <h1>{info.label}</h1>
        <p class="smrt-app-shell__sub">
          {interfaceCount(data.rows.length, 'record', shellT, shellI18n.locale)}
        </p>
      </div>
      {#if can(description, data.model, 'create')}
        <Button href={newHref}>
          {shellT(ShellM['app_shell.model.create_record'], { model: info.label })}
        </Button>
      {/if}
    </header>
    {#if filter && info}
      <p class="smrt-app-shell__muted" role="status" data-smrt-part="status">
        {shellT(ShellM['app_shell.model.filtered_records'], {
          model: info.label,
          reference: filterLabel,
        })}
        <a class="smrt-app-shell__link" href={modelHref(data.model)} data-smrt-part="link">{shellT(ShellM["app_shell.page.show_all"])}</a>
      </p>
    {/if}
    <RecordList
      model={data.model}
      {description}
      rows={data.rows}
      references={data.references}
    />
    <details class="smrt-app-shell__card">
      <summary>{shellT(ShellM['app_shell.page.advanced_fields'])}</summary>
      <dl>
        {#each Object.entries(info.fields) as [name, field] (name)}
          <dt>{fieldLabel(name, field)}{#if field.calculated}{' '}<small class="smrt-app-shell__muted">{shellT(ShellM['app_shell.page.calculated'])}</small>{/if}</dt>
          <dd>{field.calculated ? formulaWords(field.calculated, info.fields) : field.type}</dd>
        {/each}
      </dl>
    </details>
  </div>
{/if}
