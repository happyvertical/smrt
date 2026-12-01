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
  scopeLabel,
  disabled = false,
  onPreview,
  onEnqueue,
  onProgress,
  onReview,
  labels = {},
}: Props = $props();
let eligible = $state<number | null>(null);
let busy = $state(false);
let error = $state('');
let jobs = $state<LanguageFillProgress[]>([]);
let enqueueErrors = $state<{ key: string; error: string }[]>([]);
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
// A changed selection invalidates confirmation; the server rechecks eligibility too.
$effect(() => {
  void locale;
  void keys;
  eligible = null;
});
const selection = () => ({ locale, ...(keys ? { keys } : {}) });
async function preview() {
  busy = true;
  error = '';
  try {
    eligible = (await onPreview(selection())).eligibleCount;
  } catch {
    error = text.failure;
  } finally {
    busy = false;
  }
}
async function enqueue() {
  busy = true;
  error = '';
  try {
    const result = await onEnqueue(selection());
    enqueueErrors = [
      ...result.errors.map((entry) => ({
        key: entry.key,
        error: text.failure,
      })),
      ...result.jobs
        .filter((job) => job.status === 'skipped')
        .map((job) => ({ key: job.key, error: text.skipped })),
    ];
    const ids = result.jobs
      .filter((job) => job.status !== 'skipped')
      .map((job) => job.id);
    jobs = await onProgress(ids);
    eligible = null;
  } catch {
    error = text.failure;
  } finally {
    busy = false;
  }
}
async function refresh() {
  busy = true;
  error = '';
  try {
    jobs = await onProgress(jobs.map((job) => job.id));
  } catch {
    error = text.failure;
  } finally {
    busy = false;
  }
}
</script>

<section aria-label={text.title} aria-busy={busy}>
  <h3>{text.title}</h3>
  <p>{t(M['languages.fill.scope'], { scope: scopeLabel, locale })}</p>
  {#if disabled}<p role="status">{text.disabled}</p>{/if}
  <button type="button" disabled={busy || disabled} onclick={preview}>{text.preview}</button>
  {#if eligible !== null}
    <p role="status">{text.eligible}</p>
    {#if eligible === 0}<p>{text.empty}</p>{/if}
    <button type="button" disabled={busy || disabled || eligible === 0} onclick={enqueue}>{text.enqueue}</button>
  {/if}
  {#if jobs.length || enqueueErrors.length}
    <button type="button" disabled={busy} onclick={refresh}>{text.refresh}</button>
    <button type="button" disabled={busy || disabled} onclick={preview}>{text.retry}</button>
    <button type="button" onclick={onReview}>{text.review}</button>
    <ul aria-live="polite">
      {#each jobs as job (job.id)}
        {@const status = job.status === 'running' ? text.running : job.status === 'completed' ? text.completed : job.status === 'failed' ? text.failed : job.status === 'cancelled' ? text.cancelled : text.pending}
        <li>{job.error ? t(M['languages.fill.entryError'], { key: job.key, status, error: text.failure }) : t(M['languages.fill.entry'], { key: job.key, status })}</li>
      {/each}
      {#each enqueueErrors as failure (failure.key)}<li>{t(M['languages.fill.enqueueError'], { key: failure.key, error: failure.error })}</li>{/each}
    </ul>
  {/if}
  {#if error}<p role="alert">{error}</p>{/if}
</section>
