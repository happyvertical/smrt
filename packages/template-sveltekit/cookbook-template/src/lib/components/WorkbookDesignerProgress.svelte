<script module lang="ts">
export type DesignerStage = 'reading' | 'designing' | 'binding' | 'checking' | 'loading' | 'proving';
</script>

<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import type { Snippet } from 'svelte';
import { M } from '../i18n/cookbook.js';

let { stage, complete = false, busy = false, failed = false, filename, details = {}, typed = false, children }: {
  stage: DesignerStage;
  complete?: boolean;
  busy?: boolean;
  failed?: boolean;
  filename?: string | null;
  typed?: boolean;
  details?: Partial<Record<DesignerStage, string>>;
  children?: Snippet;
} = $props();

const { t } = useI18n();
const titleId = $props.id();
const stages: DesignerStage[] = $derived(typed
  ? ['reading', 'binding', 'checking', 'loading', 'proving']
  : ['reading', 'designing', 'binding', 'checking', 'loading', 'proving']);
const stageIndex = $derived(stages.indexOf(stage));
const percent = $derived(complete ? 100 : Math.round(100 * stageIndex / stages.length));
</script>

<section class="designer-progress" aria-labelledby={titleId} data-smrt-component="WorkbookDesignerProgress" data-state={complete ? 'ready' : failed ? 'failed' : busy ? 'running' : 'waiting'}>
  <div class="designer-status" role="status">
    <h2 id={titleId}>{t(M[complete ? 'cookbook.designer.complete' : failed ? 'cookbook.designer.failed' : 'cookbook.designer.progress_title'])}</h2>
    {#if filename}<p>{filename}</p>{/if}
  </div>
  <div class="designer-bar" role="progressbar" aria-label={t(M['cookbook.designer.progress_title'])} aria-valuemin="0" aria-valuemax="100" aria-valuenow={percent}>
    <span style:inline-size="{percent}%"></span>
  </div>
  <!-- A status, not controls: the steps follow from what the page's own buttons do. -->
  <ol class="designer-steps">
    {#each stages as id, index (id)}
      {@const state = complete || index < stageIndex ? 'done' : index > stageIndex ? 'next' : failed ? 'failed' : 'current'}
      <li data-state={state} aria-current={state === 'current' || state === 'failed' ? 'step' : undefined}>
        <span>{t(M[`cookbook.designer.${id}`])}</span>
        {#if details[id]}<small>{details[id]}</small>{/if}
      </li>
    {/each}
  </ol>
  {#if children}<div class="designer-actions">{@render children()}</div>{/if}
</section>

<style>
  @layer smrt.structure {
    .designer-progress { display: grid; gap: var(--smrt-spacing-2); min-inline-size: 0; }
    .designer-status { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--smrt-spacing-1) var(--smrt-spacing-3); }
    h2, p { margin: 0; overflow-wrap: anywhere; }
    .designer-bar { block-size: 0.375rem; overflow: hidden; }
    .designer-bar span { display: block; block-size: 100%; }
    .designer-steps { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); gap: var(--smrt-spacing-3); margin: 0; padding: 0; list-style: none; }
    .designer-steps li { display: grid; align-content: start; min-inline-size: 0; }
    .designer-actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--smrt-spacing-2); }
    @media (max-width: 40rem) {
      /* One line on a phone: where the import is now. */
      .designer-steps { grid-auto-flow: row; }
      .designer-steps li:not([aria-current]) { display: none; }
    }
  }
  @layer smrt.theme {
    h2 { font: var(--smrt-typography-title-medium-font); }
    .designer-status p, .designer-steps { color: var(--smrt-color-on-surface-variant); font-size: var(--smrt-typography-body-small-size); }
    .designer-bar { border-radius: var(--smrt-radius-full); background: var(--smrt-color-surface-container-highest); }
    .designer-bar span { border-radius: var(--smrt-radius-full); background: var(--smrt-color-primary); transition: inline-size 400ms ease; }
    .designer-steps [aria-current] { color: var(--smrt-color-on-surface); font-weight: 600; }
    .designer-steps small { font-weight: 400; }
    [data-state='failed'] .designer-bar span { background: var(--smrt-color-error); }
    [data-state='failed'] > h2, li[data-state='failed'] { color: var(--smrt-color-error); }
    @media (prefers-reduced-motion: reduce) { .designer-bar span { transition: none; } }
  }
</style>
