// @vitest-environment jsdom

import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import {
  cleanup,
  fireEvent,
  render,
  screen,
} from '@happyvertical/smrt-vitest/svelte';
import { tick } from 'svelte';
import { afterEach, assert, expect, it, vi } from 'vitest';
import { messageCatalog } from '../../../i18n/catalog.js';
import type { EmployeeView, PersonQualificationView } from '../../types.js';
import Harness from './locale-harness.svelte';

afterEach(cleanup);
function snapshot(locale: string) {
  return {
    locale,
    messages: Object.fromEntries(
      messageCatalog.messages
        .filter((entry) => entry.locale === locale)
        .map((entry) => [entry.key, entry.template]),
    ),
  };
}
it('updates date display, accessible controls and existing validation while preserving record and wire values', async () => {
  const store = createI18nContext(snapshot('es'));
  const submit = vi.fn();
  const view = render(Harness, { store, onsubmit: submit });
  expect(
    screen.getByRole('columnheader', { name: 'Número de empleado' }),
  ).toBeTruthy();
  expect(screen.getByText('Ada Own Name')).toBeTruthy();
  expect(screen.getByText('custom-worker-type')).toBeTruthy();
  const date = view.container.querySelector('time');
  expect(date?.getAttribute('datetime')).toBe('2025-04-01');
  expect(date?.textContent).toContain('abr');
  const form = view.container.querySelector('form');
  assert(form);
  await fireEvent.submit(form);
  expect(screen.getByText('Introduce un número de empleado.')).toBeTruthy();
  expect(submit).not.toHaveBeenCalled();
  store.snapshot = snapshot('en');
  await tick();
  expect(screen.getByText('Enter an employee number.')).toBeTruthy();
  await fireEvent.input(
    screen.getByRole('textbox', { name: /Employee number/ }),
    { target: { value: 'E-200' } },
  );
  await fireEvent.click(screen.getByRole('button', { name: 'Hire employee' }));
  expect(submit).toHaveBeenCalledWith(
    expect.objectContaining({
      employeeNumber: 'E-200',
      workerType: 'employee',
      startedOn: '2025-04-01',
    }),
  );
  store.snapshot = { ...snapshot('es'), locale: 'ar' };
  await tick();
  expect(view.container.querySelector('main')?.dir).toBe('rtl');
  expect(screen.getByText('Ada Own Name')).toBeTruthy();
});

const statusBadge = '[data-smrt-component="StatusBadge"]';
const neutral = 'var(--smrt-color-surface-container-highest)';
const affirmative = 'var(--smrt-color-primary-container)';
const warning = 'var(--smrt-color-secondary-container)';

function expectBadge(
  row: Element,
  label: string,
  background: string,
  literal = false,
) {
  const badge = row.querySelector<HTMLElement>(statusBadge);
  assert(badge);
  expect(badge.textContent).toBe(label);
  expect(badge.style.getPropertyValue('--smrt-badge-bg')).toBe(background);
  expect(badge.classList.contains('smrt-status-badge__as-is')).toBe(literal);
}

it('localizes canonical employment statuses and keeps serialized host statuses literal and neutral', async () => {
  const known = [
    ['active', 'Active', 'Activo', affirmative],
    ['on-leave', 'On leave', 'De permiso', warning],
    ['ended', 'Ended', 'Finalizado', neutral],
  ];
  const unknown = [
    'awaiting-review',
    'Active',
    'human_resources.employee_list.status_active',
    'constructor',
    '__proto__',
    'toString',
    '',
    null,
    undefined,
  ];
  const employees = [...known.map(([status]) => status), ...unknown].map(
    (status, index) => ({
      id: `employee-${index}`,
      displayName: `Employee ${index}`,
      employeeNumber: `E-${index}`,
      position: null,
      workerType: 'custom-worker-type',
      // Exercise the serializable boundary, where an older client can receive
      // values outside its compile-time union.
      status: status as EmployeeView['status'],
      startedOn: null,
    }),
  );
  const store = createI18nContext(snapshot('en'));
  const onSelectEmployee = vi.fn();
  const { container } = render(Harness, { store, employees, onSelectEmployee });
  const rows = container.querySelectorAll('tbody tr');

  for (const locale of ['en', 'es', 'en']) {
    store.snapshot = snapshot(locale);
    await tick();
    known.forEach(([, english, spanish, background], index) => {
      expectBadge(rows[index], locale === 'es' ? spanish : english, background);
    });
    unknown.forEach((status, index) => {
      expectBadge(rows[known.length + index], status ?? '', neutral, true);
    });
    expect(onSelectEmployee).not.toHaveBeenCalled();
    if (locale === 'es') {
      expect(
        screen.getByRole('button', { name: 'Abrir empleado: Employee 3' }),
      ).toBeTruthy();
    }
  }
  await fireEvent.click(
    screen.getByRole('button', { name: 'Open employee: Employee 3' }),
  );
  expect(onSelectEmployee).toHaveBeenCalledExactlyOnceWith('employee-3');
});

