import { expectNoA11yViolations } from '@happyvertical/smrt-ui/test-support/a11y';
import {
  createDefinitionFetchers,
  SmrtWebRequestError,
} from '@happyvertical/smrt-web';
import { render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import EditForm from '../EditForm.svelte';
import { taskDefinition, taskPolicy, taskRows } from './fixtures.js';
import { orderRecord, orders } from './shop-fixtures.js';

describe('EditForm', () => {
  it('create: prefills policy defaults and submits wire values for the displayed fields', async () => {
    const onsubmit = vi.fn().mockResolvedValue(undefined);
    render(EditForm, {
      props: { definition: taskDefinition, policy: taskPolicy, onsubmit },
    });
    expect(
      screen.getByRole('heading', { level: 1, name: 'New task' }),
    ).toBeInTheDocument();
    // policy label and help
    expect(screen.getByLabelText(/Task name/)).toBeInTheDocument();
    expect(screen.getByText('What needs doing')).toBeInTheDocument();
    // policy default (5) beats the manifest default (3)
    expect(screen.getByLabelText('Priority')).toHaveValue(5);
    // omitted / hidden fields are not rendered
    expect(screen.queryByLabelText(/secret/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/reference/i)).not.toBeInTheDocument();

    await userEvent.type(screen.getByLabelText(/Task name/), 'Plan launch');
    await userEvent.type(screen.getByLabelText(/Budget/), '19.99');
    await userEvent.click(screen.getByRole('checkbox', { name: 'Done' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));

    await vi.waitFor(() => expect(onsubmit).toHaveBeenCalledOnce());
    const [values, context] = onsubmit.mock.calls[0];
    expect(context).toEqual({ isNew: true });
    expect(values).toMatchObject({
      title: 'Plan launch',
      budget: 1999,
      priority: 5,
      done: true,
      dueAt: null,
    });
    // A blank nobody filled is left to the model's own starting value.
    expect(Object.keys(values)).not.toContain('ownerId');
    expect(Object.keys(values)).not.toContain('secretToken');
    expect(Object.keys(values)).not.toContain('id');
  });

  // An order as the server describes it: totals and bookkeeping are refused.
  const protectedOrders = {
    ...orders,
    fields: {
      ...orders.fields,
      moneyAuthority: { type: 'text' as const, readonly: true },
      totalAmount: { ...orders.fields.totalAmount, readonly: true },
    },
  };

  it('create: shows a calculated total, and never offers or sends a refused field or a blank status (#6497)', async () => {
    const onsubmit = vi.fn().mockResolvedValue(undefined);
    render(EditForm, { props: { definition: protectedOrders, onsubmit } });
    expect(screen.queryByLabelText(/Money authority/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Status/)).not.toBeInTheDocument();
    expect(
      screen.getByRole('textbox', { name: /Total amount/ }),
    ).toHaveAttribute('readonly');
    await userEvent.type(screen.getByLabelText('Number'), 'W-1');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await vi.waitFor(() => expect(onsubmit).toHaveBeenCalledOnce());
    const [values] = onsubmit.mock.calls[0];
    expect(values.number).toBe('W-1');
    for (const name of ['moneyAuthority', 'totalAmount', 'status', 'notes'])
      expect(values).not.toHaveProperty(name);
  });

  it('edit: will not empty a set status (#6497)', async () => {
    const onsubmit = vi.fn();
    render(EditForm, {
      props: { definition: protectedOrders, record: orderRecord, onsubmit },
    });
    await userEvent.selectOptions(screen.getByLabelText(/Status/), '');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(
      await screen.findByText('This field is required.'),
    ).toBeInTheDocument();
    expect(onsubmit).not.toHaveBeenCalled();
    expect(screen.getByLabelText(/Status/)).toHaveFocus();
  });

  it('shows a failed save beside the Save button (#6497)', async () => {
    render(EditForm, {
      props: {
        definition: orders,
        record: orderRecord,
        onsubmit: vi
          .fn()
          .mockRejectedValue(
            new SmrtWebRequestError(
              'Conflict',
              undefined,
              409,
              'FROZEN_DOCUMENT',
              undefined,
              'This is not a draft.',
            ),
          ),
      },
    });
    const save = screen.getByRole('button', { name: 'Save' });
    await userEvent.click(save);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('This is not a draft.');
    const last = screen.getAllByRole('textbox').at(-1) as HTMLElement;
    expect(
      last.compareDocumentPosition(alert) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      alert.compareDocumentPosition(save) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('blocks submit and reports required and malformed values', async () => {
    const onsubmit = vi.fn();
    render(EditForm, {
      props: { definition: taskDefinition, policy: taskPolicy, onsubmit },
    });
    await userEvent.type(screen.getByLabelText(/Budget/), '1.234');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(onsubmit).not.toHaveBeenCalled();
    expect(
      await screen.findByText('This field is required.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Enter an amount such as 12.50.'),
    ).toBeInTheDocument();
  });

  it('keeps advanced fields behind a disclosure that opens on a problem', async () => {
    const onsubmit = vi.fn();
    const { container } = render(EditForm, {
      props: {
        definition: taskDefinition,
        policy: taskPolicy,
        record: { ...taskRows[0], payload: { a: 1 } },
        onsubmit,
      },
    });
    const details = container.querySelector('details') as HTMLDetailsElement;
    expect(details.open).toBe(false);
    expect(
      screen.getByRole('heading', { level: 1, name: 'Edit task' }),
    ).toBeInTheDocument();

    details.open = true;
    details.dispatchEvent(new Event('toggle'));
    const json = await screen.findByLabelText('Payload');
    await userEvent.clear(json);
    await userEvent.type(json, 'not json');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Enter valid JSON.')).toBeInTheDocument();
    expect(onsubmit).not.toHaveBeenCalled();
  });

  it('edit: prefills the record and attaches server field errors', async () => {
    const onsubmit = vi
      .fn()
      .mockResolvedValue({ fieldErrors: { title: 'Already taken' } });
    render(EditForm, {
      props: {
        definition: taskDefinition,
        policy: taskPolicy,
        record: taskRows[0],
        onsubmit,
      },
    });
    expect(screen.getByLabelText(/Task name/)).toHaveValue('Write docs');
    expect(screen.getByLabelText(/Budget/)).toHaveValue('1250.50');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Already taken')).toBeInTheDocument();
    expect(onsubmit.mock.calls[0][1]).toEqual({ isNew: false });
  });

  it('edit: saving another field keeps the datetime seconds and milliseconds', async () => {
    const onsubmit = vi.fn().mockResolvedValue(undefined);
    render(EditForm, {
      props: {
        definition: taskDefinition,
        policy: taskPolicy,
        record: { ...taskRows[0], dueAt: '2026-10-09T12:30:45.123Z' },
        onsubmit,
      },
    });
    const title = screen.getByLabelText(/Task name/);
    await userEvent.clear(title);
    await userEvent.type(title, 'Renamed');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await vi.waitFor(() => expect(onsubmit).toHaveBeenCalledOnce());
    expect(onsubmit.mock.calls[0][0]).toMatchObject({
      title: 'Renamed',
      dueAt: '2026-10-09T12:30:45.123Z',
    });
  });

  it('shows a form-level error when the host throws', async () => {
    const onsubmit = vi.fn().mockRejectedValue(new Error('boom'));
    render(EditForm, {
      props: {
        definition: taskDefinition,
        policy: taskPolicy,
        record: taskRows[0],
        onsubmit,
      },
    });
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(
      await screen.findByText('Could not save your changes.'),
    ).toBeInTheDocument();
  });

  it.each([
    {
      status: 422,
      payload: {
        error: {
          code: 'invalid_name',
          message: 'Enter a name for this member',
          status: 422,
        },
      },
      visible: 'Enter a name for this member',
    },
    {
      status: 500,
      payload: {
        error: 'private database detail',
        requestId: 'f62aa6e4-e74b-441f-8c30-96f83b88c1d1',
      },
      visible:
        'Could not save your changes. Reference: f62aa6e4-e74b-441f-8c30-96f83b88c1d1.',
    },
  ])('shows the safe message or reference from a real HTTP failure ($status)', async ({
    status,
    payload,
    visible,
  }) => {
    const fetchers = createDefinitionFetchers(
      { name: 'members', endpoint: '/members' },
      '/api',
      (async () => Response.json(payload, { status })) as typeof fetch,
    );
    render(EditForm, {
      props: {
        definition: taskDefinition,
        policy: taskPolicy,
        record: taskRows[0],
        onsubmit: (values) => fetchers.create(values).then(() => undefined),
      },
    });
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(visible)).toBeInTheDocument();
    expect(screen.queryByText(/private database/)).not.toBeInTheDocument();
  });

  it('cancels', async () => {
    const oncancel = vi.fn();
    render(EditForm, {
      props: {
        definition: taskDefinition,
        policy: taskPolicy,
        onsubmit: vi.fn(),
        oncancel,
      },
    });
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(oncancel).toHaveBeenCalledOnce();
  });

  it('is axe-clean', async () => {
    const { container } = render(EditForm, {
      props: {
        definition: taskDefinition,
        policy: taskPolicy,
        record: taskRows[0],
        onsubmit: vi.fn(),
      },
    });
    await expectNoA11yViolations(container);
  });

  it('edits an enum as a select and keeps derived totals read-only and out of the payload', async () => {
    const onsubmit = vi.fn();
    const { container } = render(EditForm, {
      props: {
        definition: orders,
        record: orderRecord,
        fields: ['number', 'status', 'subtotal', 'totalAmount'],
        derivedFields: ['subtotal', 'totalAmount'],
        onsubmit,
      },
    });
    const status = screen.getByRole('combobox', { name: /Status/ });
    expect(status).toHaveValue('sent');
    expect(
      [...(status as HTMLSelectElement).options].map((o) => o.textContent),
    ).toEqual(['Not set', 'Draft', 'Sent', 'Paid', 'Cancelled']);
    await userEvent.selectOptions(status, 'paid');
    const total = screen.getByLabelText(/Total amount/);
    expect(total).toHaveAttribute('readonly');
    expect(total).toHaveValue(
      new Intl.NumberFormat(undefined, {
        style: 'currency',
        currency: 'USD',
      }).format(5134.5),
    );
    expect(screen.getAllByText('Worked out from the line items.')).toHaveLength(
      2,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(onsubmit).toHaveBeenCalledWith(
      { number: 'GRA-3159', status: 'paid' },
      { isNew: false },
    );
    await expectNoA11yViolations(container);
  });
});

it('never renders an empty form when every field is read-only or hidden', async () => {
  render(EditForm, {
    definition: {
      ...taskDefinition,
      fields: { displayLabel: { type: 'text', readonly: true } },
    },
    onsubmit: vi.fn(),
  });
  expect(
    screen.getByText('No editable fields are available for this record.'),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: 'Save', exact: true }),
  ).toBeNull();
});
