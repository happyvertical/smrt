<script lang="ts">
/**
 * PackageImport - fill what the app's packages keep (products, stock counts,
 * whatever they offer) from a workbook. The assistant proposes how to read
 * it, the person reviews what will be saved, and Save writes all of it or
 * none. The workbook and its mapping stay in this page until Save: nothing
 * is kept on the server in between.
 */
import { useI18n as useShellI18n } from '@happyvertical/smrt-ui/i18n';
import { M as ShellM } from '../../i18n/messages.js';
import {
  endTableAbove,
  leaveRowOut,
  type PackageImportRefusal,
  type PackageImportReview,
  type PackageMapping,
} from '../ui/package-import.ts';

const { onsaved }: { onsaved?: () => void } = $props();
const shellI18n = useShellI18n();
const shellT = shellI18n.t;
const number = $derived(new Intl.NumberFormat(shellI18n.locale));
const titleId = $props.id();

let file = $state<File>();
let note = $state('');
let mapping = $state<PackageMapping>();
let review = $state<PackageImportReview>();
let refusal = $state<PackageImportRefusal>();
let error = $state('');
let busy = $state<'proposing' | 'checking' | 'saving'>();
let saved = $state(false);

const reasons: Record<string, keyof typeof ShellM> = {
  repeated_headings: 'app_shell.package_import.reason_repeated_headings',
  total: 'app_shell.package_import.reason_total',
  note: 'app_shell.package_import.reason_note',
  named: 'app_shell.package_import.reason_named',
  other_table: 'app_shell.package_import.reason_other_table',
  after_last_row: 'app_shell.package_import.reason_after_last_row',
};
// Of two rows that disagree, the last is always the refused table's own.
const refusedRow = $derived(
  refusal?.code === 'rows' ? refusal.rows?.at(-1) : undefined,
);
const canEnd = $derived(
  mapping && refusedRow !== undefined
    ? endTableAbove(mapping, refusal?.table, refusedRow)
    : undefined,
);
const canLeave = $derived(
  mapping && refusedRow !== undefined
    ? leaveRowOut(mapping, refusal?.table, refusedRow)
    : undefined,
);

async function send(
  step: 'propose' | 'review' | 'apply',
  fields: Record<string, string>,
): Promise<{ ok: boolean; body: Record<string, unknown> }> {
  const form = new FormData();
  form.set('workbook', file as File);
  for (const [name, value] of Object.entries(fields)) form.set(name, value);
  const response = await fetch(`/api/shell/import/packages/${step}`, {
    method: 'POST',
    body: form,
  });
  const body = await response.json().catch(() => ({}));
  return { ok: response.ok, body };
}

/** Run one step; a refusal the server names is shown, anything else is a failure. */
async function run(what: NonNullable<typeof busy>, work: () => Promise<void>) {
  if (busy || !file) return;
  busy = what;
  error = '';
  try {
    await work();
  } catch {
    error = shellT(ShellM['app_shell.package_import.failed']);
  } finally {
    busy = undefined;
  }
}

function refused(body: Record<string, unknown>) {
  review = undefined;
  if (typeof body.code === 'string' && typeof body.error === 'string')
    refusal = body as unknown as PackageImportRefusal;
  else
    error =
      typeof body.error === 'string'
        ? body.error
        : shellT(ShellM['app_shell.package_import.failed']);
}

const propose = () =>
  run('proposing', async () => {
    mapping = review = refusal = undefined;
    saved = false;
    const { ok, body } = await send('propose', note.trim() ? { note } : {});
    if (!ok) return refused(body);
    mapping = body.mapping as PackageMapping;
    if (body.refusal) refusal = body.refusal as PackageImportRefusal;
    else review = body.review as PackageImportReview;
  });

const check = (next: PackageMapping) =>
  run('checking', async () => {
    const { ok, body } = await send('review', {
      mapping: JSON.stringify(next),
    });
    mapping = next;
    if (!ok) return refused(body);
    refusal = undefined;
    review = body as unknown as PackageImportReview;
  });

const save = () =>
  run('saving', async () => {
    if (!mapping || !review) return;
    const { ok, body } = await send('apply', {
      mapping: JSON.stringify(mapping),
      reviewed: review.fingerprint,
    });
    if (!ok) return refused(body);
    saved = true;
    review = mapping = undefined;
    onsaved?.();
  });

function choose(next: File | undefined) {
  file = next;
  mapping = review = refusal = undefined;
  error = '';
  saved = false;
}
</script>

