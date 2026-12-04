import { flushSync, mount, tick, unmount } from 'svelte';
import { expect, it, vi } from 'vitest';
import { messageCatalog } from '../catalog.js';
import Harness from './BusinessReviewHarness.svelte';

const key =
  'expenses.expense_workflow_preview.example_server_rejection_a_receipt_is_required_by_this_applicatio';
const switchLocale = async () => {
  document.querySelector<HTMLButtonElement>('[data-switch]')?.click();
  await tick();
};
it('re-renders owned expense rejection through en/es/en without losing draft or request values', async () => {
  const app = mount(Harness, { target: document.body });
  try {
    flushSync();
    const input = document.querySelector<HTMLTextAreaElement>(
      'textarea[name="description"]',
    );
    expect(input).toBeTruthy();
    if (input) input.value = 'Caller draft / raw_KEY';
    document
      .querySelector('form')
      ?.dispatchEvent(
        new SubmitEvent('submit', { bubbles: true, cancelable: true }),
      );
    await tick();
    for (const locale of ['en', 'es', 'en']) {
      expect(document.querySelector('[role="alert"]')?.textContent).toBe(
        messageCatalog.messages.find(
          (m) => m.locale === locale && m.key === key,
        )?.template,
      );
      expect(
        document.querySelector<HTMLTextAreaElement>(
          'textarea[name="description"]',
        )?.value,
      ).toBe('Caller draft / raw_KEY');
      expect(
        document.querySelector<HTMLInputElement>('input[name="requestId"]')
          ?.value,
      ).toBe('demo-expense-request');
      await switchLocale();
    }
  } finally {
    await unmount(app);
    document.body.innerHTML = '';
  }
});
it.each([
  'Caller custom rejection / raw_KEY',
  key,
])('keeps host-returned form text literal: %s', async (hostMessage) => {
  const app = mount(Harness, { target: document.body, props: { hostMessage } });
  try {
    flushSync();
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      hostMessage,
    );
    await switchLocale();
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      hostMessage,
    );
  } finally {
    await unmount(app);
    document.body.innerHTML = '';
  }
});

const payerCases = [
  {
    paidBy: 'third-party',
    captions: ['Third-party', 'Tercero', 'Third-party'],
    optionValues: ['third-party', 'company', 'person'],
  },
  {
    paidBy: 'expenses.fields.Expense.paidBy.values.third-party.label',
    captions: Array(3).fill(
      'expenses.fields.Expense.paidBy.values.third-party.label',
    ),
    optionValues: [
      'expenses.fields.Expense.paidBy.values.third-party.label',
      'company',
      'person',
    ],
  },
  {
    paidBy: 'company',
    captions: ['Company', 'Empresa', 'Company'],
    optionValues: ['company', 'person'],
  },
];

it.each(
  payerCases,
)('renders and posts the exact retained payer $paidBy', async ({
  paidBy,
  captions,
  optionValues,
}) => {
  const onPayload = vi.fn<(payload: FormData) => void>();
  const app = mount(Harness, {
    target: document.body,
    props: { paidBy, onPayload },
  });
  try {
    flushSync();
    const form = query<HTMLFormElement>('form');
    const payer = query<HTMLSelectElement>('select[name="payer"]');
    const submit = query<HTMLButtonElement>('button[name="intent"]');
    expect(form.getAttribute('action')).toBe('?/save');
    expect(form.getAttribute('method')).toBe('post');
    for (const caption of captions) {
      expect(payer.selectedOptions[0]?.textContent).toBe(caption);
      expect(Array.from(payer.options, (option) => option.value)).toEqual(
        optionValues,
      );
      expect(form.requestSubmit(submit)).toBeUndefined();
      const data = onPayload.mock.lastCall?.[0];
      expect(data?.getAll('payer')).toEqual([paidBy]);
      expect(data?.has('paidBy')).toBe(false);
      expect(data?.has('paidByName')).toBe(false);
      expect(data?.get('requestId')).toBe('caller-expense-request');
      expect(data?.get('intent')).toBe('save');
      await switchLocale();
    }
    expect(onPayload).toHaveBeenCalledTimes(3);
  } finally {
    await unmount(app);
    document.body.innerHTML = '';
  }
});

