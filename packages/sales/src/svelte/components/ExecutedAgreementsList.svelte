<script lang="ts">
import { useI18n } from '@happyvertical/smrt-ui/i18n';
import {
  M as B,
  localizeStatus,
  localizeTerm,
} from '../../i18n/component-messages.js';

const i18n = useI18n();
const { t } = i18n;

/**
 * ExecutedAgreementsList — referrer agreement versions (#1933).
 *
 * Table of agreement versions: version, status, effective window, the pinned
 * commission plan (`key@version`), clearing days, approval mode, and the
 * immutable Asset-backed signed document and audit evidence when executed.
 */
import { Badge } from '@happyvertical/smrt-ui/ui';
import { formatDate } from '../format.js';
import type { AgreementVersionView } from '../types.js';
import { agreementStatusBadgeVariant, formatPlanRef } from '../types.js';

export interface Props {
  /** Agreement versions, newest first by convention. */
  agreements?: AgreementVersionView[];
  /** BCP 47 locale for date formatting. */
  locale?: string;
  /** Build an authorized application URL for an agreement evidence artifact. */
  artifactHref?: (
    agreementId: string,
    kind: 'signed_document' | 'audit_trail',
  ) => string;
}

let { agreements = [], locale, artifactHref }: Props = $props();
</script>

<div class="smrt-executed-agreements-list__root" data-smrt-component="ExecutedAgreementsList">
  {#if agreements.length === 0}
    <p class="smrt-executed-agreements-list__empty" data-smrt-part="empty">{t(B["sales.executed_agreements_list.no_agreements_yet"])}</p>
  {:else}
    <table>
      <thead data-smrt-part="header">
        <tr>
          <th scope="col">{t(B["sales.executed_agreements_list.version"])}</th>
          <th scope="col">{t(B["sales.executed_agreements_list.status"])}</th>
          <th scope="col">{t(B["sales.executed_agreements_list.effective"])}</th>
          <th scope="col">{t(B["sales.executed_agreements_list.commission_plan"])}</th>
          <th scope="col" class="smrt-executed-agreements-list__number" data-smrt-part="cell">{t(B["sales.executed_agreements_list.clearing"])}</th>
          <th scope="col">{t(B["sales.executed_agreements_list.approval"])}</th>
          <th scope="col">{t(B["sales.executed_agreements_list.executed_artifact"])}</th>
        </tr>
      </thead>
      <tbody data-smrt-part="body">
        {#each agreements as agreement (agreement.id)}
          <tr data-smrt-part="row">
            <td>{t(B['sales.executed_agreements_list.version_value'], { version: String(agreement.version) })}</td>
            <td>
              <Badge variant={agreementStatusBadgeVariant(agreement.status)} size="sm">
                {localizeStatus(agreement.status, t)}
              </Badge>
            </td>
            <td>
              {formatDate(agreement.effectiveFrom, locale ?? i18n.locale)}
              –
              {#if agreement.effectiveTo}
                {formatDate(agreement.effectiveTo, locale ?? i18n.locale)}
              {:else}
                {t(B["sales.executed_agreements_list.open_ended"])}
              {/if}
            </td>
            <td>
              <code>{formatPlanRef(agreement.planKey, agreement.planVersion)}</code>
            </td>
            <td class="smrt-executed-agreements-list__number" data-smrt-part="cell">{t(B[new Intl.PluralRules(locale ?? i18n.locale).select(agreement.clearingDays) === 'one' ? 'sales.count.days_one' : 'sales.count.days_other'], {count:new Intl.NumberFormat(locale ?? i18n.locale).format(agreement.clearingDays)})}</td>
            <td>{localizeTerm(agreement.approvalMode,t)}</td>
            <td>
              {#if agreement.signedDocumentAssetId}
                {#if artifactHref}
                  <a
                    href={artifactHref(agreement.id, 'signed_document')}
                    target="_blank"
                    rel="noopener noreferrer"
                  >{t(B["sales.executed_agreements_list.signed_copy"])}</a>
                {:else}
                  <code title={agreement.signedDocumentAssetId}>{t(B["sales.executed_agreements_list.signed_asset"])}</code>
                {/if}
                {#if agreement.signedDocumentSha256}
                  <code
                    class="smrt-executed-agreements-list__hash"
                    data-smrt-part="meta"
                    title={agreement.signedDocumentSha256}
                  >
                    {agreement.signedDocumentSha256.slice(0, 12)}…
                  </code>
                {/if}
                {#if agreement.auditTrailAssetId}
                  <span class="smrt-executed-agreements-list__separator" data-smrt-part="indicator">·</span>
                  {#if artifactHref}
                    <a
                      href={artifactHref(agreement.id, 'audit_trail')}
                      target="_blank"
                      rel="noopener noreferrer"
                    >{t(B["sales.executed_agreements_list.audit_trail"])}</a>
                  {:else}
                    <code title={agreement.auditTrailAssetId}>{t(B["sales.executed_agreements_list.audit_asset"])}</code>
                  {/if}
                {/if}
              {:else}
                —
              {/if}
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
  {/if}
</div>

<style>
@layer smrt.reset, smrt.structure, smrt.theme;
@layer smrt.structure {
  .smrt-executed-agreements-list__root {
    width: 100%;
    overflow-x: auto;
  }
  .smrt-executed-agreements-list__empty {
    margin: 0;
  }
  table {
    width: 100%;
  }
  th {
    padding: var(--smrt-spacing-2, 0.5rem) var(--smrt-spacing-3, 0.75rem);
    white-space: nowrap;
  }
  td {
    padding: var(--smrt-spacing-2, 0.5rem) var(--smrt-spacing-3, 0.75rem);
  }
  .smrt-executed-agreements-list__number {
    white-space: nowrap;
  }
  .smrt-executed-agreements-list__hash {
    margin-left: var(--smrt-spacing-1, 0.25rem);
  }
  .smrt-executed-agreements-list__separator {
    margin: 0 var(--smrt-spacing-1, 0.25rem);
  }
}

@layer smrt.theme {
  .smrt-executed-agreements-list__empty {
    color: var(--smrt-color-on-surface-variant);
    font-style: italic;
  }
  table {
    border-collapse: collapse;
    font-size: var(--smrt-typography-body-medium-size, 0.875rem);
  }
  th {
    text-align: left;
    font-weight: var(--smrt-typography-weight-semibold, 600);
    background: var(--smrt-color-surface-container);
    border-bottom: var(--smrt-hairline);
  }
  td {
    border-bottom: var(--smrt-hairline);
    vertical-align: top;
  }
  .smrt-executed-agreements-list__number {
    text-align: right;
  }
  code {
    font-family: var(--smrt-font-family-mono, ui-monospace, monospace);
    font-size: var(--smrt-typography-body-small-size, 0.8125rem);
  }
  .smrt-executed-agreements-list__hash {
    color: var(--smrt-color-on-surface-variant);
  }
  a {
    color: var(--smrt-color-primary);
  }
}

</style>
