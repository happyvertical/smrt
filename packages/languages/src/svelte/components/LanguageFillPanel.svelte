<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import type {
  LanguageFillProgress,
  LanguageFillSelection,
} from '../../language-fill.js';
import { fillMessages as M } from './fill-messages.js';

interface Props {
  locale: string;
  keys?: string[];
  search?: string;
  packageName?: string;
  scopeLabel: string;
  disabled?: boolean;
  onPreview: (
    selection: LanguageFillSelection,
  ) => Promise<{ eligibleCount: number }>;
  onEnqueue: (selection: LanguageFillSelection) => Promise<{
    jobs: { id: string; key: string; status: string }[];
    errors: { key: string; error: string }[];
  }>;
  onProgress: (ids: string[]) => Promise<LanguageFillProgress[]>;
  onReview: () => void;
  labels?: Partial<typeof defaults>;
}
const i18n = useI18n();
const { t } = i18n;
let {
  locale,
  keys,
  search,
  packageName,
  scopeLabel,
  disabled = false,
  onPreview,
  onEnqueue,
  onProgress,
  onReview,
  labels = {},
}: Props = $props();
interface ContextSnapshot {
  selection: LanguageFillSelection;
  scopeLabel: string;
  identity: string;
  preview: Props['onPreview'];
  enqueue: Props['onEnqueue'];
  progress: Props['onProgress'];
}
interface PreviewSnapshot {
  context: ContextSnapshot;
  eligibleCount: number;
}
let confirmedPreview = $state.raw<PreviewSnapshot | null>(null);
let activeContext: ContextSnapshot | null = null;
let requestGeneration = 0;
let acceptedIds = $state<string[]>([]);
const visiblePreview = $derived(
  confirmedPreview && sameContext(confirmedPreview.context, captureContext())
    ? confirmedPreview
    : null,
);
const eligible = $derived(visiblePreview?.eligibleCount ?? null);
let busy = $state(false);
let error = $state(false);
let jobs = $state<LanguageFillProgress[]>([]);
let enqueueErrors = $state<{ key: string; kind: 'failure' | 'skipped' }[]>([]);
const defaults = $derived({
  title: t(M['languages.fill.title']),
  preview: t(M['languages.fill.preview']),
  enqueue: t(M['languages.fill.enqueue']),
  refresh: t(M['languages.fill.refresh']),
  retry: t(M['languages.fill.retry']),
  review: t(M['languages.fill.review']),
  eligible: t(M['languages.fill.eligible'], {
    count: new Intl.NumberFormat(i18n.locale).format(eligible ?? 0),
  }),
  failure: t(M['languages.fill.failure']),
  empty: t(M['languages.fill.empty']),
  disabled: t(M['languages.fill.disabled']),
  skipped: t(M['languages.fill.skipped']),
  pending: t(M['languages.fill.pending']),
  running: t(M['languages.fill.running']),
  completed: t(M['languages.fill.completed']),
  failed: t(M['languages.fill.failed']),
  cancelled: t(M['languages.fill.cancelled']),
});
const text = $derived({ ...defaults, ...labels });
// Every async result belongs to the exact selection, scope and callbacks it began with.
function captureContext(): ContextSnapshot {
  const selectedKeys = keys ? [...keys] : undefined;
  if (selectedKeys) Object.freeze(selectedKeys);
  const selection = Object.freeze({
    locale,
    ...(selectedKeys ? { keys: selectedKeys } : {}),
    ...(search ? { search } : {}),
    ...(packageName ? { packageName } : {}),
  });
  return Object.freeze({
    selection,
    scopeLabel,
    identity: JSON.stringify({ ...selection, scopeLabel }),
    preview: onPreview,
    enqueue: onEnqueue,
    progress: onProgress,
  });
}
function sameContext(a: ContextSnapshot, b: ContextSnapshot) {
  return (
    a.identity === b.identity &&
    a.preview === b.preview &&
    a.enqueue === b.enqueue &&
    a.progress === b.progress
  );
}
function synchronizeContext() {
  const context = captureContext();
  if (!activeContext || !sameContext(activeContext, context)) {
    activeContext = context;
    requestGeneration += 1;
    confirmedPreview = null;
    acceptedIds = [];
    jobs = [];
    enqueueErrors = [];
    error = false;
    busy = false;
  }
  return context;
}
$effect(() => {
  synchronizeContext();
});
function beginRequest(context: ContextSnapshot) {
  synchronizeContext();
  const generation = ++requestGeneration;
  busy = true;
  error = false;
  return { context, generation };
}
function isCurrent(request: { context: ContextSnapshot; generation: number }) {
  return (
    request.generation === requestGeneration &&
    sameContext(request.context, captureContext())
  );
}
async function preview() {
  const context = synchronizeContext();
  const request = beginRequest(context);
  confirmedPreview = null;
  try {
    const result = await context.preview(context.selection);
    if (isCurrent(request))
      confirmedPreview = Object.freeze({
        context,
        eligibleCount: result.eligibleCount,
      });
  } catch {
    if (isCurrent(request)) error = true;
  } finally {
    if (isCurrent(request)) busy = false;
  }
}
// The operation contract bounds each progress request, not the selected catalog.
async function readProgress(context: ContextSnapshot, ids: string[]) {
  const rows: LanguageFillProgress[] = [];
  for (let start = 0; start < ids.length; start += 1000) {
    rows.push(...(await context.progress(ids.slice(start, start + 1000))));
  }
  return rows;
}
async function enqueue() {
  const approved = visiblePreview;
  if (!approved || approved.eligibleCount <= 0 || disabled) return;
  const request = beginRequest(approved.context);
  confirmedPreview = null;
  try {
    const result = await approved.context.enqueue(approved.context.selection);
    if (!isCurrent(request)) return;
    enqueueErrors = [
      ...result.errors.map((entry) => ({
        key: entry.key,
        kind: 'failure' as const,
      })),
      ...result.jobs
        .filter((job) => job.status === 'skipped')
        .map((job) => ({ key: job.key, kind: 'skipped' as const })),
    ];
    // Keep accepted identities before the first fallible progress request.
    acceptedIds = [
      ...new Set(
        result.jobs
          .filter((job) => job.status !== 'skipped')
          .map((job) => job.id),
      ),
    ];
    jobs = [];
    if (acceptedIds.length) {
      const rows = await readProgress(approved.context, [...acceptedIds]);
      if (isCurrent(request)) jobs = rows;
    }
  } catch {
    if (isCurrent(request)) error = true;
  } finally {
    if (isCurrent(request)) busy = false;
  }
}
async function refresh() {
  const context = synchronizeContext();
  const ids = [...acceptedIds];
  if (!ids.length) return;
  const request = beginRequest(context);
  try {
    const rows = await readProgress(context, ids);
    if (isCurrent(request)) jobs = rows;
  } catch {
    if (isCurrent(request)) error = true;
  } finally {
    if (isCurrent(request)) busy = false;
  }
}
</script>

