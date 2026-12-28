import { cleanup, render, screen, waitFor } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DocumentLines } from '../src/document-lines.js';
import { PaymentMethod } from '../src/types/index.js';
import Panel from '../src/svelte/components/DocumentLinesPanel.svelte';

const loaves = {
  id: 'line-1',
  description: 'Loaves',
  quantity: 5,
  unitPrice: 1775,
  amountMinor: 8875,
};
const draft: DocumentLines = {
  editable: true,
  status: 'draft',
  currency: 'AUD',
  totalMinor: 0,
  paidMinor: 0,
  owedMinor: 0,
  revision: 'first',
  lines: [],
};
const sent: DocumentLines = {
  ...draft,
  editable: false,
  status: 'partial',
  totalMinor: 8875,
  paidMinor: 3000,
  owedMinor: 5875,
  lines: [loaves],
};
const show = (lines: DocumentLines, action = vi.fn()) => {
  const run = vi.fn(async (_id: string, name: string, options?: unknown) =>
    name === 'documentLines' ? lines : action(name, options),
  );
  const onchanged = vi.fn();
  render(Panel, {
    record: { id: 'doc-1', status: lines.status },
    source: { action: run },
    onchanged,
  });
  return { action, onchanged };
};

describe('DocumentLinesPanel', () => {
  afterEach(cleanup);

  it('adds a line and saves it in minor units', async () => {
    const saved = { ...draft, totalMinor: 8875, lines: [loaves] };
    const { action, onchanged } = show(
      draft,
      vi.fn(() => saved),
    );
    await userEvent.click(
      await screen.findByRole('button', { name: 'Add line' }),
    );
    await userEvent.type(screen.getByLabelText('Description'), 'Loaves');
    await userEvent.clear(screen.getByLabelText('Quantity'));
    await userEvent.type(screen.getByLabelText('Quantity'), '5');
    await userEvent.type(screen.getByLabelText('Price each (AUD)'), '17.75');
    await userEvent.click(screen.getByRole('button', { name: 'Save lines' }));
    await waitFor(() => expect(onchanged).toHaveBeenCalled());
    expect(action).toHaveBeenCalledExactlyOnceWith('setDocumentLines', {
      lines: [{ description: 'Loaves', quantity: 5, unitPrice: 1775 }],
      revision: 'first',
    });
    expect(
      await screen.findByRole('button', { name: 'Mark as sent' }),
    ).toBeEnabled();
  });

  it('keeps a line typed while the page reloads', async () => {
    const reloads: Array<(lines: DocumentLines) => void> = [];
    const action = vi.fn(
      () => new Promise<DocumentLines>((resolve) => reloads.push(resolve)),
    );
    const { rerender } = render(Panel, {
      record: { id: 'doc-1', status: 'draft', currency: 'AUD' },
      source: { action },
    });
    reloads[0](draft);
    const add = await screen.findByRole('button', { name: 'Add line' });
    await rerender({
      record: { id: 'doc-1', status: 'draft', currency: 'JPY' },
      source: { action },
    });
    await waitFor(() => expect(reloads).toHaveLength(2));
    await userEvent.click(add);
    await userEvent.type(screen.getByLabelText('Description'), 'Rolls');
    reloads[1]({ ...draft, currency: 'JPY' });
    await new Promise((resolve) => setTimeout(resolve));
    expect(screen.getByLabelText('Description')).toHaveValue('Rolls');
  });

  it('says which line is wrong and sends nothing', async () => {
    const { action } = show(draft);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Add line' }),
    );
    await userEvent.type(screen.getByLabelText('Description'), 'Loaves');
    await userEvent.type(screen.getByLabelText('Price each (AUD)'), 'lots');
    await userEvent.click(screen.getByRole('button', { name: 'Save lines' }));
    expect(
      await screen.findByText('Line 1: enter a price, such as 12.50.'),
    ).toBeVisible();
    expect(action).not.toHaveBeenCalled();
  });

  it('shows what is owed and records a part payment', async () => {
    const { action } = show(sent);
    const amount = await screen.findByLabelText('Amount received (AUD)');
    expect(amount).toHaveValue('58.75');
    expect(screen.getByText('Still owed')).toBeVisible();
    await userEvent.clear(amount);
    await userEvent.type(amount, '20');
    await userEvent.click(
      screen.getByRole('button', { name: 'Record payment' }),
    );
    expect(await screen.findByText('Payment recorded.')).toBeVisible();
    expect(action).toHaveBeenCalledExactlyOnceWith('recordPayment', {
      operationId: expect.any(String),
      amountMinor: 2000,
      method: 'bank_transfer',
      reference: '',
    });
  });

  it('offers every way to pay', async () => {
    show(sent);
    const choices = await screen.findByLabelText('How it was paid');
    expect(
      [...choices.querySelectorAll('option')].map((option) => option.value),
    ).toEqual(expect.arrayContaining(Object.values(PaymentMethod)));
  });

  it('keeps the request id when trying again, and shows the reason', async () => {
    const refusal = Object.assign(new Error('internal'), {
      publicMessage: 'This is more than is still owed on the invoice.',
    });
    const { action } = show(
      sent,
      vi.fn(() => Promise.reject(refusal)),
    );
    const save = await screen.findByRole('button', { name: 'Record payment' });
    await userEvent.click(save);
    expect(await screen.findByText(refusal.publicMessage)).toBeVisible();
    await userEvent.click(save);
    await waitFor(() => expect(action).toHaveBeenCalledTimes(2));
    const ids = action.mock.calls.map(([, options]) => options.operationId);
    expect(ids[0]).toBe(ids[1]);
  });

  it('offers no payment or sending on an estimate', async () => {
    show({
      editable: true,
      status: 'draft',
      currency: 'AUD',
      totalMinor: 8875,
      revision: 'first',
      lines: [loaves],
    });
    expect(await screen.findByLabelText('Description')).toHaveValue('Loaves');
    expect(screen.queryByRole('button', { name: 'Mark as sent' })).toBeNull();
    expect(screen.queryByText('Still owed')).toBeNull();
  });

  const invoice = (id: string): DocumentLines => ({
    ...draft,
    revision: id,
    totalMinor: 8875,
    owedMinor: 8875,
    lines: [{ ...loaves, id: `line-${id}`, description: `Loaves ${id}` }],
  });

  it('starts again on another record, with nothing typed for the first', async () => {
    const calls: unknown[][] = [];
    const action = vi.fn(async (id: string, name: string, options?: unknown) => {
      if (name !== 'documentLines') calls.push([id, name, options]);
      return invoice(id);
    });
    const { rerender } = render(Panel, {
      record: { id: 'one', status: 'draft' },
      source: { action },
    });
    const first = await screen.findByLabelText('Description');
    await userEvent.type(first, ' and rolls');
    await rerender({ record: { id: 'two', status: 'draft' } });
    await waitFor(() =>
      expect(screen.getByLabelText('Description')).toHaveValue('Loaves two'),
    );
    await userEvent.type(screen.getByLabelText('Description'), '!');
    await userEvent.click(screen.getByRole('button', { name: 'Save lines' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toEqual([
      'two',
      'setDocumentLines',
      {
        lines: [expect.objectContaining({ description: 'Loaves two!' })],
        revision: 'two',
      },
    ]);
  });

  it('leaves the next record alone when an action on the last one ends', async () => {
    let finish = (_lines: DocumentLines) => {};
    const action = vi.fn((id: string, name: string) =>
      name === 'setDocumentLines'
        ? new Promise<DocumentLines>((resolve) => {
            finish = resolve;
          })
        : Promise.resolve(invoice(id)),
    );
    const { rerender } = render(Panel, {
      record: { id: 'one', status: 'draft' },
      source: { action },
    });
    await userEvent.type(await screen.findByLabelText('Description'), '!');
    await userEvent.click(screen.getByRole('button', { name: 'Save lines' }));
    await rerender({ record: { id: 'two', status: 'draft' } });
    await waitFor(() =>
      expect(screen.getByLabelText('Description')).toHaveValue('Loaves two'),
    );
    expect(screen.getByRole('button', { name: 'Mark as sent' })).toBeEnabled();
    finish(invoice('one'));
    await new Promise((resolve) => setTimeout(resolve));
    expect(screen.getByLabelText('Description')).toHaveValue('Loaves two');
  });

  it('marks the record it was asked about when a payment ends late', async () => {
    let finish = () => {};
    const action = vi.fn((id: string, name: string) =>
      name === 'recordPayment'
        ? new Promise<void>((resolve) => {
            finish = resolve;
          })
        : Promise.resolve({ ...sent, revision: id }),
    );
    const { rerender } = render(Panel, {
      record: { id: 'one', status: 'sent' },
      source: { action },
    });
    await userEvent.click(
      await screen.findByRole('button', { name: 'Record payment' }),
    );
    await rerender({ record: { id: 'two', status: 'sent' } });
    finish();
    await new Promise((resolve) => setTimeout(resolve));
    expect(screen.queryByText('Payment recorded.')).toBeNull();
  });

  it('tells the page when a payment ends after the panel is gone', async () => {
    let finish = () => {};
    const action = vi.fn((_id: string, name: string) =>
      name === 'recordPayment'
        ? new Promise<void>((resolve) => {
            finish = resolve;
          })
        : Promise.resolve(sent),
    );
    const onchanged = vi.fn();
    const { unmount } = render(Panel, {
      record: { id: 'one', status: 'sent' },
      source: { action },
      onchanged,
    });
    await userEvent.click(
      await screen.findByRole('button', { name: 'Record payment' }),
    );
    unmount();
    action.mockClear();
    finish();
    await waitFor(() => expect(onchanged).toHaveBeenCalledOnce());
    expect(action).not.toHaveBeenCalled();
  });

  it('keeps the newest answer when an older one arrives after it', async () => {
    const answers: Array<(lines: DocumentLines) => void> = [];
    const action = vi.fn(
      () => new Promise<DocumentLines>((resolve) => answers.push(resolve)),
    );
    const { rerender } = render(Panel, {
      record: { id: 'one', status: 'sent' },
      source: { action },
    });
    await rerender({ record: { id: 'one', status: 'partial' } });
    await waitFor(() => expect(answers).toHaveLength(2));
    answers[1](sent);
    expect(await screen.findByLabelText('Amount received (AUD)')).toHaveValue(
      '58.75',
    );
    answers[0]({ ...sent, owedMinor: 8875 });
    await new Promise((resolve) => setTimeout(resolve));
    expect(screen.getByLabelText('Amount received (AUD)')).toHaveValue('58.75');
  });

  it('offers to send, not to pay, a draft whose lines are fixed', async () => {
    const { action } = show({ ...sent, status: 'draft', paidMinor: 0 });
    const send = await screen.findByRole('button', { name: 'Mark as sent' });
    expect(screen.queryByRole('button', { name: 'Record payment' })).toBeNull();
    await userEvent.click(send);
    await waitFor(() =>
      expect(action).toHaveBeenCalledExactlyOnceWith('recordSent', undefined),
    );
  });

  it('shows what is held back beside what is owed', async () => {
    show({ ...sent, paidMinor: 8000, owedMinor: 0, heldMinor: 875 });
    expect(await screen.findByText('Held back')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Record payment' })).toBeNull();
  });

  it('says the payment was recorded even when the page cannot refresh', async () => {
    const action = vi.fn(async () => sent);
    render(Panel, {
      record: { id: 'one', status: 'sent' },
      source: { action },
      onchanged: () => Promise.reject(new Error('offline')),
    });
    await userEvent.click(
      await screen.findByRole('button', { name: 'Record payment' }),
    );
    expect(await screen.findByText('Payment recorded.')).toBeVisible();
    await new Promise((resolve) => setTimeout(resolve));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says the payment was recorded even when the lines cannot be read again', async () => {
    let paid = false;
    const action = vi.fn(async (_id: string, name: string) => {
      if (name === 'recordPayment') paid = true;
      else if (paid) throw new Error('offline');
      return sent;
    });
    render(Panel, { record: { id: 'one', status: 'sent' }, source: { action } });
    await userEvent.click(
      await screen.findByRole('button', { name: 'Record payment' }),
    );
    expect(await screen.findByText('Payment recorded.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeVisible();
  });
});
