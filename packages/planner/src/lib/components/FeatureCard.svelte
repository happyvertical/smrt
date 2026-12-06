<script lang="ts">
import { M } from '../i18n/strings.js';
import { usePlannerI18n } from '../i18n/use-planner-i18n.js';

const i18n = usePlannerI18n();

import { DEMO_MODE_LABEL } from '../features/demo.js';

import { translatePlannerStock } from '../i18n/stock.js';

const stock = (text: string) => translatePlannerStock(text, i18n.t);

import { Badge, Disclosure } from '@happyvertical/smrt-ui';
import { Switch } from '@happyvertical/smrt-ui/forms';
import { type FeatureCard, optionList } from '../features/catalogue.ts';

interface Props {
  card: FeatureCard;
  on: boolean;
  /** Names of the recipes that keep this one on; non-empty locks the switch. */
  lockedBy: string[];
  /** Names of the recipes switching it on would also add. */
  alsoAdds: string[];
  onchange: (on: boolean) => void;
}

const { card, on, lockedBy, alsoAdds, onchange }: Props = $props();

const demo = $derived(card.demo);
const why = $derived(
  (demo?.reasons.length ?? 0) > 0 ||
    card.ownMode !== undefined ||
    card.packageNote !== undefined,
);
const secrets = $derived([
  ...new Set(card.providers.flatMap((p) => p.secrets)),
]);
const id = $derived(`feature-${card.id}`);
</script>