it('localizes canonical qualification kinds and derived states while preserving serialized host values', async () => {
  const known = [
    {
      status: 'valid',
      kind: 'certification',
      daysUntilExpiry: 60,
      labels: {
        en: ['Valid', 'Certification'],
        es: ['Válido', 'Certificación'],
      },
      state: 'valid',
      background: affirmative,
    },
    {
      status: 'valid',
      kind: 'training',
      daysUntilExpiry: 5,
      labels: {
        en: ['Expiring soon', 'Training'],
        es: ['Próximo a caducar', 'Formación'],
      },
      state: 'expiring-soon',
      background: warning,
    },
  ];
  const unknown = [
    ['awaiting-review', 'endorsement'],
    ['Valid', 'Certification'],
    [
      'human_resources.person_qualifications.state_valid',
      'human_resources.person_qualifications.kind_certification',
    ],
    ['constructor', '__proto__'],
    ['__proto__', 'constructor'],
    ['toString', 'toString'],
    ['expiring-soon', 'training-pending'],
    ['', ''],
    [null, undefined],
    [undefined, null],
  ];
  const qualifications: PersonQualificationView[] = [
    ...known,
    ...unknown.map(([status, kind]) => ({ status, kind, daysUntilExpiry: 5 })),
  ].map(({ status, kind, daysUntilExpiry }, index) => ({
    id: `held-${index}`,
    name: `Qualification ${index}`,
    kind: kind as PersonQualificationView['kind'],
    issuingBody: 'Host issuer',
    certificateNumber: 'HOST-101',
    issuedOn: '2025-04-01',
    expiresOn: '2025-06-01',
    status: status as PersonQualificationView['status'],
    daysUntilExpiry,
  }));
  const store = createI18nContext(snapshot('en'));
  const onSelectQualification = vi.fn();
  const { container } = render(Harness, {
    store,
    qualifications,
    onSelectQualification,
  });
  const rows = container.querySelectorAll(
    '[data-smrt-component="PersonQualifications"] li',
  );
  const kindSelector = '[data-smrt-part="description"] > span:first-child';
  const distanceSelector = '.smrt-person-qualifications__distance';

  for (const locale of ['en', 'es', 'en'] as const) {
    store.snapshot = snapshot(locale);
    await tick();
    known.forEach(({ labels, state, background }, index) => {
      const [label, kind] = labels[locale];
      expectBadge(rows[index], label, background);
      expect(rows[index].getAttribute('data-state')).toBe(state);
      expect(rows[index].querySelector(kindSelector)?.textContent).toBe(kind);
      expect(rows[index].querySelector(distanceSelector)).toBeTruthy();
    });
    unknown.forEach(([status, kind], index) => {
      const row = rows[known.length + index];
      expect
        .soft(row.querySelector(kindSelector)?.textContent)
        .toBe(kind ?? '');
      expectBadge(row, status ?? '', neutral, true);
      expect(row.getAttribute('data-state')).toBe(status ?? null);
      expect(row.querySelector(distanceSelector)).toBeNull();
    });
    expect(onSelectQualification).not.toHaveBeenCalled();
    if (locale === 'es') {
      expect(
        screen.getByRole('button', {
          name: 'Abrir cualificación: Qualification 2',
        }),
      ).toBeTruthy();
    }
  }
  await fireEvent.click(
    screen.getByRole('button', { name: 'Open qualification: Qualification 2' }),
  );
  expect(onSelectQualification).toHaveBeenCalledExactlyOnceWith('held-2');
});
