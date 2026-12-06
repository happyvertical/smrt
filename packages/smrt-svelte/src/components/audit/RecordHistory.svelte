<script lang="ts" generics="Entry extends RecordHistoryEntry = AuditHistoryEntry">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import { M } from '../../i18n/strings.audit.js';
import type {
  AuditEntryLabel,
  AuditFieldLabel,
  AuditHistoryEntry,
  AuditResourceHref,
  AuditValueFormatter,
  RecordHistoryEntry,
} from './types.js';

export interface Props<Entry extends RecordHistoryEntry = AuditHistoryEntry> {
  /** Authorized entries. This component never fetches or authorizes records. */
  entries: Entry[];
  /** Optional resource identity for a per-record page. Both must be supplied together. */
  resourceType?: string;
  /** Limits entries to this record identifier when supplied with resourceType. */
  resourceId?: string;
  /** Announces that history is loading and suppresses the empty-state message. */
  loading?: boolean;
  /** Displays a history-loading error as an alert. */
  error?: string | null;
  /** Overrides the translated accessible label for the history section. */
  label?: string;
  /** Resolves friendly resource text for each authorized entry. */
  resourceLabel?: AuditEntryLabel<Entry>;
  /** Resolves an already-authorized local or HTTP(S) destination for each entry. */
  resourceHref?: AuditResourceHref<Entry>;
  /** Resolves friendly action text for each authorized entry. */
  actionLabel?: AuditEntryLabel<Entry>;
  /** Resolves friendly field text for each authorized entry change. */
  fieldLabel?: AuditFieldLabel<Entry>;
  /** Formats before/after values as escaped text. */
  formatValue?: AuditValueFormatter<Entry>;
}
let {
  entries,
  resourceType,
  resourceId,
  loading = false,
  error = null,
  label,
  resourceLabel,
  resourceHref,
  actionLabel,
  fieldLabel,
  formatValue,
}: Props<Entry> = $props();
const i18n = useI18n();
const { t } = i18n;
const locale = $derived(i18n.locale);
const visible = $derived(
  (() => {
    const authorized = entries.filter(
      (entry) =>
        (!resourceType || entry.resourceType === resourceType) &&
        (!resourceId || entry.resourceId === resourceId),
    );
    // Without dates the host is the only chronology authority; keep its order.
    return authorized.every((entry) => typeof entry.occurredAt === 'string')
      ? authorized.toSorted((a, b) =>
          typeof a.occurredAt === 'string' && typeof b.occurredAt === 'string'
            ? Date.parse(b.occurredAt) - Date.parse(a.occurredAt)
            : 0,
        )
      : authorized;
  })(),
);
function defaultDisplay(value: unknown): string {
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value) ?? '';
  } catch {
    try {
      return String(value);
    } catch {
      return '';
    }
  }
}
function entryLabel(
  resolver: AuditEntryLabel<Entry> | undefined,
  entry: Entry,
  fallback: string,
): string {
  if (!resolver) return fallback;
  try {
    const resolved = resolver(entry);
    return typeof resolved === 'string' && resolved.trim()
      ? resolved
      : fallback;
  } catch {
    return fallback;
  }
}
function changedFieldLabel(field: string, entry: Entry): string {
  if (!fieldLabel) return field;
  try {
    const resolved = fieldLabel(field, entry);
    return typeof resolved === 'string' && resolved.trim() ? resolved : field;
  } catch {
    return field;
  }
}
function display(
  value: unknown,
  entry: Entry,
  field: string,
  side: 'before' | 'after',
): string {
  if (formatValue) {
    try {
      const resolved = formatValue(value, { entry, field, side });
      if (typeof resolved === 'string') return resolved;
    } catch {
      // Presentation callbacks cannot make an authorized history list fail.
    }
  }
  return defaultDisplay(value);
}
function hasUrlControlCharacter(value: string): boolean {
  return Array.from(value).some((character) => {
    const codePoint = character.codePointAt(0) ?? 0;
    return codePoint <= 0x1f || codePoint === 0x7f;
  });
}
function safeResourceHref(entry: Entry): string | null {
  if (!resourceHref) return null;
  let resolved: unknown;
  try {
    resolved = resourceHref(entry);
  } catch {
    return null;
  }
  if (typeof resolved !== 'string') return null;
  const href = resolved.trim();
  if (
    !href ||
    href.startsWith('//') ||
    href.includes('\\') ||
    hasUrlControlCharacter(href)
  )
    return null;
  try {
    const url = new URL(href, 'https://smrt.invalid');
    return url.protocol === 'http:' || url.protocol === 'https:' ? href : null;
  } catch {
    return null;
  }
}
function date(value: string): string {
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime())
    ? parsed.toLocaleString(locale)
    : value;
}
</script>

