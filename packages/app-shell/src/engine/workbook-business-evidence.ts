import {
  address,
  type Cell,
  type Sheet,
  type Workbook,
} from '@happyvertical/spreadsheets';
import {
  BUSINESS_SETTING_FIELDS,
  type BusinessSettingKey,
} from './business-settings.ts';

type IdentityKey = Extract<
  BusinessSettingKey,
  'organizationName' | 'organizationAddress'
>;

export interface WorkbookBusinessSuggestion {
  key: IdentityKey;
  value: string;
  sheet: string;
  cell: string;
}

const setupTitles = new Set(['business setup', 'company details']);
const normalizedTitle = (name: string) => name.trim().toLowerCase();

export interface WorkbookBusinessCatalogPolicy {
  version: 1;
  sheets: string[];
}

export function validWorkbookBusinessCatalogPolicy(
  value: unknown,
): value is WorkbookBusinessCatalogPolicy {
  if (!value || typeof value !== 'object') return false;
  const { version, sheets } = value as Partial<WorkbookBusinessCatalogPolicy>;
  return (
    version === 1 &&
    Array.isArray(sheets) &&
    sheets.length > 0 &&
    sheets.length <= setupTitles.size &&
    sheets.every(
      (name) =>
        typeof name === 'string' && setupTitles.has(normalizedTitle(name)),
    ) &&
    new Set(sheets.map(normalizedTitle)).size === sheets.length
  );
}
const labels = new Map<string, IdentityKey>([
  ['business name', 'organizationName'],
  ['seller business name', 'organizationName'],
  ['business address', 'organizationAddress'],
  ['seller business address', 'organizationAddress'],
]);

function literal(cell: Cell | undefined): string | undefined {
  return cell?.type === 'text' &&
    !cell.formula &&
    typeof cell.value === 'string'
    ? cell.value.trim()
    : undefined;
}

function setupPairs(sheet: Sheet): WorkbookBusinessSuggestion[] | undefined {
  if (
    !setupTitles.has(normalizedTitle(sheet.name)) ||
    sheet.state !== 'visible' ||
    sheet.tables.length ||
    sheet.merges.length ||
    sheet.cells.size > 16
  )
    return;
  const pairs: WorkbookBusinessSuggestion[] = [];
  for (const [row, cells] of sheet.cells.rows()) {
    const entries = [...cells].filter(
      ([, cell]) =>
        cell.formula ||
        (cell.type !== 'empty' && cell.value != null && cell.value !== ''),
    );
    if (!entries.length) continue;
    if (row > 8 || entries.some(([col]) => col > 2)) return;
    const label = literal(cells.get(1))?.toLowerCase();
    if (row === 1 && entries.length === 1 && label && setupTitles.has(label))
      continue;
    const key = label && labels.get(label);
    const value = literal(cells.get(2));
    if (!key || !value || !BUSINESS_SETTING_FIELDS[key].validate(value)) return;
    pairs.push({
      key,
      value,
      sheet: sheet.name,
      cell: address({ row, col: 2 }),
    });
  }
  return pairs.length ? pairs : undefined;
}

/**
 * Only dedicated, wholly recognized worksheets can supply opt-in suggestions.
 * Mixed sheets and ambiguous duplicate labels retain their ordinary source role.
 */
export function projectWorkbookBusinessEvidence(
  book: Workbook,
  allowedSheets?: readonly string[],
): {
  catalogBook: Workbook;
  suggestions: WorkbookBusinessSuggestion[];
  excludedSheets: string[];
} {
  const unchanged = { catalogBook: book, suggestions: [], excludedSheets: [] };
  if (book.sheets.length > 32) return unchanged;
  const metadata = new Set<Sheet>();
  const suggestions: WorkbookBusinessSuggestion[] = [];
  const seen = new Set<IdentityKey>();
  for (const sheet of book.sheets) {
    if (allowedSheets && !allowedSheets.includes(sheet.name)) continue;
    const pairs = setupPairs(sheet);
    if (!pairs) continue;
    for (const pair of pairs) {
      if (seen.has(pair.key)) return unchanged;
      seen.add(pair.key);
      suggestions.push(pair);
    }
    metadata.add(sheet);
  }
  if (!metadata.size || metadata.size === book.sheets.length) return unchanged;
  return {
    catalogBook: {
      ...book,
      sheets: book.sheets.filter((sheet) => !metadata.has(sheet)),
    },
    suggestions,
    excludedSheets: [...metadata].map(({ name }) => name),
  };
}
