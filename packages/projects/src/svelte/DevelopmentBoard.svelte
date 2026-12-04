<script lang="ts">
import {
  Board,
  type BoardCard,
  type BoardColumn,
} from '@happyvertical/smrt-svelte/board';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import type { DevelopmentRequestView } from './delivery-types.js';
import { fieldEnumLabel } from './field-labels.js';
import { M } from './i18n.js';

interface DevelopmentBoardCard extends BoardCard {
  request: DevelopmentRequestView;
  columnId: string;
}

export interface Props {
  /** Development requests to display as board cards. */
  requests?: DevelopmentRequestView[];
  /** Column identifiers corresponding to request statuses. */
  columns?: string[];
  /** Invoked when the user selects a request card. */
  onselect?: (request: DevelopmentRequestView) => void;
}

let {
  requests = [],
  columns = ['submitted', 'triaged', 'planned', 'in_progress', 'completed'],
  onselect,
}: Props = $props();
const i18n = useI18n();
const { t } = i18n;
const boardColumns = $derived<BoardColumn[]>(
  columns.map((column) => ({
    id: column.toLowerCase(),
    label: fieldEnumLabel(t, 'requestStatus', column, true),
  })),
);
const cards = $derived<DevelopmentBoardCard[]>(
  requests.map((request) => ({
    id: request.id,
    request,
    columnId: (request.deliveryStatus || request.status).toLowerCase(),
  })),
);
const cardLabel = (card: DevelopmentBoardCard) =>
  card.request.title ?? card.request.description;
</script>

{#if requests.length === 0}
  <section
    class="smrt-development-board__root"
    aria-label={t(M['projects.development_board.aria'])} data-smrt-component="DevelopmentBoard"
  >
    <p>{t(M['projects.development_board.empty'])}</p>
  </section>
{:else}
  <Board
    columns={boardColumns}
    {cards}
    label={t(M['projects.development_board.aria'])}
    getCardColumnId={(card) => card.columnId}
    setCardColumnId={(card, columnId) => ({ ...card, columnId })}
    getCardLabel={cardLabel}
    onselect={(card) => onselect?.(card.request)}
  >
    {#snippet card({ card })}
      <strong>{card.request.title ?? card.request.description}</strong>
      <small>
        {fieldEnumLabel(t, 'requestType', card.request.type, true)}
        {card.request.requesterLabel
          ? ` · ${card.request.requesterLabel}`
          : ''}
      </small>
    {/snippet}
  </Board>
{/if}

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-development-board__root {
    margin: 0;
    padding: var(--smrt-spacing-5) var(--smrt-spacing-1);
  }
}

@layer smrt.theme {
  .smrt-development-board__root {
    color: var(--smrt-color-on-surface-variant);
  }
  small {
    color: var(--smrt-color-on-surface-variant);
  }
}

</style>
