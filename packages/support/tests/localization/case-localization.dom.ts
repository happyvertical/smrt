import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import { type Component, flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, expect, it } from 'vitest';
import {
  SupportCase,
  SupportInteraction,
  SupportPlan,
} from '../../dist/index.js';
import { messageCatalog } from '../../src/i18n/catalog.js';
import CaseDetail from '../../src/svelte/components/CaseDetail.svelte';
import RoutingRationale from '../../src/svelte/components/RoutingRationale.svelte';
import { toCaseTimelineItemView, toSupportCaseView } from '../../src/svelte/types.js';
import Harness from './LocalizationHarness.svelte';

function snapshot(locale: 'en' | 'es') {
  return {
    locale,
    messages: Object.fromEntries(
      messageCatalog.messages
        .filter((row) => row.locale === locale)
        .map(({ key, template }) => [key, template]),
    ),
  };
}

const mounted: Array<ReturnType<typeof mount>> = [];
function render<Props extends object>(
  View: Component<Props>,
  props: NoInfer<Props>,
) {
  const store = createI18nContext(snapshot('en'));
  const target = document.createElement('section');
  document.body.append(target);
  let context: Map<unknown, unknown> | undefined;
  mounted.push(
    mount(Harness, {
      target,
      props: {
        store,
        onContext: (next: Map<unknown, unknown>) => {
          context = next;
        },
      },
    }),
  );
  if (!context) throw new Error('Missing localization context');
  mounted.push(mount(View, { target, props, context }));
  flushSync();
  return { store, target };
}

afterEach(async () => {
  for (const app of mounted.splice(0).reverse()) await unmount(app);
  document.body.replaceChildren();
});

function ticket() {
  const item = new SupportCase({ name: 'Fixture support case' });
  item.severity = 'sev1';
  item.status = 'in_progress';
  return item;
}

it('uses frozen plan captions literally and translates an explicitly selected stock fallback', async () => {
  const plan = new SupportPlan({ name: 'Fixture support plan' });
  const cases = [
    ...['Site outage', 'Critical', 'support.ui.value_critical', ''].map(
      (label) => {
        plan.setSeverityDefinitions({ sev1: { label, description: '' } });
        const item = ticket();
        item.setPlanSnapshot(plan.snapshotTerms());
        return toSupportCaseView(item);
      },
    ),
  ];
  // Legacy snapshots materialize default definitions without a provenance flag.
  plan.setSeverityDefinitions({});
  const previouslyDefaulted = ticket();
  previouslyDefaulted.setPlanSnapshot(plan.snapshotTerms());
  cases.push(toSupportCaseView(previouslyDefaulted));
  const absentCode = ticket();
  absentCode.setPlanSnapshot({
    severityDefinitions: { sev2: { label: 'P2' } },
  });
  cases.push(toSupportCaseView(absentCode));
  plan.setSeverityDefinitions({ tenant: { label: 'Priority review' } });
  const custom = ticket();
  custom.severity = 'tenant';
  custom.setPlanSnapshot(plan.snapshotTerms());
  plan.setSeverityDefinitions({ tenant: { label: 'Edited live label' } });
  cases.push(toSupportCaseView(custom));
  expect(custom.severity).toBe('tenant');
  expect(custom.getPlanSnapshot().severityDefinitions).toEqual({
    tenant: { label: 'Priority review' },
  });
  const stock = ticket();
  cases.push(toSupportCaseView(stock));
  const opaque = ticket();
  opaque.severity = 'closed';
  cases.push(toSupportCaseView(opaque));
  cases.push({ ...toSupportCaseView(stock), severityCaption: undefined });

  const displays = cases.map((caseView) => render(CaseDetail, { caseView }));
  const captions = () =>
    displays.map(
      ({ target }) =>
        target.querySelector('.smrt-case-detail__severity')?.textContent,
    );
  const preserved = [
    'Site outage',
    'Critical',
    'support.ui.value_critical',
    '',
    'Critical',
    'sev1',
    'Priority review',
  ];
  expect(captions()).toEqual([...preserved, 'Critical', 'closed', 'sev1']);
  for (const { store } of displays) store.snapshot = snapshot('es');
  await tick();
  expect(captions()).toEqual([...preserved, 'Crítico', 'closed', 'sev1']);
  for (const { store } of displays) store.snapshot = snapshot('en');
  await tick();
  expect(captions()).toEqual([...preserved, 'Critical', 'closed', 'sev1']);
});

