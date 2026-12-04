<script lang="ts">
import {
  Combobox,
  FilePicker,
  Input,
  Select,
} from '@happyvertical/smrt-ui/forms';
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { Button } from '@happyvertical/smrt-ui/ui';
import { onDestroy, onMount, type Snippet } from 'svelte';
import type {
  InboxEntry,
  InboxState,
  IntakeReviewHost,
} from '../../review-dto.js';
import { M } from '../i18n.js';
import { uploadRefusalMessage } from '../upload-refusal.js';
import { entryStatus, evidenceUrl, intakeLabel } from '../view-utils.js';
export interface Props {
  host: IntakeReviewHost;
  onselect?: (itemId: string) => void;
  /**
   * Optional per-row aside; without it a row shows the host's original
   * link/preview. Rendered in a plain `div`, not an `aside` landmark, so a
   * page of rows does not add one complementary landmark per row.
   */
  rowAside?: Snippet<[InboxEntry]>;
  /** The row a workspace has open; marked `aria-current`. */
  selectedId?: string;
  /**
   * The displayed rows after every settled load or page append (not after
   * `patch`, which returns them), whether more pages exist, and the entries
   * exactly as the page read returned them (`appended` for Load more), absent
   * when the read failed.
   */
  onitems?: (
    items: InboxEntry[],
    more: boolean,
    page?: { entries: InboxEntry[]; appended: boolean; issued?: number },
  ) => void;
  /** Called before a page request so a workspace can order concurrent follow reads. */
  onreadstart?: () => void;
  /** A row's status text; the listed inbox state is shown when omitted or undefined. */
  status?: (entry: InboxEntry) => string | undefined;
  /** Show the per-row "Handled, no action" control (a workspace resolves in its item pane). */
  resolveInRow?: boolean;
  /** Numbers each page read when its request starts (`issued` on the page). */
  stamp?: () => number;
  /**
   * File types the picker offers (the input's `accept`, e.g.
   * `application/pdf,image/*`); defaults to the host's `uploadAccept`. A hint
   * only: the host's upload still enforces its own allowlist.
   */
  accept?: string;
  /**
   * Show the upload as a drop zone (the picker's dashed, full-width
   * presentation; it accepts dropped files either way) at the top of the
   * inbox, before the filter and the rows and whether or not the inbox is
   * empty (#4587). Files dropped on it are selected exactly as picked ones, and the description
   * leads with `ingestion.filesDrop` before the (host-overridable)
   * `ingestion.filesHelp`. `false` keeps the plain picker. Click-to-pick
   * works either way.
   */
  dropzone?: boolean;
  /**
   * Re-read the listed page on this interval (ms) while any displayed row is
   * still processing, under the filter it was listed with. Off when absent
   * (as before). Skipped while a read or operation is pending and while Load
   * more has appended pages, which a re-read would drop.
   */
  listPollMs?: number;
}
let {
  host,
  onselect,
  rowAside,
  selectedId,
  onitems,
  onreadstart,
  status,
  resolveInRow = true,
  stamp,
  accept,
  dropzone = true,
  listPollMs,
}: Props = $props();
const { t } = useI18n();
const states: InboxState[] = [
  'processing',
  'unresolved',
  'waiting',
  'failed',
  'deferred',
  'partially_completed',
  'completed',
  'resolved',
];
let items = $state<InboxEntry[]>([]),
  selectedState = $state(''),
  assignee = $state(''),
  assignments = $state<Record<string, string>>({}),
  reasons = $state<Record<string, string>>({}),
  files = $state<File[]>([]),
  cursor = $state<string>(),
  pending = $state(false),
  error = $state(false),
  // The host's reviewer-facing reason for refusing the last upload, if any.
  refusal = $state<string>();
let alive = true,
  epoch = 0,
  // Load more appended a page to the displayed rows.
  appended = false;
