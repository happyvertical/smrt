import type {
  Finding,
  ImportPlan,
  RunImportResult,
  UntranslatedFormula,
} from '@happyvertical/smrt-spreadsheets/import';
import type {
  BusinessSettingKey,
  BusinessSettingValues,
} from '../../engine/business-settings.ts';
import type { RetainedImportPlan } from '../../engine/import-names.ts';
import type { WorkbookBusinessSuggestion } from '../../engine/workbook-business-evidence.ts';
import type { WorkbookDesignReview } from '../../engine/workbook-design.ts';
import type {
  WorkbookImportDecisionOptions,
  WorkbookSaleHistoryDecision,
} from '../../engine/workbook-import-decisions.ts';
export type ImportPlanFailureReason =
  | 'engine_auth'
  | 'engine_limit'
  | 'engine_setup'
  | 'engine_timeout'
  | 'engine_transport'
  | 'engine_unknown';

export type WorkbookPlanningFailure =
  | 'invalid-format'
  | 'unsupported-source'
  | 'unverified-design'
  | 'unverified-tasks'
  | 'unverified-binding'
  | 'currency-required'
  | 'currency-conflict';

export function safeImportPlanFailure(
  reason: unknown,
): ImportPlanFailureReason {
  switch (reason) {
    case 'engine_auth':
    case 'engine_limit':
    case 'engine_setup':
    case 'engine_timeout':
    case 'engine_transport':
      return reason;
    default:
      return 'engine_unknown';
  }
}
/** Real counts only: each is set where the importer measured it, never estimated. */
export interface ImportCounts {
  sheets?: number;
  /** Rows with any cell in the workbook, across sheets. */
  rows?: number;
  /** Tables in the checked plan. */
  tables?: number;
  /** Records the plan will load. */
  planned?: number;
  /** Records loaded so far. */
  loaded?: number;
  /** Tables read back and compared so far. */
  proved?: number;
}
export interface WorkbookProposalReview {
  kind: 'salesAndStock';
  stock: { table: string; onHand: string; rows: number };
  history: {
    table: string;
    product: string;
    quantity: string;
    unitPrice: string;
    total: string;
    rows: number;
    revenue: number;
  };
  money: { currency: string; scale: number };
  saleModel: string;
  lineModel: string;
  unifiedSales?: {
    sales: number;
    items: number;
    grouping: 'rows' | 'receipts' | 'customer-date';
    /** Technical plan table keys, available as workbook source evidence. */
    sourceTables: string[];
  };
}

interface WorkbookOperationChoice {
  id: string;
  kind: 'sale' | 'related';
  sourceLabel: string;
  targetLabel: string;
}

export interface ImportState {
  proposal?: WorkbookProposalReview;
  design?: WorkbookDesignReview;
  revision?: string;
  businessSetup?: {
    settingsRevision: number;
    required: BusinessSettingKey[];
    confirmed: BusinessSettingValues;
    missing: BusinessSettingKey[];
    suggestions?: WorkbookBusinessSuggestion[];
  };
  canRequestRevision?: true;
  canKeepHistoryRows?: true;
  canSpecifyCurrency?: true;
  importDecisions?: WorkbookImportDecisionOptions;
  saleHistoryDecision?: WorkbookSaleHistoryDecision;
  /** Choices offered for this exact revision. */
  operationChoices?: WorkbookOperationChoice[];
  /** Source-backed sale setups for this exact review or recoverable failure. */
  saleSetups?: {
    id: string;
    sourceLabel: string;
    targetLabel: string;
    balances: { id: string; label: string }[];
  }[];
  /** New runs track app design and source mapping separately. */
  plannerVersion?: 2;
  id: string;
  state: string;
  status: string;
  step: string;
  stopReason: string | null;
  draftId: string | null;
  note?: string;
  planningFailure?: WorkbookPlanningFailure;
  noteReason?:
    | ImportPlanFailureReason
    | 'engine_connection'
    | 'restart_failed'
    | 'recovery_failed';
  reason?: 'workbook' | 'plan' | 'engine' | 'budget' | 'paused' | 'app' | null;
  engine?: string;
  progress?: { stage: string; at: number }[];
  /** The workbook's name as uploaded (display only). */
  fileName?: string;
  /** What the import has measured so far; a key is absent until it is known. */
  counts?: ImportCounts;
  plan?: RetainedImportPlan;
  untranslatedFormulas?: UntranslatedFormula[];
  findings?: Finding[];
  proof?: RunImportResult;
}