it('can render an English retained payer without a package snapshot', async () => {
  const app = mount(Harness, {
    target: document.body,
    props: { paidBy: 'third-party', withCatalog: false },
  });
  try {
    flushSync();
    expect(
      query<HTMLSelectElement>('select[name="payer"]').selectedOptions[0]
        ?.textContent,
    ).toBe('Third-party');
  } finally {
    await unmount(app);
    document.body.innerHTML = '';
  }
});

const enReview = {
  locale: 'en',
  status: 'Unreviewed',
  duplicateLabel: 'Possible matching expense',
  duplicateReason:
    'The server found matching receipt evidence. A reviewer must decide.',
  historyLabel: 'Description corrected',
  historyDetail: 'Caller-provided correction history',
};
const esReview = {
  locale: 'es',
  status: 'Sin revisar',
  duplicateLabel: 'Posible gasto coincidente',
  duplicateReason:
    'El servidor encontró pruebas de que los recibos coinciden. La persona encargada de la revisión debe decidir.',
  historyLabel: 'Descripción corregida',
  historyDetail: 'Historial de correcciones proporcionado por la aplicación',
};

function query<T extends Element>(
  selector: string,
  root: ParentNode = document,
) {
  const match = root.querySelector<T>(selector);
  if (!match) throw new Error(`Missing required element: ${selector}`);
  return match;
}

it('localizes preview-owned review copy without changing expense data or enabling decisions', async () => {
  const app = mount(Harness, { target: document.body });
  try {
    flushSync();
    const list = query('[data-smrt-component="ExpenseList"]');
    const queue = query('[data-smrt-component="ExpenseReviewQueue"]');
    const panel = query('[data-smrt-component="ExpenseReviewPanel"]');
    const listRow = query('[data-smrt-part="row"]', list);
    const queueRow = query('[data-smrt-part="row"]', queue);
    const duplicate = query('ul li', panel);
    const history = query('ol li', panel);
    const expenseForm = query<HTMLFormElement>(
      '[data-smrt-component="ExpenseForm"] form',
    );
    const receiptForm = query<HTMLFormElement>(
      '[data-smrt-component="ExpenseReceiptCapture"] form',
    );

    for (const copy of [enReview, esReview, enReview]) {
      for (const section of [list, queue, panel]) {
        expect(section.textContent).toContain(copy.status);
        expect(section.textContent).toContain('Supplier materials');
        expect(section.textContent).toContain('2026-10-03');
        const amount = new Intl.NumberFormat(copy.locale, {
          style: 'currency',
          currency: 'CAD',
        }).format(125);
        expect(
          query(
            '[data-smrt-component="CurrencyDisplay"]',
            section,
          ).textContent?.trim(),
        ).toBe(amount);
      }
      expect(query('strong', duplicate).textContent).toBe(copy.duplicateLabel);
      expect(query('p', duplicate).textContent).toBe(copy.duplicateReason);
      expect(query('strong', history).textContent).toBe(copy.historyLabel);
      expect(query('p', history).textContent).toBe(copy.historyDetail);
      expect(panel.textContent).toContain('Receipt.pdf');
      expect(query('[data-smrt-part="row"]', list)).toBe(listRow);
      expect(query('[data-smrt-part="row"]', queue)).toBe(queueRow);
      expect(query('ul li', panel)).toBe(duplicate);
      expect(query('ol li', panel)).toBe(history);
      expect(queue.querySelector('form')).toBeNull();
      expect(panel.querySelector('button[type="submit"]')).toBeNull();

      const expense = new FormData(expenseForm);
      expect(expense.get('description')).toBe('Supplier materials');
      expect(expense.get('amount')).toBe('125.00');
      expect(expense.get('currency')).toBe('CAD');
      expect(expense.get('costObjectType')).toBe('@example/jobs:Job');
      expect(expense.get('costObjectId')).toBe('job-a');
      expect(expense.get('requestId')).toBe('demo-expense-request');

      const receipt = new FormData(receiptForm);
      expect(receipt.get('expenseId')).toBe('expense-a');
      expect(receipt.get('requestId')).toBe('demo-receipt-request');
      const event = new SubmitEvent('submit', {
        bubbles: true,
        cancelable: true,
      });
      expect(receiptForm.dispatchEvent(event)).toBe(false);
      await switchLocale();
    }
  } finally {
    await unmount(app);
    document.body.innerHTML = '';
  }
});