<section aria-label={label ?? t(M['ui.audit.history'])} aria-busy={loading} class="smrt-record-history__root" data-smrt-component="RecordHistory">
  {#if error}<p role="alert" data-smrt-part="error">{error}</p>{/if}
  {#if loading}<p role="status" data-smrt-part="status">{t(M['ui.audit.loading'])}</p>{/if}
  {#if !loading && visible.length === 0}<p data-smrt-part="empty">{t(M['ui.audit.empty'])}</p>{/if}
  <ol role="list" data-smrt-part="list">
    {#each visible as entry (entry.id)}
      {@const resolvedResourceLabel = entryLabel(resourceLabel, entry, `${entry.resourceType} / ${entry.resourceId}`)}
      {@const resolvedResourceHref = safeResourceHref(entry)}
      <li>
        <p>
          {#if entry.actorLabel || entry.profileId}<strong>{entry.actorLabel ?? entry.profileId}</strong> · {' '}{/if}{entryLabel(actionLabel, entry, entry.action)} ·
          {#if resolvedResourceHref}<a href={resolvedResourceHref}>{resolvedResourceLabel}</a>{:else}{resolvedResourceLabel}{/if}
        </p>
        {#if entry.occurredAt}<time datetime={entry.occurredAt} data-smrt-part="meta">{date(entry.occurredAt)}</time>{/if}
        {#if entry.onBehalfOfId}<p>{t(M['ui.audit.behalf'], { actor: entry.onBehalfOfId })}</p>{/if}
        {#if entry.reason}<p>{t(M['ui.audit.reason'], { reason: entry.reason })}</p>{/if}
        {#if entry.changes && Object.keys(entry.changes).length}
          <ul role="list" data-smrt-part="list">
            {#each Object.entries(entry.changes) as [field, change] (field)}
              <li>{t(M['ui.audit.change'], {
                field: changedFieldLabel(field, entry),
                before: display(change.before, entry, field, 'before'),
                after: display(change.after, entry, field, 'after'),
              })}</li>
            {/each}
          </ul>
        {/if}
      </li>
    {/each}
  </ol>
</section>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;

@layer smrt.structure {
  .smrt-record-history__root > ol {
    display: grid;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .smrt-record-history__root > ol > li {
    min-inline-size: 0;
    padding-block: var(--smrt-spacing-3);
    overflow-wrap: anywhere;
  }
  .smrt-record-history__root > ol > li:first-child {
    padding-block-start: 0;
  }
  .smrt-record-history__root > ol > li:last-child {
    padding-block-end: 0;
  }
  .smrt-record-history__root p {
    margin-block: var(--smrt-spacing-1);
  }
  .smrt-record-history__root time {
    display: block;
  }
  .smrt-record-history__root ul {
    display: grid;
    gap: var(--smrt-spacing-1);
    margin-block: var(--smrt-spacing-2) 0;
    padding: var(--smrt-spacing-2) var(--smrt-spacing-3);
    list-style: none;
  }
}

@layer smrt.theme {
  .smrt-record-history__root > ol > li {
    border-block-end: var(--smrt-hairline);
  }
  .smrt-record-history__root > ol > li:last-child {
    border-block-end: 0;
  }
  .smrt-record-history__root time {
    color: var(--smrt-color-on-surface-variant);
    font: var(--smrt-typography-label-medium-font);
  }
  .smrt-record-history__root a {
    color: var(--smrt-color-on-surface);
    text-decoration-color: var(--smrt-color-primary);
    text-decoration-thickness: .08em;
    text-underline-offset: .18em;
  }
  .smrt-record-history__root a:hover {
    text-decoration-thickness: .14em;
  }
  .smrt-record-history__root a:focus-visible {
    border-radius: var(--smrt-radius-extra-small, .25rem);
    outline: 2px solid var(--smrt-color-primary);
    outline-offset: 2px;
  }
  .smrt-record-history__root ul {
    border-inline-start: 2px solid var(--smrt-color-outline);
    border-radius: var(--smrt-radius-small, .375rem);
    background: var(--smrt-color-surface-container-low);
  }
}
</style>
