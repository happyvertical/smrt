import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  AttributionExceptionView,
  PayoutView,
  ReferralStatusView,
} from '../../svelte/types.js';
import Harness from './LocalizationHarness.svelte';
import SalesCaptionHarness from './SalesCaptionHarness.svelte';
import VersionHarness from './VersionHarness.svelte';

let component: ReturnType<typeof mount> | undefined;
afterEach(async () => {
  if (component) await unmount(component);
  component = undefined;
  document.body.innerHTML = '';
});
describe('sales localized interface', () => {
  it('switches labels, statuses, accessibility, and already-visible validation after mount while retaining user text', async () => {
    component = mount(Harness, { target: document.body });
    flushSync();
    expect(document.body.textContent).toContain('Crear prospecto');
    expect(document.body.textContent).toContain('1 abierta');
    expect(document.body.textContent).toContain(
      new Intl.NumberFormat('es', {
        style: 'currency',
        currency: 'EUR',
      }).format(1),
    );
    expect(document.body.textContent).toContain('Customer supplied <name>');
    expect(document.body.textContent).toContain('Nuevo');
    expect(
      document.querySelector(
        'select[aria-label="Asignar responsable de Customer supplied <name>"]',
      ),
    ).toBeTruthy();
    const form = document.querySelector('form')!;
    form.dispatchEvent(
      new Event('submit', { bubbles: true, cancelable: true }),
    );
    await tick();
    expect(document.body.textContent).toContain('El nombre es obligatorio.');
    Array.from(document.querySelectorAll('button'))
      .find((b) => b.textContent === 'Switch locale')!
      .click();
    await tick();
    expect(document.body.textContent).toContain('Create lead');
    expect(document.body.textContent).toContain('1 open');
    expect(document.body.textContent).toContain(
      new Intl.NumberFormat('en', {
        style: 'currency',
        currency: 'EUR',
      }).format(1),
    );
    expect(document.body.textContent).toContain('Name is required.');
    expect(document.body.textContent).toContain('Customer supplied <name>');
    expect(document.body.textContent).not.toContain(
      'El nombre es obligatorio.',
    );
  });
  it('renders expansion and inherits host RTL without changing user data', async () => {
    component = mount(Harness, { target: document.body });
    flushSync();
    Array.from(document.querySelectorAll('button'))
      .find((b) => b.textContent === 'Expand')!
      .click();
    Array.from(document.querySelectorAll('button'))
      .find((b) => b.textContent === 'RTL')!
      .click();
    await tick();
    expect(
      document
        .querySelector('[data-testid="localization-root"]')
        ?.getAttribute('dir'),
    ).toBe('rtl');
    expect(document.body.textContent).toContain('extremadamente largo');
    expect(document.querySelector('form')).toBeTruthy();
  });
});

it('retains the exact version caption and agreement wire values across locales', async () => {
  const agreement = Object.freeze({
    id: 'agreement-wire-id',
    version: 1000,
    status: 'executed' as const,
    planKey: 'caller-plan',
    planVersion: 1000,
    clearingDays: 30,
    approvalMode: 'manual' as const,
    signedDocumentAssetId: 'asset-wire-id',
  });
  const wire = JSON.stringify(agreement);
  const artifactCalls: Array<[string, string]> = [];
  component = mount(VersionHarness, {
    target: document.body,
    props: {
      agreement,
      artifactHref: (id, kind) => {
        artifactCalls.push([id, kind]);
        return `/evidence/${id}/${kind}`;
      },
    },
  });
  flushSync();
  const caption = () => document.querySelector('tbody tr td')?.textContent;
  expect(caption()).toBe('v1000');
  expect(cell('tbody tr td:nth-child(2)')).toEqual(['Executed']);
  expect(document.querySelector('thead')?.textContent).toContain('Version');
  document.querySelector<HTMLButtonElement>('button')?.click();
  await tick();
  expect(caption()).toBe('v1000');
  expect(cell('tbody tr td:nth-child(2)')).toEqual(['Ejecutado']);
  expect(cell('tbody tr td:nth-child(6)')).toEqual(['Manual']);
  expect(caption()).not.toMatch(/[,.]/);
  expect(document.querySelector('thead')?.textContent).toContain('Versión');
  expect(document.querySelector('code')?.textContent).toBe('caller-plan@v1000');
  expect(document.querySelector('a')?.getAttribute('href')).toBe(
    '/evidence/agreement-wire-id/signed_document',
  );
  expect(artifactCalls.length).toBeGreaterThan(0);
  expect(
    artifactCalls.every(
      ([id, kind]) => id === 'agreement-wire-id' && kind === 'signed_document',
    ),
  ).toBe(true);
  expect(JSON.stringify(agreement)).toBe(wire);
  expect(agreement.version).toBe(1000);
});

function cell(selector: string): string[] {
  return Array.from(document.querySelectorAll(selector), (element) =>
    (element.textContent ?? '').trim(),
  );
}

async function switchLocale() {
  document.querySelector<HTMLButtonElement>('button')?.click();
  await tick();
}

