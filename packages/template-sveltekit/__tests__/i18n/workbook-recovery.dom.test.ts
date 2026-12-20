import { mount, tick, unmount } from 'svelte';
import { expect, it } from 'vitest';
import WorkbookPage from '../../cookbook-template/src/routes/workbook/+page.svelte';

it('explains counterparty re-upload on the saved workbook page', async () => {
  const target = document.createElement('div');
  const page = mount(WorkbookPage, {
    target,
    props: {
      data: {
        backHref: '/operations',
        refreshHref: '/workbook?proposal=saved&refresh=1',
        catalog: {},
        setupComplete: true,
        saved: {
          canApply: false,
          canReconfirm: false,
          applied: false,
          refreshReason: 'counterparty',
          review: {
            cookbookId: 'stock-market',
            summary: { openingRows: 0, saleLines: 1 },
            dates: [],
            sales: [],
            salesSample: [],
          },
        },
      },
    },
  });
  try {
    await tick();
    expect(target.textContent).toContain(
      'Upload the original workbook again to verify its counterparty cells.',
    );
    expect(target.textContent).not.toContain('The cookbook or its permissions changed');
    expect(target.textContent).toContain('Upload original workbook');
    expect(
      Array.from(target.querySelectorAll('a')).map((link) => link.getAttribute('href')),
    ).toContain('/workbook?proposal=saved&refresh=1');
  } finally {
    await unmount(page);
  }
});

it('shows the verified native receipt and source rows after the approved import', async () => {
  const target = document.createElement('div');
  const page = mount(WorkbookPage, {
    target,
    props: {
      data: {
        backHref: '/operations',
        setupComplete: true,
        canOpenRecords: true,
        designed: true,
        saved: {
          filename: 'example.xlsx',
          applied: true,
          review: {
            summary: { openingRows: 1, saleLines: 2 },
            opening: [{ location: 'Warehouse', unit: 'each', quantity: 14 }],
            stockSample: [{ row: 2, product: 'Box', location: 'Warehouse', unit: 'each', quantity: 14 }],
            dates: ['2026-01-01', '2026-01-02'],
            sales: [{ currency: 'CAD', saleCount: 1, amountMinor: 2175 }],
            salesSample: [{ row: 3, product: 'Box', date: '2026-01-01', quantity: 2, unit: 'each', currency: 'CAD', amountMinor: 2175 }],
          },
          receipt: {
            verified: true,
            products: 1,
            openings: 1,
            sales: 1,
            salesRows: 2,
            salesTotals: [{ currency: 'CAD', amountMinor: 2175 }],
          },
        },
      },
    },
  });
  try {
    await tick();
    expect(target.textContent).toContain('Workbook imported');
    expect(target.textContent).toContain('The receipt counts and sales totals match the approved preview.');
    expect(target.textContent).toContain('Opening movements recorded: 1');
    expect(target.textContent).toContain('1 sales recorded from 2 source rows.');
    expect(target.querySelectorAll('tbody tr')).toHaveLength(2);
    expect(target.querySelector('[aria-valuemin="0"]')?.getAttribute('aria-valuenow')).toBe('100');
  } finally {
    await unmount(page);
  }
});
