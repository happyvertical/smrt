<script lang="ts">
/**
 * ImportProgress - where a workbook import is: one heading, its stages as
 * a vertical stepper, and a bar that fills as stages finish. Counts come from
 * the importer (sheets and rows read, tables planned, records loaded, tables
 * checked); a stage with nothing measurable shows an indeterminate bar.
 */
import { Stepper } from '@happyvertical/smrt-ui';
import { useI18n as useShellI18n } from '@happyvertical/smrt-ui/i18n';
import { onMount, type Snippet } from 'svelte';
import { M as ShellM } from '../../i18n/messages.js';
import {
  createLocalizedImport,
  type ImportCounts,
  type ImportState,
} from '../ui/import.js';

interface Props {
  current: ImportState;
  /** Overrides the uploaded name (the page knows the file it just chose). */
  fileName?: string;
  /** Localized explanation from the import status, when available. */
  failureDescription?: string;
  /** Buttons that belong to the state: pause/cancel, review/apply, retry. */
  actions?: Snippet;
}
const { current, fileName, failureDescription, actions }: Props = $props();
const titleId = $props.id();

const shellI18n = useShellI18n();
const shellT = shellI18n.t;
const { importStages } = $derived(
  createLocalizedImport(shellT, shellI18n.locale),
);
const number = $derived((value: number) =>
  new Intl.NumberFormat(shellI18n.locale).format(value),
);

const LEGACY_STAGES = ['reading', 'planning', 'checking', 'loading', 'proving'];
const DESIGN_STAGES = [
  'reading',
  'designing',
  'binding',
  'checking',
  'loading',
  'proving',
];
const MODEL_STAGES = ['planning', 'designing', 'binding'];
const stages = $derived(
  current.plannerVersion === 2 ? DESIGN_STAGES : LEGACY_STAGES,
);
const counts = $derived<ImportCounts>(current.counts ?? {});
const ready = $derived(
  current.status === 'review' || current.status === 'proven',
);
const failed = $derived(current.status === 'failed');
const paused = $derived(current.state === 'stopped');
// The stage the run is in, or the one a failure stopped at.
const stage = $derived.by(() => {
  if (ready) return '';
  if (stages.includes(current.step)) return current.step;
  if (failed)
    return (
      current.progress?.findLast((entry) => stages.includes(entry.stage))
        ?.stage ?? stages[1]
    );
  return stages[1];
});
const stageIndex = $derived(stages.indexOf(stage));

let now = $state(Date.now());
onMount(() => {
  const clock = setInterval(() => {
    now = Date.now();
  }, 1000);
  return () => clearInterval(clock);
});
const since = $derived(
  current.progress?.findLast((entry) => entry.stage === stage)?.at,
);
const elapsed = $derived(
  since ? Math.max(0, Math.floor((now - since) / 1000)) : 0,
);

const failureReason = $derived(
  current.reason === 'engine'
    ? shellT(ShellM['app_shell.import_progress.reason_engine'])
    : current.reason === 'plan'
      ? shellT(ShellM['app_shell.import_progress.reason_plan'])
      : current.reason === 'workbook'
        ? shellT(ShellM['app_shell.import_progress.reason_workbook'])
        : shellT(ShellM['app_shell.import_progress.reason_other']),
);

/** What each stage can say, from counts the importer actually measured. */
function line(id: string): string | undefined {
  if (id === 'reading' && counts.sheets !== undefined)
    return shellT(ShellM['app_shell.import_progress.sheets_rows'], {
      sheets: number(counts.sheets),
      rows: number(counts.rows ?? 0),
    });
  if (id === 'checking' && counts.tables !== undefined)
    return shellT(ShellM['app_shell.import_progress.plan_counts'], {
      tables: number(counts.tables),
      planned: number(counts.planned ?? 0),
    });
  if (id === 'loading' && counts.loaded !== undefined)
    return shellT(ShellM['app_shell.import_progress.loaded'], {
      loaded: number(counts.loaded),
      planned: number(counts.planned ?? counts.loaded),
    });
  if (id === 'proving' && counts.proved !== undefined)
    return shellT(ShellM['app_shell.import_progress.proved'], {
      proved: number(counts.proved),
      tables: number(counts.tables ?? counts.proved),
    });
  return undefined;
}
/** 0..1 where a count says so; null where nothing is measurable. */
function fraction(id: string): number | null {
  if (id === 'loading' && counts.loaded !== undefined && counts.planned)
    return Math.min(1, counts.loaded / counts.planned);
  if (id === 'proving' && counts.proved !== undefined && counts.tables)
    return Math.min(1, counts.proved / counts.tables);
  return null;
}