it('localizes only referral lifecycle statuses and preserves supplied raw values', async () => {
  const statuses = ['under_review', 'partner_hold', 'won'];
  const referrals: ReferralStatusView[] = statuses.map((status) => ({
    id: status,
    status: status as ReferralStatusView['status'],
    creditFraction: 1,
    targetKind: 'caller_kind',
  }));
  component = mount(SalesCaptionHarness, {
    target: document.body,
    props: { referrals },
  });
  flushSync();
  const badges = () =>
    cell('[data-smrt-component="ReferralStatusList"] tbody td:first-child');
  expect(badges()).toEqual(['Under review', 'partner_hold', 'won']);
  await switchLocale();
  expect(badges()).toEqual(['En revisión', 'partner_hold', 'won']);
  expect(referrals.map(({ status }) => status)).toEqual(statuses);
});

it.each([
  ['review', '.smrt-payout-batch-review__fact:nth-child(2) dd'],
  ['history', '.smrt-payout-history-list__method'],
])('renders known payout method captions in %s without altering payout records', async (surface, selector) => {
  const payouts: PayoutView[] = [
    'bank_transfer',
    'check',
    'paypal',
    'credit',
    'other',
    'stripe_connect',
    'crypto',
    'email',
    'wire_custom',
  ].map((payoutMethod) => ({
    id: `payout-${payoutMethod}`,
    payoutMethod: payoutMethod as PayoutView['payoutMethod'],
    commissionTotalCents: 2000,
    adjustmentTotalCents: -1,
    totalAmountCents: 1999,
    currency: 'USD',
    ...(payoutMethod === 'stripe_connect'
      ? {
          payoutDestination: {
            method: 'stripe_connect',
            connectedAccountId: 'acct_fixture',
          },
        }
      : {}),
    status: 'pending',
  }));
  const wire = JSON.stringify(payouts);
  const approved: string[] = [];
  component = mount(SalesCaptionHarness, {
    target: document.body,
    props: { payouts, onApprove: (id) => approved.push(id) },
  });
  flushSync();
  expect(cell(selector)).toEqual([
    'Bank transfer',
    'Check',
    'PayPal',
    'Credit',
    'Other',
    'Stripe Connect',
    'Cryptocurrency',
    'email',
    'wire_custom',
  ]);
  await switchLocale();
  expect(cell(selector)).toEqual([
    'Transferencia bancaria',
    'Cheque',
    'PayPal',
    'Crédito',
    'Otro',
    'Stripe Connect',
    'Criptomoneda',
    'email',
    'wire_custom',
  ]);
  const netSelector =
    surface === 'review'
      ? '.smrt-payout-batch-review__fact--net dd'
      : '.smrt-payout-history-list__total--net dd';
  expect(cell(netSelector)).toEqual(
    payouts.map(() =>
      new Intl.NumberFormat('es', {
        style: 'currency',
        currency: 'USD',
      }).format(19.99),
    ),
  );
  if (surface === 'review') {
    document
      .querySelector<HTMLButtonElement>(
        '.smrt-payout-batch-review__actions button',
      )
      ?.click();
    expect(approved).toEqual(['payout-bank_transfer']);
  }
  expect(JSON.stringify(payouts)).toBe(wire);
});

it('localizes documented attribution reasons and retains custom and audit prose', async () => {
  const reasons = [
    'policy_review',
    'tie',
    'competing_touches',
    'nomination_unresolved',
    'caller_reason_{x}',
    'override',
  ];
  const exceptions: AttributionExceptionView[] = reasons.map(
    (conflictReason) => ({
      id: conflictReason,
      status: 'resolved',
      targetId: 'target-wire-id',
      targetKind: 'caller_target',
      conflictReason,
      candidates: [],
      resolutionReason: 'policy_review',
    }),
  );
  component = mount(SalesCaptionHarness, {
    target: document.body,
    props: { exceptions },
  });
  flushSync();
  const captions = () => cell('.smrt-attribution-conflict-queue__message');
  expect(captions()).toEqual([
    'Policy review',
    'Attribution tie',
    'Competing referral touches',
    'Unresolved nomination',
    'caller_reason_{x}',
    'override',
  ]);
  await switchLocale();
  expect(captions()).toEqual([
    'Revisión por política',
    'Empate de atribución',
    'Interacciones de referidos en conflicto',
    'Nominación sin resolver',
    'caller_reason_{x}',
    'override',
  ]);
  expect(
    cell('.smrt-attribution-conflict-queue__audit-item:nth-child(2) dd'),
  ).toEqual(reasons.map(() => 'policy_review'));
  expect(exceptions.map(({ conflictReason }) => conflictReason)).toEqual(
    reasons,
  );
});

it('switches the actual Lead timeline context while preserving opaque summaries', async () => {
  const activities = [
    {
      id: 'intake-history',
      activityKind: 'lead_intake',
      summary: 'Created lead from intake',
    },
    {
      id: 'caller-note',
      activityKind: 'note',
      summary: 'Created lead from intake',
    },
    {
      id: 'completed-history',
      activityKind: 'task_completion',
      summary: 'Completed next action: Caller supplied detail',
    },
  ];
  component = mount(SalesCaptionHarness, {
    target: document.body,
    props: { activities },
  });
  flushSync();
  const summaries = () => cell('.smrt-lead-detail__timeline-summary');
  expect(document.body.textContent).toContain('Activity timeline');
  expect(summaries()).toEqual(activities.map(({ summary }) => summary));
  await switchLocale();
  expect(document.body.textContent).toContain('Cronología de actividad');
  expect(summaries()).toEqual(activities.map(({ summary }) => summary));
});
