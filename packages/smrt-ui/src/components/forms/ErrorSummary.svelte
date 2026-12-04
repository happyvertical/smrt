<script lang="ts">
import '../../i18n/strings.foundation.js';
import { useI18n } from '../../i18n/use-i18n.js';

const { t } = useI18n();

import { focusControl } from './control-dom.js';
import type { FormError } from './types.js';
export interface Props {
  /** Array of form validation errors to display. */
  errors: FormError[];
  /** Heading text displayed above the error list. */
  title?: string;
  /** Callback when an error is selected or clicked. */
  onselect?: (controlId: string) => void;
  /** CSS class to apply to the error summary. */
  class?: string;
}
let {
  errors,
  title: providedTitle,
  onselect,
  class: className = '',
}: Props = $props();

const title = $derived(providedTitle ?? t('ui.error_summary.title'));

const instanceId = $props.id();
const titleId = `error-summary-${instanceId}`;
function select(error: FormError) {
  const target = document.querySelector<HTMLElement>(
    `[data-smrt-control="${CSS.escape(error.controlId)}"]`,
  );
  target?.scrollIntoView({ block: 'center' });
  if (target) focusControl(target);
  onselect?.(error.controlId);
}
</script>
{#if errors.length > 0}<section class="smrt-error-summary__root {className}" role="alert" aria-labelledby={titleId} data-smrt-component="ErrorSummary"><h2 id={titleId}>{title}</h2><ul>{#each errors as error}<li><button type="button" onclick={() => select(error)}>{error.label ? `${error.label}: ` : ''}{error.message}</button></li>{/each}</ul></section>{/if}
<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-error-summary__root {
    padding: var(--smrt-spacing-4);
  }
  h2 {
    margin: 0 0 var(--smrt-spacing-2);
  }
  ul {
    margin: 0;
    padding-inline-start: var(--smrt-spacing-5);
  }
  button {
    padding: 0;
    cursor: pointer;
  }
}

@layer smrt.theme {
  .smrt-error-summary__root {
    border-inline-start: 4px solid var(--smrt-color-error);
    border-radius: var(--smrt-radius-small);
    background: var(--smrt-color-error-container);
    color: var(--smrt-color-on-error-container);
  }
  h2 {
    font: var(--smrt-typography-title-small-font);
  }
  button {
    border: 0;
    background: transparent;
    color: inherit;
    text-decoration: underline;
  }
}

</style>
