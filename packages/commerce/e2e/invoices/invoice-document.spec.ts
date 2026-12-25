import { expect, test } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const evidence = process.env.INVOICE_EVIDENCE_DIR;

for (const [paper, width, height] of [['letter', 612, 792], ['a4', 595, 842]] as const) {
  test(`the invoice prints light on ${paper} from a dark app`, async ({ page }) => {
    await page.goto(`/e2e/invoices/index.html?document=invoice&theme=dark&paper=${paper}&lines=40`);
    const sheet = page.locator('[data-smrt-component="InvoiceDocument"]');
    await expect(sheet).toContainText('Less deposit already billed');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.emulateMedia({ media: 'print', colorScheme: 'dark' });
    expect(await sheet.evaluate((node) => { const style = getComputedStyle(node); return [style.color, style.backgroundColor, getComputedStyle(document.documentElement).backgroundColor]; }))
      .toEqual(['rgb(0, 0, 0)', 'rgb(255, 255, 255)', 'rgb(255, 255, 255)']);
    const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true });
    const box = /\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)/u.exec(pdf.toString('latin1'));
    expect(Math.abs(Number(box?.[1]) - width)).toBeLessThan(2);
    expect(Math.abs(Number(box?.[2]) - height)).toBeLessThan(2);
    if (evidence) {
      await mkdir(evidence, { recursive: true });
      await writeFile(join(evidence, `invoice-${paper}.pdf`), pdf);
    }
  });
}

for (const width of [320, 375]) {
  test(`the invoice reads without sideways scrolling at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/e2e/invoices/index.html?document=invoice&lines=4');
    const table = page.getByRole('table');
    await expect(table.getByRole('columnheader')).toHaveText(['Description', 'Quantity', 'Unit price', 'Amount']);
    await expect(table.getByRole('row').nth(1).getByRole('cell')).toHaveText(['Editorial system, part 1', '1', '$12,000.00', '$12,000.00']);
    const layout = await table.evaluate((node) => {
      const scroller = node.parentElement as HTMLElement;
      const lines = (cell: Element) => {
        const range = document.createRange();
        range.selectNodeContents(cell);
        return new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size;
      };
      return {
        page: document.documentElement.scrollWidth <= window.innerWidth,
        table: scroller.scrollWidth <= scroller.clientWidth,
        cells: [...node.querySelectorAll('th, td:not([colspan])')].every((cell) => cell.scrollWidth <= cell.clientWidth),
        headings: [...node.querySelectorAll('th')].map(lines),
        description: (node.querySelector('tbody td') as HTMLElement).offsetWidth / (node as HTMLElement).offsetWidth,
      };
    });
    expect(layout).toEqual({ page: true, table: true, cells: true, headings: [1, 1, 1, 1], description: 1 });
    if (evidence) {
      await mkdir(evidence, { recursive: true });
      await page.screenshot({ path: join(evidence, `invoice-${width}.png`), fullPage: true });
    }
  });
}

test('the seller details form fits a phone', async ({ page }) => {
  await page.goto('/e2e/invoices/index.html?document=form');
  await expect(page.getByLabel('Legal name')).toHaveValue('Northlight Studio Ltd.');
  await expect(page.getByLabel('GST number')).toHaveValue('00000 0000 RT0001');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  if (evidence) {
    await mkdir(evidence, { recursive: true });
    await page.screenshot({ path: join(evidence, 'seller-form.png'), fullPage: true });
  }
});