import { localizeStoredMessage } from '../../i18n/stored.js';
import {
  englishTranslate,
  type InterfaceTranslator,
} from '../../i18n/translate.js';
/** Request-local presentation helpers. Canonical persisted command grammar stays unchanged. */
export function createLocalizedImport(
  shellTranslate: InterfaceTranslator = englishTranslate,
  locale = 'en',
) {
  function importNote(state: ImportState): string | undefined {
    switch (state.noteReason) {
      case 'restart_failed':
        return shellTranslate('app_shell.import.restart_failed');
      case 'recovery_failed':
        return shellTranslate('app_shell.import.recovery_failed');
    }
    if (state.reason === 'engine') {
      const failure = safeImportPlanFailure(state.noteReason);
      switch (failure) {
        case 'engine_auth':
          return shellTranslate('app_shell.import.engine_auth_failure');
        case 'engine_limit':
          return shellTranslate('app_shell.import.engine_limit_failure');
        case 'engine_setup':
          return shellTranslate('app_shell.import.engine_setup_failure');
        case 'engine_timeout':
          return shellTranslate('app_shell.import.engine_timeout_failure');
        case 'engine_transport':
          return shellTranslate('app_shell.import.engine_transport_failure');
        default:
          return shellTranslate('app_shell.import.engine_unknown_failure');
      }
    }
    return state.note === undefined
      ? undefined
      : localizeStoredMessage(state.note, shellTranslate);
  }
  const importStages: Record<string, string> = {
    reading: shellTranslate('app_shell.import.reading_the_workbook_150216'),
    planning: shellTranslate('app_shell.import.planning_the_import_fc1dbf'),
    designing: shellTranslate('app_shell.workbook_design.designing'),
    binding: shellTranslate('app_shell.workbook_design.binding'),
    checking: shellTranslate('app_shell.import.checking_the_plan_7d4291'),
    loading: shellTranslate('app_shell.import.loading_your_data_110af8'),
    proving: shellTranslate('app_shell.import.proving_the_loaded_data_6f0f4f'),
    review: shellTranslate(
      'app_shell.import.your_import_is_ready_to_review_6b433a',
    ),
    failed: shellTranslate(
      'app_shell.import.the_import_could_not_finish_28f4eb',
    ),
    cancelled: shellTranslate('app_shell.import.import_cancelled_d71af6'),
    discarded: shellTranslate('app_shell.import.import_discarded_642406'),
    published: shellTranslate('app_shell.import.import_applied_fbf423'),
  };
  const findingWords: Record<Finding['code'], string> = {
    'sheet-missing': shellTranslate(
      'app_shell.import.a_source_sheet_is_missing_9caebd',
    ),
    'range-invalid': shellTranslate(
      'app_shell.import.a_source_range_is_invalid_6183b0',
    ),
    'header-outside-range': shellTranslate(
      'app_shell.import.the_header_is_outside_the_selected_range_0c65bb',
    ),
    'column-outside-range': shellTranslate(
      'app_shell.import.a_source_column_is_outside_the_selected_range_4507f5',
    ),
    'coerce-failed': shellTranslate(
      'app_shell.import.a_cell_does_not_fit_the_proposed_field_type_649606',
    ),
    'required-blank': shellTranslate(
      'app_shell.import.a_required_value_is_blank_04dd68',
    ),
    'digits-as-number': shellTranslate(
      'app_shell.import.an_identifier_was_proposed_as_a_number_184c6c',
    ),
    'lookup-key-not-unique': shellTranslate(
      'app_shell.import.a_lookup_value_appears_more_than_once_4983d7',
    ),
    'lookup-key-blank': shellTranslate(
      'app_shell.import.a_lookup_value_is_blank_49749a',
    ),
    'reference-unresolved': shellTranslate(
      'app_shell.import.a_link_could_not_find_its_matching_record_798eb1',
    ),
    'unmapped-column': shellTranslate(
      'app_shell.import.a_source_column_has_not_been_mapped_00c87a',
    ),
    'sum-unsafe': shellTranslate(
      'app_shell.import.a_total_is_too_large_to_prove_exactly_d8d658',
    ),
    'row-count-mismatch': shellTranslate(
      'app_shell.import.the_loaded_row_count_does_not_match_the_workbook_873e92',
    ),
    'sum-mismatch': shellTranslate(
      'app_shell.import.a_loaded_total_does_not_match_the_workbook_933a10',
    ),
    'calculated-invalid': shellTranslate(
      'app_shell.import.a_calculated_value_is_invalid_87ba45',
    ),
    'calculated-mismatch': shellTranslate(
      'app_shell.import.a_calculation_does_not_match_the_workbooks_cached_result_e2aade',
    ),
  };
  function findingLabel(finding: Finding): string {
    return (
      findingWords[finding.code] ??
      shellTranslate('app_shell.import.the_workbook_needs_a_correction_d180dc')
    );
  }
  function fieldLabel(
    plan: ImportPlan | undefined,
    table: string | undefined,
    field?: string,
  ): string {
    const t = plan?.tables.find((t) => t.key === table);
    return field
      ? (t?.fields.find((f) => f.key === field)?.label ??
          shellTranslate('app_shell.import.field_f45fc1'))
      : (t?.label ?? shellTranslate('app_shell.import.table_16d1c9'));
  }
  const IMPORT_PREVIEW_ROWS = 3;
  const IMPORT_PREVIEW_MAX = 1000;
  function previewType(
    field: {
      type: string;
      money?: { currency: string };
      reference?: { table: string };
    },
    plan?: ImportPlan,
  ): string {
    if (field.type === 'money')
      return field.money
        ? shellTranslate('app_shell.import.money_e4978a', {
            value1: field.money.currency,
          })
        : shellTranslate('app_shell.vocabulary.money');
    if (field.type === 'reference')
      return field.reference
        ? shellTranslate('app_shell.import.link_a15a43', {
            value1: fieldLabel(plan, field.reference.table),
          })
        : shellTranslate('app_shell.vocabulary.link');
    return (
      {
        integer: shellTranslate('app_shell.import.whole_number_24c327'),
        boolean: shellTranslate('app_shell.import.yes_or_no_82b005'),
        choice: shellTranslate('app_shell.vocabulary.choices'),
        text: shellTranslate('app_shell.import.type_text'),
        decimal: shellTranslate('app_shell.import.type_decimal'),
        number: shellTranslate('app_shell.import.type_decimal'),
        date: shellTranslate('app_shell.import.type_date'),
        json: shellTranslate('app_shell.import.type_json'),
      }[field.type] ?? shellTranslate('app_shell.import.type_unknown')
    );
  }
  function previewCell(
    value: unknown,
    field: { type: string; money?: { currency: string; scale: number } },
    label?: string,
  ): string {
    if (value === null || value === undefined || value === '') return '';
    if (field.type === 'reference' && label) return label;
    if (field.type === 'boolean')
      return value
        ? shellTranslate('app_shell.import.yes_85a39a')
        : shellTranslate('app_shell.import.no_1ea442');
    if (field.type === 'money' && field.money && Number.isSafeInteger(value))
      return importTotal(value as number, field.money);
    if (field.type === 'date' && typeof value === 'string')
      return /^\d{4}-\d{2}-\d{2}T/.test(value) ? value.slice(0, 10) : value;
    return typeof value === 'object' ? JSON.stringify(value) : String(value);
  }
  function importTotal(
    total: number,
    money?: { currency: string; scale: number },
  ): string {
    if (!money) return total.toLocaleString(locale);
    const amount = BigInt(total),
      negative = amount < 0n;
    const digits = (negative ? -amount : amount)
      .toString()
      .padStart(money.scale + 1, '0');
    const whole = money.scale ? digits.slice(0, -money.scale) : digits;
    return `${negative ? '-' : ''}${BigInt(whole).toLocaleString(locale)}${money.scale ? `${new Intl.NumberFormat(locale).formatToParts(1.1).find((part) => part.type === 'decimal')?.value ?? '.'}${digits.slice(-money.scale)}` : ''} ${money.currency}`;
  }
  return {
    importStages,
    importNote,
    findingLabel,
    fieldLabel,
    IMPORT_PREVIEW_ROWS,
    IMPORT_PREVIEW_MAX,
    previewType,
    previewCell,
    importTotal,
  };
}
export const {
  importStages,
  findingLabel,
  fieldLabel,
  IMPORT_PREVIEW_ROWS,
  IMPORT_PREVIEW_MAX,
  previewType,
  previewCell,
  importTotal,
} = createLocalizedImport();

/** Let the server identify the actual remote recipient before submitting consent. */
export async function submitWorkbookRequest(url: string, options: RequestInit) {
  const response = await fetch(url, options);
  if (response.status !== 428) return response;
  const challenge = await response
    .clone()
    .json()
    .catch(() => null);
  if (
    typeof challenge?.error !== 'string' ||
    typeof challenge?.consent !== 'string'
  )
    return response;
  if (!window.confirm(challenge.error)) return null;
  const headers = new Headers(options.headers);
  headers.set('x-workbook-consent', challenge.consent);
  return fetch(url, { ...options, headers });
}
