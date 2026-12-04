// @vitest-environment jsdom
import {
  expectNoA11yViolations,
  render,
  screen,
  userEvent,
} from '@happyvertical/smrt-vitest/svelte';
import { describe, expect, it, vi } from 'vitest';
import AssistanceLauncher from '../../AssistanceLauncher.svelte';
import DevelopmentBoard from '../../DevelopmentBoard.svelte';
import DevelopmentRequestDetail from '../../DevelopmentRequestDetail.svelte';
import PreviewApprovalPanel from '../../PreviewApprovalPanel.svelte';
import ServiceEvidenceList from '../../ServiceEvidenceList.svelte';

describe('managed application delivery surfaces', () => {
  it('renders exact source hours and never presents absent seconds as zero', async () => {
    const { container } = render(ServiceEvidenceList, {
      props: {
        entries: [
          {
            id: 'hours',
            context: 'Exact source',
            participant: 'Worker',
            durationSeconds: null,
            durationHours: '1.0005',
            status: 'approved',
          },
          {
            id: 'unknown',
            context: 'Missing quantity',
            participant: 'Worker',
            durationSeconds: null,
            status: 'draft',
          },
        ],
      },
    });
    expect(screen.getByText(/1\.0005 hr/)).toBeVisible();
    expect(screen.getByText(/Worker · — · Draft/)).toBeVisible();
    expect(screen.queryByText(/0.00 h/)).toBeNull();
    await expectNoA11yViolations(container);
  });

  it.each([
    '0',
    '1.000500000000000000000000000000000000001',
    `1.${'0'.repeat(128)}1`,
    '-1.0005',
  ])('preserves exact source hours %s without rescaling or rounding', (durationHours) => {
    render(ServiceEvidenceList, {
      props: {
        entries: [
          {
            id: 'exact',
            context: 'Raw context',
            participant: 'Raw worker',
            durationSeconds: null,
            durationHours,
            status: 'approved',
          },
        ],
      },
    });
    expect(
      screen.getByText((content) =>
        content.startsWith(`Raw worker · ${durationHours} hr`),
      ),
    ).toBeVisible();
    expect(screen.getByText('Raw context')).toBeVisible();
  });

  it.each([
    undefined,
    '',
    'not a duration',
  ])('keeps missing or invalid source hours %j distinct from zero', (durationHours) => {
    render(ServiceEvidenceList, {
      props: {
        entries: [
          {
            id: 'missing',
            context: 'Raw context',
            participant: 'Raw worker',
            durationSeconds: null,
            durationHours,
            status: 'draft',
          },
        ],
      },
    });
    expect(screen.getByText('Raw worker · — · Draft')).toBeVisible();
    expect(screen.queryByText(/0 hr/)).toBeNull();
  });

  it('keeps seconds authoritative when exact legacy hours are also supplied', () => {
    render(ServiceEvidenceList, {
      props: {
        entries: [
          {
            id: 'seconds',
            context: 'Seconds',
            participant: 'Worker',
            durationSeconds: 1800,
            durationHours: '99.999',
            status: 'approved',
          },
        ],
      },
    });
    expect(screen.getByText('Worker · 0.5 hr · Approved')).toBeVisible();
    expect(screen.queryByText(/99.999/)).toBeNull();
  });

  it('submits Assistance intake without dropping requester context or evidence', async () => {
    const onsubmit = vi.fn();
    const { container } = render(AssistanceLauncher, {
      props: {
        requesterId: 'requester-1',
        applicationContext: { route: '/invoices' },
        evidence: [{ url: 'https://evidence.invalid/screenshot' }],
        onsubmit,
      },
    });
    await userEvent.type(screen.getByLabelText('Subject'), 'Export failed');
    await userEvent.type(
      screen.getByLabelText('What do you need?'),
      'The CSV export returns an error.',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Send request' }));
    expect(onsubmit).toHaveBeenCalledWith({
      requesterId: 'requester-1',
      subject: 'Export failed',
      applicationContext: { route: '/invoices' },
      conversation: [{ body: 'The CSV export returns an error.' }],
      evidence: [{ url: 'https://evidence.invalid/screenshot' }],
    });
    await expectNoA11yViolations(container);
  });

  it('renders projected board work and selects a request', async () => {
    const onselect = vi.fn();
    const { container } = render(DevelopmentBoard, {
      props: {
        requests: [
          {
            id: 'r1',
            description: 'Add CSV export',
            type: 'feature',
            status: 'planned',
          },
        ],
        onselect,
      },
    });
    await userEvent.click(
      screen.getByRole('button', { name: /Add CSV export/i }),
    );
    expect(onselect).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'r1' }),
    );
    await expectNoA11yViolations(container);
  });

  it('renders an accessible empty state and provider-neutral issue detail', async () => {
    const { container, rerender } = render(DevelopmentBoard);
    expect(screen.getByText('No visible development work')).toBeVisible();
    await expectNoA11yViolations(container);

    await rerender({ requests: [] });
    const detail = render(DevelopmentRequestDetail, {
      props: {
        request: {
          id: 'r2',
          title: 'Export invoices',
          description: 'Add an invoice export.',
          type: 'feature',
          status: 'planned',
          visibility: 'workspace',
          requesterLabel: 'Client owner',
        },
        events: [
          {
            id: 'e1',
            sequence: 1,
            type: 'pull_request',
            label: 'Pull request opened',
            occurredAt: '2026-07-11T12:00:00Z',
          },
        ],
      },
    });
    expect(
      screen.getByRole('heading', { name: 'Export invoices' }),
    ).toBeVisible();
    expect(screen.getByText('Pull request opened')).toBeVisible();
    await expectNoA11yViolations(detail.container);
  });

  it('allows one preview decision and hides actions after completion', async () => {
    const ondecide = vi.fn();
    const { container, rerender } = render(PreviewApprovalPanel, {
      props: {
        preview: { id: 'a1', previewId: 'pv1', status: 'pending' },
        ondecide,
      },
    });
    await userEvent.click(
      screen.getByRole('button', { name: 'Approve preview' }),
    );
    expect(ondecide).toHaveBeenCalledWith(true);
    await rerender({
      preview: { id: 'a1', previewId: 'pv1', status: 'approved' },
      ondecide,
    });
    expect(
      screen.queryByRole('button', { name: 'Approve preview' }),
    ).not.toBeInTheDocument();
    await expectNoA11yViolations(container);
  });
});
