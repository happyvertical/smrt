import { createSheet, createWorkbook } from '@happyvertical/spreadsheets';
import { expect, it } from 'vitest';
import { projectWorkbookBusinessEvidence } from './workbook-business-evidence.ts';

function setup(name: string, rows: string[][]) {
  const sheet = createSheet(name);
  for (const [row, values] of rows.entries())
    for (const [col, value] of values.entries())
      sheet.cells.set(row + 1, col + 1, { type: 'text', value });
  return sheet;
}

it('projects literal Unicode seller details together with their exact value cells', () => {
  const seller = setup('Business setup', [
    ['Business setup'],
    ['Seller business name', '山川農園'],
    ['Business address', '京都府京都市'],
  ]);
  const sales = setup('Sales', [['Product'], ['Tomatoes']]);
  const book = createWorkbook([seller, sales]);
  const result = projectWorkbookBusinessEvidence(book);
  expect(result.suggestions).toEqual([
    {
      key: 'organizationName',
      value: '山川農園',
      sheet: 'Business setup',
      cell: 'B2',
    },
    {
      key: 'organizationAddress',
      value: '京都府京都市',
      sheet: 'Business setup',
      cell: 'B3',
    },
  ]);
  expect(result.catalogBook.sheets).toEqual([sales]);
  expect(book.sheets).toEqual([seller, sales]);
});

it.each<[string, string[][]]>([
  ['Sales', [['Seller business name', 'Someone']]],
  ['Company details', [['Buyer business name', 'Someone']]],
  ['Business setup', [['Supplier address', 'Somewhere']]],
  ['Business setup', [['会社名', '山川農園']]],
  ['Business setup', [['Business name', '山川農園', 'third column']]],
  [
    'Business setup',
    [
      ['Business name', '山川農園'],
      ['Tax', '6%'],
    ],
  ],
  [
    'Business setup',
    [
      ['Business name', '山川農園'],
      ['Seller business name', '別農園'],
    ],
  ],
])('leaves %s data untouched when seller context is absent or ambiguous', (name, rows) => {
  const sheet = setup(name, rows);
  const book = createWorkbook([
    sheet,
    setup('Stock', [['Item'], ['Tomatoes']]),
  ]);
  expect(projectWorkbookBusinessEvidence(book)).toEqual({
    catalogBook: book,
    suggestions: [],
    excludedSheets: [],
  });
});

it('rejects duplicates across setup sheets and cached formula values', () => {
  const first = setup('Business setup', [['Business name', 'Owner A']]);
  const second = setup('Company details', [
    ['Seller business name', 'Owner B'],
  ]);
  const stock = setup('Stock', [['Item'], ['Tomatoes']]);
  const duplicate = createWorkbook([first, second, stock]);
  expect(projectWorkbookBusinessEvidence(duplicate)).toEqual({
    catalogBook: duplicate,
    suggestions: [],
    excludedSheets: [],
  });

  first.cells.set('B1', {
    type: 'text',
    value: 'Formula seller',
    formula: {
      text: 'Stock!A1',
      dialect: 'excel-a1',
      references: [],
      functions: [],
    },
  });
  const formula = createWorkbook([first, stock]);
  expect(projectWorkbookBusinessEvidence(formula)).toEqual({
    catalogBook: formula,
    suggestions: [],
    excludedSheets: [],
  });
});

it('limits retained refresh projection to exact approved worksheet names', () => {
  const approved = setup('Business setup', [['Business name', 'New spelling']]);
  const added = setup('Company details', [
    ['Business address', 'Unknown source'],
  ]);
  const sales = setup('Sales', [['Product'], ['Tomatoes']]);
  const book = createWorkbook([approved, added, sales]);
  const result = projectWorkbookBusinessEvidence(book, ['Business setup']);
  expect(result.excludedSheets).toEqual(['Business setup']);
  expect(result.catalogBook.sheets).toEqual([added, sales]);
  expect(result.suggestions).toMatchObject([{ value: 'New spelling' }]);
});
