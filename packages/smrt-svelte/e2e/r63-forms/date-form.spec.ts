import { expect, type Page, test } from '@playwright/test';

const date = '2026-12-04';
const timestamp = '2026-12-04T13:42:17.123';

function formEntries(page: Page, id: string) {
  return page.evaluate((formId) => {
    const form = document.getElementById(formId);
    if (!(form instanceof HTMLFormElement))
      throw new Error('Missing native form');
    return [...new FormData(form).entries()];
  }, id);
}

test('posts the canonical date and full precision exactly once across locale and mode changes', async ({
  page,
}) => {
  await page.goto('/r63-forms/');
  const dateInput = page.getByRole('textbox', { name: 'Calendar date' });
  const expected = [
    ['date', date],
    ['stamp', timestamp],
    ['optional', ''],
  ];
  const firstCaption = await dateInput.inputValue();
  expect(firstCaption).not.toBe(date);
  await expect(dateInput).toHaveAttribute('readonly');
  expect(await dateInput.evaluate((el: HTMLInputElement) => el.form?.id)).toBe(
    'date-contract',
  );

  expect.soft(await formEntries(page, 'date-contract')).toEqual(expected);
  expect
    .soft(await formEntries(page, 'other-form'))
    .toEqual([['other-date', '2026-12-01']]);

  const inspect = page.getByRole('button', { name: 'Inspect date control' });
  await inspect.click();
  await expect(page.getByLabel('Control state')).toHaveText(
    '{"disabled":false,"readonly":true}',
  );

  const submit = page.getByRole('button', { name: 'Submit rich form' });
  await submit.click();
  const expectedRich = {
    date,
    stamp: timestamp,
    optional: '',
    'disabled-date': '2026-12-03',
    'fieldset-date': '2026-12-02',
  };
  expect(
    JSON.parse(
      (await page.getByLabel('Rich submitted values').textContent()) ?? '',
    ),
  ).toEqual(expectedRich);

  const switchLocale = page.getByRole('button', {
    name: 'Switch fixture locale',
  });
  await switchLocale.click();
  await expect(dateInput).not.toHaveValue(firstCaption);
  expect.soft(await formEntries(page, 'date-contract')).toEqual(expected);
  await submit.click();
  expect(
    JSON.parse(
      (await page.getByLabel('Rich submitted values').textContent()) ?? '',
    ),
  ).toEqual(expectedRich);
  await switchLocale.click();
  await expect(dateInput).toHaveValue(firstCaption);
  expect.soft(await formEntries(page, 'date-contract')).toEqual(expected);
  await expect(page.getByLabel('Date change callbacks')).toHaveText('[]');

  await page.getByRole('button', { name: 'Use native picker' }).click();
  const picker = page.getByLabel('Calendar date');
  await expect(picker).toHaveAttribute('type', 'date');
  await inspect.click();
  await expect(page.getByLabel('Control state')).toHaveText(
    '{"disabled":false,"readonly":false}',
  );
  expect(await formEntries(page, 'date-contract')).toEqual(expected);

  await picker.fill('2026-12-09');
  await expect(page.getByLabel('Bound date')).toHaveText('2026-12-09');
  await expect(page.getByLabel('Date change callbacks')).toHaveText(
    '["2026-12-09"]',
  );
  expect(await formEntries(page, 'date-contract')).toEqual([
    ['date', '2026-12-09'],
    ['stamp', timestamp],
    ['optional', ''],
  ]);
});
