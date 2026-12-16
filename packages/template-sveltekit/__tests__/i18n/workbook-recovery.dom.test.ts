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