const steps = $derived(
  stages.map((id, index) => {
    const here = id === stage && !ready;
    const failedHere = here && failed;
    // Show elapsed time while the assistant works without a measurable count.
    const unmeasured = here && !failed && !paused && line(id) === undefined;
    const detail = failedHere
      ? undefined
      : (line(id) ??
        (unmeasured && MODEL_STAGES.includes(id) && elapsed > 0
          ? shellT(
              ShellM[
                elapsed === 1
                  ? 'app_shell.import.elapsed_one'
                  : 'app_shell.import.elapsed_other'
              ],
              { count: number(elapsed) },
            )
          : undefined));
    return {
      id,
      label:
        unmeasured && id === 'planning' && current.step === 'planning'
          ? shellT(ShellM['app_shell.import_progress.ai_planning'])
          : (importStages[id] ?? id),
      detail,
      failed: failedHere,
      progress:
        here && !failed && !paused && index === stageIndex
          ? fraction(id)
          : undefined,
    };
  }),
);

// The overall bar moves only on real signals: finished stages, plus the
// counted share of the stage in progress. It never creeps on a timer.
const overall = $derived.by(() => {
  if (ready) return 1;
  const share = failed || paused ? 0 : (fraction(stage) ?? 0);
  return Math.max(0, stageIndex + share) / stages.length;
});
const percent = $derived(Math.round(overall * 100));
const name = $derived(fileName ?? current.fileName);
const title = $derived(
  ready
    ? shellT(ShellM['app_shell.import_progress.ready'])
    : failed
      ? shellT(ShellM['app_shell.import_progress.failed'])
      : paused
        ? shellT(ShellM['app_shell.import_progress.paused'])
        : name
          ? shellT(ShellM['app_shell.import_progress.title_file'], { name })
          : shellT(ShellM['app_shell.import_progress.title']),
);
</script>
<section class="smrt-app-shell__import-progress" aria-labelledby={titleId} data-smrt-component="ImportProgress" data-state={ready ? 'ready' : failed ? 'failed' : paused ? 'paused' : 'running'}>
  <div class="smrt-app-shell__import-status" role="status">
    <h2 id={titleId} class="smrt-app-shell__import-title">{title}</h2>
    {#if failed}<p class="smrt-app-shell__import-description" data-smrt-part="description">{failureDescription ?? failureReason}</p>{/if}
  </div>
  <div class="smrt-app-shell__import-bar" role="progressbar" aria-label={shellT(ShellM['app_shell.page.import_progress'])} aria-valuemin="0" aria-valuemax="100" aria-valuenow={percent} data-failed={failed ? 'true' : undefined}>
    <span class="smrt-app-shell__import-fill" style:inline-size="{percent}%"></span>
  </div>
  <Stepper orientation="vertical" label={shellT(ShellM['app_shell.page.import_progress'])} current={ready ? '' : stage} completed={ready ? stages : stages.slice(0, stageIndex)} {steps} />
  {#if actions}<div class="smrt-app-shell__import-actions">{@render actions()}</div>{/if}
</section>
<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-app-shell__import-progress {
    display: flex;
    flex-direction: column;
    gap: var(--smrt-spacing-4, 1rem);
    max-inline-size: 36rem;
  }
  .smrt-app-shell__import-status {
    display: grid;
    gap: var(--smrt-spacing-2, 0.5rem);
  }
  .smrt-app-shell__import-title,
  .smrt-app-shell__import-description {
    margin: 0;
    overflow-wrap: anywhere;
  }
  .smrt-app-shell__import-bar {
    block-size: 0.5rem;
    overflow: hidden;
  }
  .smrt-app-shell__import-fill {
    display: block;
    block-size: 100%;
  }
  .smrt-app-shell__import-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--smrt-spacing-2);
  }
}

@layer smrt.theme {
  .smrt-app-shell__import-title {
    font: var(--smrt-typography-title-large-font);
  }
  .smrt-app-shell__import-bar {
    border-radius: var(--smrt-radius-full);
    background: var(--smrt-color-surface-container-highest);
  }
  .smrt-app-shell__import-fill {
    border-radius: var(--smrt-radius-full);
    background: var(--smrt-color-primary);
    transition: inline-size 400ms ease;
  }
  .smrt-app-shell__import-bar[data-failed='true'] .smrt-app-shell__import-fill {
    background: var(--smrt-color-error);
  }
  [data-state='ready'] .smrt-app-shell__import-title {
    color: var(--smrt-color-primary);
  }
}

</style>
