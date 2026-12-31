// The package workbook import on the import page: propose, review with the
// plain statement that it is not undone, the two ways past a refused row,
// and Save sending back exactly what was reviewed.
import { mount, tick, unmount } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import {
  endTableAbove,
  leaveRowOut,
  type PackageMapping,
} from '../ui/package-import.ts';
import PackageImport from './PackageImport.svelte';

let component: ReturnType<typeof mount> | undefined;
afterEach(async () => {
  if (component) await unmount(component);
  component = undefined;
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

const mapping: PackageMapping = {
  version: 1,
  tables: [
    { key: 'stock', sheet: 'Stock', headerRow: 1 },
    { key: 'beside', sheet: 'Stock', headerRow: 3 },
    { key: 'other', sheet: 'Other', headerRow: 2 },
  ],
};
const review = {
  fingerprint: 'f1',
  runs: 5,
  undo: 'none',
  repeat: 'same_person',
  tables: [
    {
      key: 'stock',
      sheet: 'Stock',
      headerRow: 1,
      rows: 2,
      total: { heading: 'Quantity', sum: 15 },
      leftOut: [
        { reason: 'total', from: 6, to: 6 },
        { reason: 'named', from: 8, to: 9 },
      ],
      steps: [
        { key: 'a', description: 'Set up a product.', runs: 2, skipped: 0 },
        { key: 'b', description: 'Receive stock.', runs: 1, skipped: 1 },
      ],
    },
  ],
};

const settle = async () => {
  for (let i = 0; i < 6; i++) {
    await Promise.resolve();
    await tick();
  }
};
const button = (text: string) =>
  [...document.querySelectorAll('button')].find((b) =>
    b.textContent?.includes(text),
  ) as HTMLButtonElement;
function chooseFile() {
  const input = document.querySelector('input[type=file]') as HTMLInputElement;
  Object.defineProperty(input, 'files', {
    value: [new File(['x'], 'stock.xlsx')],
  });
  input.dispatchEvent(new Event('change', { bubbles: true }));
}
function answers(replies: Record<string, [number, unknown][]>) {
  const calls: { step: string; form: FormData }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      const step = url.split('/').at(-1) as string;
      calls.push({ step, form: init.body as FormData });
      const [status, body] = replies[step]?.shift() ?? [500, {}];
      return new Response(JSON.stringify(body), { status });
    }),
  );
  return calls;
}

it('changes only the table the refusal names, not one beside it', () => {
  // Both tables of “Stock” lie over row 7; the refusal is about the first.
  expect(leaveRowOut(mapping, 'stock', 7)?.tables).toEqual([
    { key: 'stock', sheet: 'Stock', headerRow: 1, leaveOut: [7] },
    mapping.tables[1],
    mapping.tables[2],
  ]);
  expect(endTableAbove(mapping, 'beside', 7)?.tables).toEqual([
    mapping.tables[0],
    { key: 'beside', sheet: 'Stock', headerRow: 3, lastRow: 6 },
    mapping.tables[2],
  ]);
  const once = leaveRowOut(mapping, 'stock', 7) as PackageMapping;
  expect(leaveRowOut(once, 'stock', 5)?.tables[0].leaveOut).toEqual([5, 7]);
  // A table cannot end on its headings, nor leave them out.
  expect(endTableAbove(mapping, 'stock', 2)).toBeUndefined();
  expect(leaveRowOut(mapping, 'other', 2)).toBeUndefined();
  expect(leaveRowOut(mapping, undefined, 9)).toBeUndefined();
  expect(mapping.tables[0].leaveOut).toBeUndefined();
});

it('shows what will be saved, says it is not undone, and saves what was reviewed', async () => {
  const calls = answers({
    propose: [[200, { mapping, review }]],
    apply: [[200, { status: 'imported', saved: 5 }]],
  });
  component = mount(PackageImport, { target: document.body });
  await tick();
  expect(button('Work out how to read it').disabled).toBe(true);
  chooseFile();
  await tick();
  (document.querySelector('textarea') as HTMLTextAreaElement).value =
    'Opening stock';
  document
    .querySelector('textarea')
    ?.dispatchEvent(new Event('input', { bubbles: true }));
  button('Work out how to read it').click();
  await settle();
  expect(calls[0].step).toBe('propose');
  expect(calls[0].form.get('note')).toBe('Opening stock');
  expect((calls[0].form.get('workbook') as File).name).toBe('stock.xlsx');

  const text = document.body.textContent ?? '';
  for (const phrase of [
    'Worksheet “Stock”, headings on row 1. Rows read: 2.',
    'Quantity adds up to 15.',
    'Set up a product. Number of times: 2.',
    'Receive stock. Number of times: 1. Rows that need none: 1.',
    'Row 6 is left out: it is a total of the rows above.',
    'Rows 8 to 9 are left out: you said to leave it out.',
    'They are not undone automatically',
    'if someone else imports it, some of it may be refused or saved again',
  ])
    expect(text).toContain(phrase);

  button('Save to the app').click();
  await settle();
  expect(calls[1].step).toBe('apply');
  expect(calls[1].form.get('reviewed')).toBe('f1');
  expect(JSON.parse(calls[1].form.get('mapping') as string)).toEqual(mapping);
  expect(document.body.textContent).toContain(
    'Saved. Everything from this workbook is in your app.',
  );
  expect(button('Save to the app')).toBeUndefined();
});

it('offers to end the table or leave the row out when a row is refused', async () => {
  const refusal = {
    error: 'Worksheet “Stock”, row 7: this row has no name.',
    code: 'rows',
    sheet: 'Stock',
    rows: [7],
    table: 'stock',
  };
  const calls = answers({
    propose: [[200, { mapping, refusal }]],
    review: [
      [422, { ...refusal, rows: [4, 9], error: 'Worksheet “Stock”, row 9.' }],
      [200, review],
    ],
    apply: [[422, { error: 'Row 3: no. Nothing was saved.', code: 'refused' }]],
  });
  component = mount(PackageImport, { target: document.body });
  await tick();
  chooseFile();
  await tick();
  button('Work out how to read it').click();
  await settle();
  expect(document.body.textContent).toContain('row 7: this row has no name.');
  expect(button('Save to the app')).toBeUndefined();

  button('Leave row 7 out').click();
  await settle();
  expect(
    JSON.parse(calls[1].form.get('mapping') as string).tables[0].leaveOut,
  ).toEqual([7]);
  // The next refused row keeps what the person already decided.
  expect(document.body.textContent).toContain('Worksheet “Stock”, row 9.');
  button('The table ends above row 9').click();
  await settle();
  expect(JSON.parse(calls[2].form.get('mapping') as string).tables[0]).toEqual({
    key: 'stock',
    sheet: 'Stock',
    headerRow: 1,
    leaveOut: [7],
    lastRow: 8,
  });
  expect(document.body.textContent).toContain('What will be saved');

  // A row the package refuses at Save is shown in its own words.
  button('Save to the app').click();
  await settle();
  expect(document.body.textContent).toContain('Row 3: no. Nothing was saved.');
  expect(button('Save to the app')).toBeUndefined();
});

it('says so when the server cannot be reached', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      throw new Error('offline');
    }),
  );
  component = mount(PackageImport, { target: document.body });
  await tick();
  chooseFile();
  await tick();
  button('Work out how to read it').click();
  await settle();
  expect(document.body.textContent).toContain(
    'The workbook could not be read. Try again.',
  );
});