<section aria-label={text.title} aria-busy={busy} data-smrt-component="LanguageFillPanel">
  <h3>{text.title}</h3>
  <p>{t(M['languages.fill.scope'], { scope: visiblePreview?.context.scopeLabel ?? scopeLabel, locale: visiblePreview?.context.selection.locale ?? locale })}</p>
  {#if disabled}<p role="status">{text.disabled}</p>{/if}
  <button type="button" disabled={busy || disabled} onclick={preview}>{text.preview}</button>
  {#if eligible !== null}
    <p role="status">{text.eligible}</p>
    {#if eligible === 0}<p>{text.empty}</p>{/if}
    <button type="button" disabled={busy || disabled || eligible === 0} onclick={enqueue}>{text.enqueue}</button>
  {/if}
  {#if acceptedIds.length || enqueueErrors.length}
    <button type="button" disabled={busy} onclick={refresh}>{text.refresh}</button>
    <button type="button" disabled={busy || disabled} onclick={preview}>{text.retry}</button>
    <button type="button" onclick={onReview}>{text.review}</button>
    <ul aria-live="polite">
      {#each jobs as job (job.id)}
        {@const status = job.status === 'running' ? text.running : job.status === 'completed' ? text.completed : job.status === 'failed' ? text.failed : job.status === 'cancelled' ? text.cancelled : text.pending}
        <li>{job.error ? t(M['languages.fill.entryError'], { key: job.key, status, error: text.failure }) : t(M['languages.fill.entry'], { key: job.key, status })}</li>
      {/each}
      {#each enqueueErrors as failure (failure.key)}<li>{t(M['languages.fill.enqueueError'], { key: failure.key, error: text[failure.kind] })}</li>{/each}
    </ul>
  {/if}
  {#if error}<p role="alert">{text.failure}</p>{/if}
</section>
