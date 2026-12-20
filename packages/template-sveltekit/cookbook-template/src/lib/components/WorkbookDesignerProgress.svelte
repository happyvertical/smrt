<script module lang="ts">
export type DesignerStage = 'reading' | 'designing' | 'binding' | 'checking' | 'loading' | 'proving';
</script>

<script lang="ts">
import { Stepper } from '@happyvertical/smrt-ui';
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
const steps = $derived(stages.map(id => ({
  id,
  label: t(M[`cookbook.designer.${id}`]),
  detail: details[id],
  failed: failed && stage === id,
  progress: busy && !failed && !complete && stage === id ? null : undefined,
})));
</script>

<section class="designer-progress" aria-labelledby={titleId} data-smrt-component="WorkbookDesignerProgress" data-state={complete ? 'ready' : failed ? 'failed' : busy ? 'running' : 'waiting'}>
  <div class="designer-status" role="status">
    <h2 id={titleId}>{t(M[complete ? 'cookbook.designer.complete' : failed ? 'cookbook.designer.failed' : 'cookbook.designer.progress_title'])}</h2>
    {#if filename}<p>{filename}</p>{/if}
  </div>
  <div class="designer-bar" role="progressbar" aria-label={t(M['cookbook.designer.progress_title'])} aria-valuemin="0" aria-valuemax="100" aria-valuenow={percent}>
    <span style:inline-size="{percent}%"></span>
  </div>
  <Stepper orientation="vertical" label={t(M['cookbook.designer.progress_title'])} current={complete ? '' : stage} completed={complete ? stages : stages.slice(0, stageIndex)} {steps} />
  {#if children}<div class="designer-actions">{@render children()}</div>{/if}
</section>

<style>
  @layer smrt.structure {
    .designer-progress { display: flex; flex-direction: column; gap: var(--smrt-spacing-4); max-inline-size: 36rem; }
    .designer-status { display: grid; gap: var(--smrt-spacing-2); }
    h2, p { margin: 0; overflow-wrap: anywhere; }
    .designer-bar { block-size: 0.5rem; overflow: hidden; }
    .designer-bar span { display: block; block-size: 100%; }
    .designer-actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--smrt-spacing-2); }
  }
  @layer smrt.theme {
    h2 { font: var(--smrt-typography-title-large-font); }
    .designer-bar { border-radius: var(--smrt-radius-full); background: var(--smrt-color-surface-container-highest); }
    .designer-bar span { border-radius: var(--smrt-radius-full); background: var(--smrt-color-primary); transition: inline-size 400ms ease; }
    [data-state='failed'] .designer-bar span { background: var(--smrt-color-error); }
    [data-state='ready'] h2 { color: var(--smrt-color-primary); }
  }
</style>