<section class="smrt-app-shell__card" data-smrt-component="AppShellPackageImport" data-smrt-part="panel" aria-labelledby="{titleId}-title">
  <h2 id="{titleId}-title">{shellT(ShellM['app_shell.package_import.title'])}</h2>
  <p>{shellT(ShellM['app_shell.package_import.intro'])}</p>
  {#if error}<p class="smrt-app-shell__alert smrt-app-shell__alert-warn" role="alert">{error}</p>{/if}
  {#if saved}<p role="status">{shellT(ShellM['app_shell.package_import.saved'])}</p>{/if}
  {#if !review && !refusal}
    <label>{shellT(ShellM['app_shell.package_import.choose'])}
      <input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" disabled={!!busy} onchange={(event) => choose(event.currentTarget.files?.[0])} />
    </label>
    <label for="{titleId}-note">{shellT(ShellM['app_shell.package_import.note_label'])}</label>
    <textarea id="{titleId}-note" bind:value={note} maxlength="500" rows="2" disabled={!!busy}></textarea>
    <button type="button" class="smrt-app-shell__btn smrt-app-shell__btn-primary" disabled={!file || !!busy} onclick={propose}>{shellT(ShellM['app_shell.package_import.suggest'])}</button>
  {/if}
  {#if busy === 'proposing'}<p role="status">{shellT(ShellM['app_shell.package_import.working'])}</p>{/if}
  {#if busy === 'checking'}<p role="status">{shellT(ShellM['app_shell.package_import.checking'])}</p>{/if}
  {#if refusal}
    <p class="smrt-app-shell__alert smrt-app-shell__alert-warn" role="alert" data-smrt-part="status">{refusal.error}</p>
    <div class="smrt-app-shell__actions">
      {#if canEnd}<button type="button" class="smrt-app-shell__btn" disabled={!!busy} onclick={() => check(canEnd)}>{shellT(ShellM['app_shell.package_import.end_above'], { row: number.format(refusedRow ?? 0) })}</button>{/if}
      {#if canLeave}<button type="button" class="smrt-app-shell__btn" disabled={!!busy} onclick={() => check(canLeave)}>{shellT(ShellM['app_shell.package_import.leave_out'], { row: number.format(refusedRow ?? 0) })}</button>{/if}
      <button type="button" class="smrt-app-shell__btn" disabled={!!busy} onclick={() => choose(undefined)}>{shellT(ShellM['app_shell.package_import.start_again'])}</button>
    </div>
  {/if}
  {#if review}
    <h3>{shellT(ShellM['app_shell.package_import.review_title'])}</h3>
    {#each review.tables as table (table.key)}
      <div data-smrt-part="item">
        <p>{shellT(ShellM['app_shell.package_import.table'], { sheet: table.sheet, rows: number.format(table.rows), row: number.format(table.headerRow) })}
          {#if table.total}{shellT(ShellM['app_shell.package_import.total'], { heading: table.total.heading, sum: number.format(table.total.sum) })}{/if}</p>
        <ul>
          {#each table.steps as step (step.key)}
            <li>{shellT(ShellM[step.skipped ? 'app_shell.package_import.step_skipped' : 'app_shell.package_import.step'], { description: step.description, runs: number.format(step.runs), skipped: number.format(step.skipped) })}</li>
          {/each}
          {#each table.leftOut as rows (rows.from)}
            <li>{shellT(ShellM[rows.from === rows.to ? 'app_shell.package_import.left_out_one' : 'app_shell.package_import.left_out_range'], { from: number.format(rows.from), to: number.format(rows.to), reason: reasons[rows.reason] ? shellT(ShellM[reasons[rows.reason]]) : rows.reason })}</li>
          {/each}
        </ul>
      </div>
    {/each}
    <p data-smrt-part="description"><strong>{shellT(ShellM['app_shell.package_import.no_undo'])}</strong></p>
    {#if review.repeat === 'same_person'}<p data-smrt-part="description">{shellT(ShellM['app_shell.package_import.repeat_same_person'])}</p>{/if}
    <div class="smrt-app-shell__actions">
      <button type="button" class="smrt-app-shell__btn smrt-app-shell__btn-primary" disabled={!!busy} onclick={save}>{shellT(ShellM[busy === 'saving' ? 'app_shell.package_import.saving' : 'app_shell.package_import.apply'])}</button>
      <button type="button" class="smrt-app-shell__btn" disabled={!!busy} onclick={() => choose(undefined)}>{shellT(ShellM['app_shell.package_import.start_again'])}</button>
    </div>
  {/if}
</section>
