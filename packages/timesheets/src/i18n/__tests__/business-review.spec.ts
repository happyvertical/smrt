// @vitest-environment jsdom
import { flushSync, mount, tick, unmount } from 'svelte';
import { expect, it, vi } from 'vitest';
import type { TimeEntryApprovalView } from '../../svelte/types.js';
import Harness from './BusinessReviewHarness.svelte';

it('reactively localizes known queue statuses and bare minor-unit amounts, preserving overrides and canonical callbacks', async () => {
  const entries: TimeEntryApprovalView[] = [
    'draft',
    'submitted',
    'approved',
    'rejected',
    'corrected',
    'caller_STATUS-with-dash',
  ].map((status, i) =>
    Object.freeze({
      id: `entry-${i}`,
      date: '2026-12-02',
      hours: 1.25,
      description: `Caller ${i}`,
      status,
      amount: i === 2 ? 1999 : 123456,
      currency: i === 2 ? 'JPY' : i === 3 ? 'BHD' : i === 4 ? 'CLF' : undefined,
      source: 'manual',
      participantKind: 'human',
    }),
  );
  const before = JSON.stringify(entries),
    onapprove = vi.fn(),
    hoursFormatter = vi.fn((hours: number) => `HOST HOURS ${hours}`);
  const app = mount(Harness, {
    target: document.body,
    props: { entries, hoursFormatter, onapprove },
  });
  try {
    flushSync();
    for (const locale of ['en', 'es', 'en']) {
      const rows = [...document.querySelectorAll('li[data-smrt-part="row"]')];
      const labels =
        locale === 'en'
          ? ['Draft', 'Submitted', 'Approved', 'Rejected', 'Corrected']
          : ['Borrador', 'Enviado', 'Aprobado', 'Rechazado', 'Corregido'];
      labels.forEach((label, i) => {
        expect(rows[i].textContent).toContain(label);
      });
      expect(rows[5].textContent).toContain('caller_STATUS-with-dash');
      expect(
        rows[0]
          .querySelector('.smrt-time-entry-approval-queue__amount')
          ?.textContent?.trim(),
      ).toBe(locale === 'en' ? '1,234.56' : '1234,56');
      expect(
        rows[2]
          .querySelector('.smrt-time-entry-approval-queue__amount')
          ?.textContent?.trim(),
      ).toBe(locale === 'en' ? '1,999' : '1999');
      expect(
        rows[3]
          .querySelector('.smrt-time-entry-approval-queue__amount')
          ?.textContent?.trim(),
      ).toBe(locale === 'en' ? '123.456' : '123,456');
      expect(
        rows[4]
          .querySelector('.smrt-time-entry-approval-queue__amount')
          ?.textContent?.trim(),
      ).toBe(locale === 'en' ? '12.3456' : '12,3456');
      expect(rows[0].textContent).toContain('HOST HOURS 1.25');
      expect(JSON.stringify(entries)).toBe(before);
      document.querySelector<HTMLButtonElement>('[data-switch]')?.click();
      await tick();
    }
    document
      .querySelector<HTMLButtonElement>('li:nth-child(2) button')
      ?.click();
    await tick();
    expect(onapprove).toHaveBeenCalledExactlyOnceWith('entry-1');
    expect(hoursFormatter).toHaveBeenCalledWith(1.25);
  } finally {
    await unmount(app);
    document.body.innerHTML = '';
  }
});

it('formats default queue money for the active locale without symbols or minor-unit changes', async () => {
  const entries: TimeEntryApprovalView[] = [
    {
      id: 'money',
      date: '2026-12-02',
      hours: 1,
      description: 'Caller money',
      status: 'caller_state',
      amount: 1999,
      source: 'manual',
      participantKind: 'human',
    },
  ];
  const before = JSON.stringify(entries),
    app = mount(Harness, { target: document.body, props: { entries } });
  try {
    flushSync();
    expect(
      document
        .querySelector('.smrt-time-entry-approval-queue__amount')
        ?.textContent?.trim(),
    ).toBe('19.99');
    document.querySelector<HTMLButtonElement>('[data-switch]')?.click();
    await tick();
    expect(
      document
        .querySelector('.smrt-time-entry-approval-queue__amount')
        ?.textContent?.trim(),
    ).toBe('19,99');
    expect(JSON.stringify(entries)).toBe(before);
  } finally {
    await unmount(app);
    document.body.innerHTML = '';
  }
});
