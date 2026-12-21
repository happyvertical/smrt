<!--
  ChoiceCard: one selectable AI choice (ChatGPT, a local server, a downloadable
  model, an API key) in the shared Connect AI look. A non-interactive group:
  the title names it, the status badge says Connected, and the action and the
  optional detail panel carry the only interactive content.
-->
<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Badge, Card } from '@happyvertical/smrt-ui/ui';
import type { Snippet } from 'svelte';
import { M } from '../../i18n/strings.connect-ai.js';

interface Props {
  /** Visible name; the card is labelled by it. */
  title: string;
  /** Heading level of the title, so the card nests under its host's headings. */
  headingLevel?: 2 | 3 | 4 | 5 | 6;
  /** Optional `id` of the list item, for a host that links to the choice. */
  id?: string;
  /** Id for the title, so a host can point `aria-describedby` at it. */
  titleId: string;
  /** This is the choice currently in use. */
  connected?: boolean;
  /** Shown but cannot be chosen here. The reason belongs in `description`. */
  unavailable?: boolean;
  /** Take the whole row of the grid. */
  wide?: boolean;
  /** Leading mark (a product icon). Decorative. */
  mark?: Snippet;
  /** Short facts under the name. */
  description?: Snippet;
  /** The one or two controls for this choice. */
  actions?: Snippet;
  /** Detail shown in place once the choice is opened. */
  panel?: Snippet;
}

const {
  title,
  headingLevel = 3,
  id,
  titleId,
  connected = false,
  unavailable = false,
  wide = false,
  mark,
  description,
  actions,
  panel,
}: Props = $props();
const { t } = useI18n();
</script>

<li {id} class="smrt-connect-ai__choice" class:smrt-connect-ai__choice-wide={wide} class:smrt-connect-ai__choice-connected={connected} class:smrt-connect-ai__choice-unavailable={unavailable}>
  <Card padding="sm" role="group" aria-labelledby={titleId} aria-disabled={unavailable ? 'true' : undefined} data-connected={connected ? 'true' : undefined}>
    <div class="smrt-connect-ai__face">
      {#if mark}<span class="smrt-connect-ai__mark" aria-hidden="true">{@render mark()}</span>{/if}
      <div class="smrt-connect-ai__facts">
        <div class="smrt-connect-ai__heading">
          <svelte:element this={`h${headingLevel}`} id={titleId} class="smrt-connect-ai__choice-title">{title}</svelte:element>
          {#if connected}
            <Badge variant="success" size="sm"><span aria-hidden="true">✓</span>&nbsp;{t(M['ui.connect_ai.simple_connected'])}</Badge>
          {:else if unavailable}
            <Badge variant="neutral" size="sm">{t(M['ui.connect_ai.managed_badge_unavailable'])}</Badge>
          {/if}
        </div>
        {@render description?.()}
      </div>
      <div class="smrt-connect-ai__aside">
        {@render actions?.()}
      </div>
    </div>
    {#if panel}<div class="smrt-connect-ai__detail">{@render panel()}</div>{/if}
  </Card>
</li>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .smrt-connect-ai__choice { list-style: none; min-inline-size: 0; }
  .smrt-connect-ai__choice-wide { grid-column: 1 / -1; }
  .smrt-connect-ai__choice > :global([data-smrt-component='Card']) { block-size: 100%; box-sizing: border-box; }
  .smrt-connect-ai__face {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--smrt-spacing-2) var(--smrt-spacing-3);
  }
  .smrt-connect-ai__mark { display: inline-flex; flex: none; }
  .smrt-connect-ai__facts {
    display: grid;
    gap: var(--smrt-spacing-1);
    flex: 1 1 12rem;
    min-inline-size: 0;
  }
  .smrt-connect-ai__facts :global(p),
  .smrt-connect-ai__choice-title { margin: 0; }
  /* The status badge sits by the name, never between the text and the button. */
  .smrt-connect-ai__heading {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--smrt-spacing-1) var(--smrt-spacing-2);
  }
  .smrt-connect-ai__aside {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: var(--smrt-spacing-2);
    margin-inline-start: auto;
  }
  .smrt-connect-ai__detail {
    display: grid;
    gap: var(--smrt-spacing-3);
    margin-block-start: var(--smrt-spacing-3);
    padding-block-start: var(--smrt-spacing-3);
  }
  .smrt-connect-ai__choice-unavailable :global(button[aria-disabled='true']) {
    cursor: not-allowed;
  }
}

@layer smrt.theme {
  .smrt-connect-ai__detail {
    border-block-start: var(--smrt-hairline);
  }
  .smrt-connect-ai__choice-title {
    font-size: var(--smrt-typography-body-large-size, 1rem);
    font-weight: var(--smrt-typography-weight-semibold, 600);
  }
  .smrt-connect-ai__facts :global(p) {
    color: var(--smrt-color-on-surface-variant);
    font-size: var(--smrt-typography-body-small-size, 0.875rem);
  }
  /* Selected: a stronger edge in the theme's own primary, plus the Connected badge (never colour alone). */
  .smrt-connect-ai__choice-connected > :global([data-smrt-component='Card']) {
    --smrt-card-border: thin solid var(--smrt-color-primary);
  }
  /* A control that cannot act here reads as disabled but stays focusable and described. */
  .smrt-connect-ai__choice-unavailable :global(button[aria-disabled='true']) {
    opacity: 0.55;
  }
  /* Not choosable here: a dashed edge and muted text, still fully readable. */
  .smrt-connect-ai__choice-unavailable > :global([data-smrt-component='Card']) {
    --smrt-card-border: thin dashed var(--smrt-color-outline-variant);
  }
}
</style>