let uploadRequestId: string | undefined;
// The filter the displayed rows were listed under (the inputs may have been
// edited since); `patch` keeps a row only while it still matches it.
let listed: { state?: InboxState; assigneeId?: string } = {};
function publish(page?: {
  entries: InboxEntry[];
  appended: boolean;
  issued?: number;
}) {
  onitems?.($state.snapshot(items) as InboxEntry[], !!cursor, page);
}
/**
 * Replace one displayed row with a fresher entry for the same item (item and
 * state; the assignment only when its version is newer), keeping its listed
 * label and preview: `load` entries
 * carry no preview and a host may label them differently. Unless `keep` is
 * set, a row that no longer matches the listed filter leaves the list. Rows
 * that are not displayed are never added. Returns the displayed rows.
 */
export function patch(entry: InboxEntry, keep = false): InboxEntry[] {
  const index = items.findIndex((row) => row.item.id === entry.item.id);
  if (index < 0) return $state.snapshot(items) as InboxEntry[];
  const previous = items[index];
  // Assignment is versioned (the host's compare-and-set): an entry carrying
  // an older or equal version never replaces the row's, so a view loaded
  // before an assignment cannot roll the row (and the next expected version)
  // back.
  const newer = entry.assignment.version > previous.assignment.version;
  const assignment = newer ? entry.assignment : previous.assignment;
  const matches =
    (!listed.state || entry.state === listed.state) &&
    (!listed.assigneeId || assignment.assigneeId === listed.assigneeId);
  if (keep || matches) {
    const evidence = previous.evidence;
    items[index] = {
      item: entry.item,
      label: previous.label,
      ...(previous.labelFallback
        ? { labelFallback: previous.labelFallback }
        : {}),
      state: entry.state,
      assignment: $state.snapshot(assignment),
      ...(evidence ? { evidence } : {}),
    };
    // An unsaved assignee the reviewer typed survives unless the durable
    // assignment itself changed.
    if (newer) assignments[entry.item.id] = assignment.assigneeId ?? '';
  } else items = items.filter((row) => row.item.id !== entry.item.id);
  return $state.snapshot(items) as InboxEntry[];
}
/**
 * Re-read the first page, like Refresh (the filter as the controls show it).
 * Resolves with the displayed rows and `shown`, `failed` (the list failed
 * closed), or `pending` when a read or operation was in flight (nothing was
 * read) or a newer read superseded this one.
 */
export async function refresh(): Promise<{
  items: InboxEntry[];
  result: 'shown' | 'failed' | 'pending';
}> {
  const read = pending ? 'superseded' : await load();
  return {
    items: $state.snapshot(items) as InboxEntry[],
    result: read === 'superseded' ? 'pending' : read,
  };
}
// Follow processing rows by re-reading the listed page (opt-in, #4504).
$effect(() => {
  const every = listPollMs;
  if (!every || !Number.isFinite(every) || every <= 0) return;
  const timer = setInterval(() => {
    if (
      !alive ||
      pending ||
      appended ||
      !items.some((entry) => entryStatus(entry).kind === 'pending')
    )
      return;
    void load(false, true);
  }, every);
  return () => clearInterval(timer);
});
/**
 * Append the next page, if any. Resolves with the displayed rows and what
 * happened: `appended` (or `none` when there is no further page), `pending`
 * when another read was in flight or superseded this one (nothing was
 * appended), or `failed` when the page read failed (the list failed closed
 * and its rows were cleared).
 */
export async function more(): Promise<{
  items: InboxEntry[];
  result: 'appended' | 'none' | 'pending' | 'failed';
}> {
  let result: 'appended' | 'none' | 'pending' | 'failed';
  if (pending) result = 'pending';
  else if (!cursor) result = 'none';
  else {
    const read = await load(true);
    result =
      read === 'shown' ? 'appended' : read === 'failed' ? 'failed' : 'pending';
  }
  return { items: $state.snapshot(items) as InboxEntry[], result };
}
onDestroy(() => {
  alive = false;
  epoch++;
  files = [];
  uploadRequestId = undefined;
});
/**
 * Resolves `shown` when this read's page was displayed, `failed` when it
 * failed (the rows were cleared), `superseded` when a newer read or the
 * component's end fenced it.
 */