<li class="smrt-feature-card__root" class:smrt-feature-card__selected={on} data-smrt-component="FeatureCard">
  <div class="smrt-feature-card__head" data-smrt-part="header">
    <h3>{card.label}</h3>
    {#if demo}
      <Badge variant={demo.variant} size="sm" title={stock(demo.meaning)}>{stock(demo.label)}</Badge>
    {/if}
  </div>
  <p class="smrt-feature-card__summary" data-smrt-part="summary" id={`${id}-summary`}>{card.summary}</p>
  <p class="smrt-feature-card__meta" data-smrt-part="meta">
    {#if demo}
      {stock(demo.meaning)}
    {:else}
      {i18n.t(M["planner.copy.demo_status_not_reported_for_this_feature_68a496"])}
    {/if}
  </p>

  {#if card.agentAccess}
    <p class="smrt-feature-card__meta smrt-feature-card__agent-access" data-smrt-part="meta">{stock(card.agentAccess)}</p>
  {/if}

  <h4>{i18n.t(M["planner.copy.you_get_4cd8ef"])}</h4>
  <ul class="smrt-feature-card__plain" data-smrt-part="list" aria-label={i18n.t(M["planner.copy.value1_what_you_get_88507e"], { value1: card.label })}>
    {#each card.gets as item (`${item.kind}:${item.label}`)}
      <li>
        <span class="smrt-feature-card__kind" data-smrt-part="badge">{i18n.stock(item.kindLabel)}</span>
        {item.label}{#if item.where}<span class="smrt-feature-card__meta smrt-feature-card__where" data-smrt-part="meta">({item.kind === 'shell-widget' ? stock(item.where) : item.where})</span>{/if}
      </li>
    {/each}
  </ul>

  {#if card.providers.length}
    <h4>{i18n.t(M["planner.copy.needs_5f9bbd"])}</h4>
    <ul class="smrt-feature-card__plain" data-smrt-part="list" aria-label={i18n.t(M["planner.copy.value1_providers_9103d0"], { value1: card.label })}>
      {#each card.providers as provider (provider.id)}
        <li>
          <span class="smrt-feature-card__kind" data-smrt-part="badge">{i18n.stock(provider.kindLabel)}</span>
          {provider.required ? i18n.t(M["planner.copy.required_4850b1"]) : i18n.t(M["planner.copy.optional_59be71"])}: {optionList(provider.options, 'or', i18n.locale)}.
          {#if provider.browserOptions.length}
            <span class="smrt-feature-card__meta" data-smrt-part="meta">
              {optionList(provider.browserOptions, 'and', i18n.locale)}
              {provider.browserOptions.length === 1 ? i18n.t(M["planner.copy.runs_1f64ff"]) : i18n.t(M["planner.copy.run_acba25"])} {i18n.t(M["planner.copy.in_the_browser_with_no_key_26c1b8"])}
            </span>
          {/if}
        </li>
      {/each}
    </ul>
    {#if secrets.length}
      <p class="smrt-feature-card__meta" data-smrt-part="meta">
        {i18n.t(M["planner.copy.secrets_names_only_a2e153"])}
        {#each secrets as name, index (name)}<code>{name}</code>{index < secrets.length - 1 ? ', ' : ''}{/each}
      </p>
    {/if}
  {/if}

  {#if !on && alsoAdds.length}
    <p class="smrt-feature-card__meta" data-smrt-part="meta">{i18n.t(M["planner.copy.also_adds_9d9324"])} {alsoAdds.join(', ')}.</p>
  {/if}

  {#if why}
    <Disclosure title={demo ? i18n.t(M["planner.copy.why_value1_19dcab"], { value1: stock(demo.label) }) : i18n.t(M["planner.copy.details_45989d"])}>
      {#if demo?.reasons.length}
        <ul class="smrt-feature-card__plain smrt-feature-card__reasons" data-smrt-part="list" aria-label={i18n.t(M["planner.copy.value1_reasons_9ce836"], { value1: card.label })}>
          {#each demo.reasons as reason (reason)}<li>{reason}</li>{/each}
        </ul>
      {/if}
      {#if card.ownMode && demo}
        <p class="smrt-feature-card__meta" data-smrt-part="meta">{i18n.t(M["planner.copy.on_its_own_it_would_be_ed2476"])} {stock(DEMO_MODE_LABEL[card.ownMode])}{i18n.t(M["planner.copy.what_it_needs_sets_81d1d8"])} {stock(demo.label)}.</p>
      {/if}
      {#if card.packageNote}<p class="smrt-feature-card__meta" data-smrt-part="meta">{card.packageNote}</p>{/if}
    </Disclosure>
  {/if}

  <div class="smrt-feature-card__foot" data-smrt-part="footer">
    <Switch
      label={card.label}
      checked={on}
      disabled={lockedBy.length > 0}
      aria-describedby={`${id}-summary${lockedBy.length ? ` ${id}-locked` : ''}`}
      onchange={(event) => onchange(event.currentTarget.checked)}
    />
    {#if lockedBy.length}
      <p class="smrt-feature-card__meta" data-smrt-part="meta" id={`${id}-locked`}>{i18n.t(M["planner.copy.stays_on_while_52f861"])} {lockedBy.join(', ')} {i18n.t(M["planner.copy.needs_it_dc9fb6"])}</p>
    {/if}
  </div>
</li>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  h3,
  h4,
  p {
    margin: 0;
  }
  .smrt-feature-card__root {
    display: grid;
    align-content: start;
    gap: var(--smrt-spacing-2);
    padding: var(--smrt-spacing-4);
  }
  .smrt-feature-card__head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--smrt-spacing-2);
  }
  .smrt-feature-card__plain {
    display: grid;
    gap: var(--smrt-spacing-1);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .smrt-feature-card__kind {
    margin-inline-end: var(--smrt-spacing-1);
    padding: 0 var(--smrt-spacing-2);
  }
  .smrt-feature-card__reasons {
    margin-block-end: var(--smrt-spacing-2);
  }
  .smrt-feature-card__foot {
    display: grid;
    gap: var(--smrt-spacing-1);
    margin-top: var(--smrt-spacing-2);
  }
  .smrt-feature-card__where {
    margin-inline-start: 0.35em;
  }
}

@layer smrt.theme {
  .smrt-feature-card__root {
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-large);
  }
  .smrt-feature-card__root.smrt-feature-card__selected {
    border-color: var(--smrt-color-primary);
  }
  h3 {
    font: var(--smrt-typography-title-medium-font);
    letter-spacing: var(--smrt-typography-title-medium-tracking);
  }
  h4 {
    color: var(--smrt-color-on-surface-variant);
    font: var(--smrt-typography-label-medium-font);
    letter-spacing: var(--smrt-typography-label-medium-tracking);
    font-weight: var(--smrt-typography-weight-semibold);
    text-transform: uppercase;
  }
  .smrt-feature-card__meta {
    color: var(--smrt-color-on-surface-variant);
    font-size: var(--smrt-typography-body-small-size);
  }
  .smrt-feature-card__plain {
    font-size: var(--smrt-typography-body-medium-size);
  }
  .smrt-feature-card__kind {
    border: var(--smrt-hairline);
    border-radius: var(--smrt-radius-large);
    color: var(--smrt-color-on-surface-variant);
    font-size: var(--smrt-typography-label-small-size);
  }
  code {
    font-family: var(--smrt-font-family-mono, ui-monospace, monospace);
    font-size: 0.85em;
  }
  .smrt-feature-card__summary {
    font-size: var(--smrt-typography-body-medium-size);
  }
  /* Forced colours: a switched-on feature's border colour is replaced, so it
  gets a Highlight frame. */
  @media (forced-colors: active) {
    .smrt-feature-card__root.smrt-feature-card__selected {
      border-color: Highlight;
      outline: 0.125rem solid Highlight;
    }
  }
}

</style>
