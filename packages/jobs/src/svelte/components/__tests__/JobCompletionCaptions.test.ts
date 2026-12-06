// @vitest-environment jsdom

import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import { render } from '@happyvertical/smrt-vitest/svelte';
import { flushSync } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import { messageCatalog } from '../../../i18n/catalog.js';
import type { JobData, JobStats } from '../types.js';
import Harness from './JobCompletionCaptionsHarness.svelte';

afterEach(() => vi.restoreAllMocks());

it('localizes the dashboard completed total independently of the job completion timestamp', () => {
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-03-18T19:02:00Z'));
  const completedAt = '2026-03-18T19:00:00Z';
  const job: JobData = Object.freeze({
    id: 'job-17',
    queue: 'QUEUE/Exact',
    objectType: 'OwnerObject',
    objectId: 'object-29',
    method: 'doWork',
    args: {},
    status: 'completed',
    priority: 0,
    attempts: 1,
    maxAttempts: 3,
    timeout: 60000,
    timeoutBehavior: 'fail',
    runAt: completedAt,
    startedAt: completedAt,
    completedAt,
    createdAt: completedAt,
    updatedAt: completedAt,
    lastError: null,
    resultPointer: null,
    workerId: null,
  });
  const stats: JobStats = Object.freeze({
    total: 12,
    pending: 0,
    ready: 0,
    running: 0,
    completed: 12,
    failed: 0,
    cancelled: 0,
    avgDuration: null,
    successRate: 1,
  });
  const store = createI18nContext();
  const setLocale = (
    locale: string,
    overrides: Record<string, string> = {},
  ) => {
    const messages = Object.fromEntries(
      messageCatalog.messages
        .filter((message) => message.locale === locale)
        .map(({ key, template }) => [key, template]),
    );
    store.snapshot = { locale, messages: { ...messages, ...overrides } };
    flushSync();
  };
  setLocale('en');
  const { container } = render(Harness, { props: { store, stats, job } });
  const card = container.querySelector('.smrt-job-stats__card-completed');
  const detail = container.querySelector('[data-smrt-component="JobDetail"]');
  const totalLabel = () =>
    card?.querySelector('[data-smrt-part="label"]')?.textContent;
  const totalValue = () =>
    card?.querySelector('[data-smrt-part="value"]')?.textContent;
  const timestamp = (label: string) =>
    [...(detail?.querySelectorAll('dt') ?? [])].find(
      (cell) => cell.textContent === label,
    )?.nextElementSibling?.textContent;

  expect(totalLabel()).toBe('Completed');
  expect(timestamp('Completed')).toBe('2 minutes ago');

  setLocale('es');
  expect(totalValue()).toBe('12');
  expect(timestamp('Finalización')).toBe('hace 2 minutos');
  expect(detail?.querySelector('h2')?.textContent).toBe('OwnerObject.doWork()');
  expect(detail?.textContent).toContain('QUEUE/Exact');
  expect(detail?.textContent).toContain('job-17');
  expect(detail?.textContent).toContain('Completado');
  expect.soft(totalLabel()).toBe('Completados');

  setLocale('es', { 'jobs.interface.completed': 'Hora de finalización' });
  expect(timestamp('Hora de finalización')).toBe('hace 2 minutos');
  expect.soft(totalLabel()).toBe('Completados');

  setLocale('en');
  expect(totalLabel()).toBe('Completed');
  expect(totalValue()).toBe('12');
  expect(timestamp('Completed')).toBe('2 minutes ago');
  expect(stats.completed).toBe(12);
  expect(job.status).toBe('completed');
  expect(job.completedAt).toBe(completedAt);
});