async function load(
  more = false,
  /** Re-read the first page under the listed filter (a poll), not the inputs. */
  relist = false,
): Promise<'shown' | 'failed' | 'superseded'> {
  const ticket = ++epoch;
  onreadstart?.();
  pending = true;
  error = false;
  let page:
    | { entries: InboxEntry[]; appended: boolean; issued?: number }
    | undefined;
  const next = more ? cursor : undefined;
  // The displayed rows stay (controls disabled while pending) until the new
  // page arrives, so a workspace can keep patching and navigating them; a
  // failed read still clears them.
  const filter =
    more || relist
      ? listed
      : {
          state: selectedState ? (selectedState as InboxState) : undefined,
          assigneeId: assignee || undefined,
        };
  try {
    const issued = stamp?.();
    const read = await host.list({ ...filter, cursor: next });
    if (!alive || ticket !== epoch) return 'superseded';
    listed = filter;
    // An appended page builds on the rows as displayed now (patches made
    // while it loaded included); a row already shown is not repeated.
    const shown = new Set(more ? items.map((entry) => entry.item.id) : []);
    const added = read.items.filter((entry) => !shown.has(entry.item.id));
    page = {
      entries: $state.snapshot(more ? added : read.items) as InboxEntry[],
      appended: more,
      ...(issued !== undefined ? { issued } : {}),
    };
    const kept = more ? { assignments, reasons } : undefined;
    items = more ? [...items, ...added] : read.items;
    appended = more;
    cursor = read.nextCursor;
    assignments = Object.fromEntries(
      items.map((entry) => [
        entry.item.id,
        kept?.assignments[entry.item.id] ?? entry.assignment.assigneeId ?? '',
      ]),
    );
    reasons = Object.fromEntries(
      items.map((entry) => [entry.item.id, kept?.reasons[entry.item.id] ?? '']),
    );
  } catch {
    // Any failed read, Load more included, fails closed: the host cannot say
    // whether it was transient or a revoked grant.
    if (alive && ticket === epoch) {
      items = [];
      assignments = {};
      reasons = {};
      cursor = undefined;
      error = true;
    }
  } finally {
    if (alive && ticket === epoch) {
      pending = false;
      publish(page);
    }
  }
  return page ? 'shown' : alive && ticket === epoch ? 'failed' : 'superseded';
}
async function mutate(
  operation: () => Promise<unknown>,
  selected = false,
  refused?: (error: unknown) => string | undefined,
) {
  if (pending) return;
  pending = true;
  error = false;
  refusal = undefined;
  const ticket = ++epoch;
  try {
    const result = await operation();
    if (!alive || ticket !== epoch) return;
    if (selected) {
      files = [];
      uploadRequestId = undefined;
    }
    if (selected && result && typeof result === 'object' && 'itemId' in result)
      onselect?.(String(result.itemId));
    await load();
  } catch (caught) {
    if (alive && ticket === epoch) {
      // A host refusal with a reviewer-facing reason (a file type its
      // allowlist refuses, say) is not an access result: the reason shows and
      // the listed rows stay. Anything else fails closed.
      const reason = refused?.(caught);
      if (reason) {
        refusal = reason;
        pending = false;
        return;
      }
      items = [];
      assignments = {};
      error = true;
      pending = false;
      publish();
    }
  }
}
// Assignee picker (#4503): the host's search answers, newest query wins.
let assigneeOptions = $state<{ value: string; label: string }[]>([]),
  assigneeLabels = $state<Record<string, string>>({}),
  assigneeSearching = $state(false),
  assigneeQueries = 0;