it('keeps Delivery status separate from the Support case status', async () => {
  const { store, target } = render(CaseDetail, {
    caseView: toSupportCaseView(ticket()),
    workLinks: ['in_progress', 'sev1', 'eXternal-state'].map((status) => ({
      id: status,
      linkKind: 'development_work_item',
      targetLabel: 'External delivery task',
      externalUrl: 'https://example.test/task',
      status,
    })),
  });
  const badges = [
    ...target.querySelectorAll(
      '.smrt-case-detail__work [data-smrt-component=StatusBadge]',
    ),
  ];
  const links = () => badges.map((badge) => badge.textContent?.trim());
  expect(links()).toEqual(['in_progress', 'sev1', 'eXternal-state']);
  expect(
    badges.every((badge) =>
      badge.classList.contains('smrt-status-badge__as-is'),
    ),
  ).toBe(true);
  store.snapshot = snapshot('es');
  await tick();
  expect(target.querySelector('header')?.textContent).toContain('En curso');
  expect(links()).toEqual(['in_progress', 'sev1', 'eXternal-state']);
  expect(target.querySelector('a')?.getAttribute('href')).toBe(
    'https://example.test/task',
  );
});

it('translates the owned interaction phrase and preserves every host summary', async () => {
  const interaction = new SupportInteraction({ name: 'Fixture interaction' });
  interaction.direction = 'inbound';
  interaction.channelKind = 'email';
  interaction.body = 'Customer payload';
  const adapted = toCaseTimelineItemView({
    kind: 'interaction',
    occurredAt: new Date('2026-01-01T00:00:00Z'),
    interaction,
  });
  expect(adapted.summary).toBe('inbound email');
  const hosts = ['Host summary', 'support.ui.value_inbound', ''].map(
    (summary) => ({
      kind: 'interaction' as const,
      occurredAt: adapted.occurredAt,
      actorKind: adapted.actorKind,
      body: '',
      direction: 'inbound',
      channelKind: 'email',
      eventType: null,
      summary,
    }),
  );
  const { store, target } = render(CaseDetail, {
    caseView: toSupportCaseView(ticket()),
    timeline: [
      adapted,
      ...hosts,
      {
        ...hosts[0],
        direction: null,
        channelKind: null,
        summary: 'No metadata',
      },
      { ...hosts[0], kind: 'event', summary: 'Authored event' },
    ],
  });
  const summaries = () =>
    [...target.querySelectorAll('[data-smrt-part=summary]')].map((row) =>
      row.textContent?.trim(),
    );
  const literal = [
    'Host summary',
    'support.ui.value_inbound',
    '',
    'No metadata',
    'Authored event',
  ];
  expect(summaries()).toEqual(['Inbound via Email', ...literal]);
  expect(target.querySelector('[data-smrt-part=body]')?.textContent).toBe(
    'Customer payload',
  );
  store.snapshot = snapshot('es');
  await tick();
  expect(summaries()).toEqual(['Entrante por Correo electrónico', ...literal]);
  const reordered = snapshot('es');
  reordered.messages['support.ui.interaction_summary'] =
    '{channel} ({direction})';
  store.snapshot = reordered;
  await tick();
  expect(summaries()).toEqual(['Correo electrónico (Entrante)', ...literal]);
});

it('keeps separate factor chips with identical localized captions', async () => {
  const selected: string[] = [];
  const { store, target } = render(RoutingRationale, {
    ranking: [
      {
        specialistId: 's1',
        displayName: 'Alex',
        score: 1,
        eligible: true,
        factors: {
          weeklyAvailable: true,
          'Weekly availability': true,
          preferred: true,
          hostState: 'in_progress',
        },
      },
    ],
    onreassign: (id: string) => selected.push(id),
  });
  const chipNodes = () => [
    ...target.querySelectorAll('.smrt-routing-rationale__factor'),
  ];
  const before = chipNodes();
  const chips = () => chipNodes().map((chip) => chip.textContent);
  expect(
    chips().filter((caption) => caption === 'Weekly availability'),
  ).toHaveLength(2);
  const spanish = snapshot('es');
  spanish.messages['support.routing.weeklyAvailable'] = 'Coincide';
  spanish.messages['support.routing.preferred'] = 'Coincide';
  store.snapshot = spanish;
  await tick();
  expect(chips()).toEqual([
    'Coincide',
    'Weekly availability',
    'Coincide',
    'hostState: in_progress',
  ]);
  for (const [index, chip] of chipNodes().entries()) {
    expect(chip).toBe(before[index]);
  }
  target.querySelector('button')?.click();
  expect(selected).toEqual(['s1']);
});
