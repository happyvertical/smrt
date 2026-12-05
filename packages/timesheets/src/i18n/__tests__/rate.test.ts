// @vitest-environment jsdom
import { flushSync, mount, tick, unmount } from 'svelte';
import { expect, it, vi } from 'vitest';
import Harness from './RateHarness.svelte';

it('switches the complete hourly-rate message and known status without changing minor units or selection payload', async () => {
  const entry = Object.freeze({
    id: 'entry-1',
    date: '2026-12-02',
    hours: 2,
    description: 'Caller supplied /hr description',
    status: 'approved' as const,
    hourlyRate: 12345,
    amount: 24690,
    workerName: 'Caller worker',
  });
  const before = JSON.stringify(entry);
  const onselect = vi.fn();
  const component = mount(Harness, {
    target: document.body,
    props: { entry, onselect },
  });
  try {
    flushSync();
    const currency = (locale: string) =>
      new Intl.NumberFormat(locale, {
        style: 'currency',
        currency: 'CAD',
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }).format(123.45);
    expect(
      document.querySelector('.smrt-time-entry-card__rate')?.textContent,
    ).toBe(`@ ${currency('en')}/hr`);
    expect(
      document
        .querySelector('.smrt-time-entry-card__status')
        ?.textContent?.trim(),
    ).toBe('Approved');
    document.querySelector<HTMLButtonElement>('button')?.click();
    await tick();
    expect(
      document.querySelector('.smrt-time-entry-card__rate')?.textContent,
    ).toBe(`@ ${currency('es')}/h`);
    expect(
      document
        .querySelector('.smrt-time-entry-card__status')
        ?.textContent?.trim(),
    ).toBe('Aprobado');
    expect(document.body.textContent).toContain(entry.description);
    document.querySelector<HTMLInputElement>('input[type="checkbox"]')?.click();
    await tick();
    expect(onselect).toHaveBeenCalledExactlyOnceWith('entry-1', true);
    expect(JSON.stringify(entry)).toBe(before);
    expect(entry.hourlyRate).toBe(12345);
    expect(entry.amount).toBe(24690);
  } finally {
    await unmount(component);
    document.body.innerHTML = '';
  }
});