async function findAssignees(query: string) {
  const search = host.assignees;
  if (!search) return;
  const ticket = ++assigneeQueries;
  assigneeSearching = true;
  try {
    const found = await search(query);
    if (!alive || ticket !== assigneeQueries) return;
    const valid = (Array.isArray(found) ? found : [])
      .filter(
        (option) =>
          typeof option?.id === 'string' &&
          option.id &&
          typeof option.label === 'string',
      )
      .slice(0, 50);
    for (const option of valid) assigneeLabels[option.id] = option.label;
    assigneeOptions = valid.map((option) => ({
      value: option.id,
      label: option.label,
    }));
  } catch {
    // A failed search only offers nothing; it grants and reveals nothing.
    if (alive && ticket === assigneeQueries) assigneeOptions = [];
  } finally {
    if (alive && ticket === assigneeQueries) assigneeSearching = false;
  }
}
/** Picker options: clearing first (`''`), then the latest search answers. */
const pickerOptions = (empty: string) => [
  { value: '', label: empty },
  ...assigneeOptions,
];
async function upload() {
  if (pending || !files.length) return;
  uploadRequestId ??= crypto.randomUUID();
  const requestId = uploadRequestId;
  const originals = [...files];
  await mutate(
    () => host.upload(originals, requestId),
    true,
    uploadRefusalMessage,
  );
}
onMount(() => {
  void load();
});
</script>
<section data-testid="intake-inbox" aria-busy={pending}>
<h1>{t(M['ingestion.inbox'])}</h1>
<!-- The upload leads the inbox so it is found on an empty one too (#4587). Keep retry Files separately; an unchanged native FileList must not suppress a deliberate reselection. -->
<div class="smrt-inbox-view__upload" data-smrt-part="field" data-testid="intake-upload">
<FilePicker bind:files {dropzone} onclick={(event) => { event.currentTarget.value = ''; }} onchangefiles={() => { uploadRequestId = undefined; refusal = undefined; }} accept={accept ?? host.uploadAccept} multiple label={t(M['ingestion.files'])} description={dropzone ? `${t(M['ingestion.filesDrop'])} ${t(M['ingestion.filesHelp'])}` : t(M['ingestion.filesHelp'])} disabled={pending} />
<Button disabled={pending || !files.length} onclick={upload}>{t(M['ingestion.upload'])}</Button>
{#if refusal}<p role="alert" data-testid="upload-refused">{refusal}</p>{/if}
</div>
<div class="smrt-inbox-view__toolbar" data-smrt-part="actions">
<Select aria-label={t(M['ingestion.filter'])} bind:value={selectedState} disabled={pending} onchange={() => load()}><option value="">{t(M['ingestion.all'])}</option>{#each states as value}<option {value}>{t(M[`ingestion.${value}`])}</option>{/each}</Select>
{#if host.assignees}<Combobox label={t(M['ingestion.assigneeName'])} options={pickerOptions(t(M['ingestion.anyAssignee']))} bind:value={assignee} valueLabel={assigneeLabels[assignee] ?? assignee} filter={false} busy={assigneeSearching} status={assigneeSearching ? t(M['ingestion.searching']) : undefined} onquery={findAssignees} disabled={pending} />{:else}<Input aria-label={t(M['ingestion.assignee'])} bind:value={assignee} disabled={pending} />{/if}
<Button onclick={() => load()} disabled={pending}>{t(M['ingestion.refresh'])}</Button>
</div>
{#if error}<p role="alert">{t(M['ingestion.error'])}</p>{/if}
{#if pending}<p role="status">{t(M['ingestion.loading'])}</p>{/if}
{#if !pending && !error && !items.length}<p>{t(M['ingestion.empty'])}</p>{/if}
<ul>{#each items as entry (entry.item.id)}{@const label = intakeLabel(entry, t)}<li data-item-id={entry.item.id} aria-current={entry.item.id === selectedId ? 'true' : undefined} class:smrt-inbox-view__selected={entry.item.id === selectedId} data-smrt-part="item">
<h2>{label}</h2><p data-testid="row-status">{status?.(entry) ?? t(M[`ingestion.${entry.state}`])}</p>
{#if rowAside}<div class="smrt-inbox-view__row-aside" data-smrt-part="group">{@render rowAside(entry)}</div>{:else if entry.evidence}{@const original = evidenceUrl(entry.evidence.viewUrl)}{@const thumbnail = evidenceUrl(entry.evidence.thumbnailUrl)}{#if thumbnail || original}<div class="smrt-inbox-view__row-aside" data-smrt-part="group">
{#if thumbnail}<img src={thumbnail} alt={entry.evidence.label} loading="lazy" />{/if}
{#if original}<a href={original} target="_blank" rel="noopener noreferrer" aria-label={`${t(M['ingestion.original'])}: ${label}`}>{t(M['ingestion.original'])}</a>{/if}
</div>{/if}{/if}
<Button onclick={() => onselect?.(entry.item.id)} disabled={pending}>{t(M['ingestion.open'])}</Button>
{#if host.assignees}<Combobox label={`${t(M['ingestion.assigneeName'])}: ${label}`} options={pickerOptions(t(M['ingestion.unassigned']))} bind:value={assignments[entry.item.id]} valueLabel={assigneeLabels[assignments[entry.item.id]] ?? assignments[entry.item.id]} filter={false} busy={assigneeSearching} status={assigneeSearching ? t(M['ingestion.searching']) : undefined} onquery={findAssignees} disabled={pending} />{:else}<Input aria-label={`${t(M['ingestion.assignee'])}: ${label}`} bind:value={assignments[entry.item.id]} disabled={pending} />{/if}
<Button disabled={pending} onclick={() => mutate(() => host.assign({itemId:entry.item.id,expectedVersion:entry.assignment.version,assigneeId:assignments[entry.item.id] || null,requestId:crypto.randomUUID()}))}>{t(M['ingestion.assign'])}</Button>
{#if resolveInRow && host.resolve && !entry.item.disposition}
<Input aria-label={`${t(M['ingestion.resolveReason'])}: ${label}`} bind:value={reasons[entry.item.id]} disabled={pending} />
<Button disabled={pending} onclick={() => { const close = host.resolve; const reason = reasons[entry.item.id]; if (close) void mutate(() => close({itemId:entry.item.id,disposition:'resolve_no_action',requestId:crypto.randomUUID(),...(reason ? { reason } : {})})); }}>{t(M['ingestion.resolveNoAction'])}</Button>
{/if}
</li>{/each}</ul>
{#if cursor}<Button disabled={pending} onclick={() => load(true)}>{t(M['ingestion.more'])}</Button>{/if}
</section>
<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  section {
    max-width:72rem;
    margin-inline:auto;
    padding:1rem;
  }
  .smrt-inbox-view__upload {
    display:grid;
    gap:.5rem;
    justify-items:start;
    margin-block:1rem;
  }
  .smrt-inbox-view__toolbar {
    display:flex;
    flex-wrap:wrap;
    gap:.75rem;
    margin-block:1rem;
  }
  ul {
    list-style:none;
    padding:0;
  }
  li {
    padding:1rem;
    display:grid;
    gap:.75rem;
  }
  .smrt-inbox-view__row-aside {
    display:flex;
    flex-wrap:wrap;
    align-items:center;
    gap:.75rem;
  }
  .smrt-inbox-view__row-aside img {
    max-block-size:6rem;
    max-inline-size:100%;
    object-fit:contain;
  }
}

@layer smrt.theme {
  section {
    color:var(--smrt-color-on-surface);
  }
  li {
    border-block-end:var(--smrt-hairline);
  }
  li.smrt-inbox-view__selected {
    border-inline-start:.25rem solid var(--smrt-color-primary);
  }
  h2 {
    font-size:1.1rem;
  }
}

</style>
