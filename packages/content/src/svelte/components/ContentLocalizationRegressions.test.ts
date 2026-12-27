// @vitest-environment jsdom
import { render, screen, userEvent } from '@happyvertical/smrt-vitest/svelte';
import { beforeEach, expect, it, vi } from 'vitest';
import { spanishMessages } from '../../i18n/spanish.js';
import { evaluateContentPublishReadiness } from '../../publish-readiness.js';
import Fixture from './__tests__/content-enum-localization-harness.svelte';
import ContentContributionPortal from './ContentContributionPortal.svelte';
import ContentContributorManager from './ContentContributorManager.svelte';
import ContentCorrectionsTool from './ContentCorrectionsTool.svelte';
import ContentEditor from './ContentEditor.svelte';
import ContentGovernancePanel from './ContentGovernancePanel.svelte';
import ContentListLifecyclePanel from './ContentListLifecyclePanel.svelte';
import ContentTransparencyReport from './ContentTransparencyReport.svelte';

const api = vi.hoisted(() => ({
  contents: {} as Record<string, ReturnType<typeof vi.fn>>,
}));
vi.mock('../../mock-smrt-client', () => ({ createClient: () => api }));
const correction = {
  id: 'correction',
  status: 'published',
  summary: 'published',
};
const requirements = [
  {
    policyKey: 'facts',
    label: 'failed',
    blocking: false,
    missing: false,
    satisfied: false,
    latestStatus: 'failed',
  },
];
beforeEach(() => {
  for (const [method, data] of Object.entries({
    getFacts: { facts: [], factIds: [], factLinks: [] },
    getCorrections: [
      correction,
      {
        id: 'unknown-correction',
        status: 'vendor-correction',
        summary: 'Unknown correction',
      },
    ],
    getReviews: [
      {
        id: 'review',
        policyKey: 'flagged',
        status: 'flagged',
        summary: 'flagged',
        findings: [
          { severity: 'warning', title: 'warning' },
          { severity: 'vendor-severity', title: 'Custom' },
        ],
      },
    ],
    getVersions: [],
    getGovernanceDefinitions: {},
    getGovernanceState: {
      isGoverned: true,
      factLinkingEnabled: false,
      transparencyEnabled: false,
      reviewPolicies: [],
      reviewProfiles: [
        {
          profileKey: 'publication',
          label: 'Host profile',
          ready: true,
          complete: false,
          requirements,
        },
      ],
    },
    getFactAudit: {
      counts: {
        total: 0,
        supported: 0,
        unsupported: 0,
        contradicted: 0,
        needs_review: 0,
      },
      claims: [],
      resourceClaims: [],
      warnings: [],
    },
    getTransparencyPreview: null,
    getPublishedTransparency: null,
  }))
    api.contents[method] = vi.fn(async () => ({ data }));
});
async function switchLocale() {
  await userEvent.click(screen.getByRole('button', { name: 'Switch locale' }));
}

it.each([
  ContentCorrectionsTool,
  ContentGovernancePanel,
])('keeps correction CSS canonical across mounted locales (%#)', async (component) => {
  const { container } = render(Fixture, {
    component,
    componentProps: { contentId: 'content-1', reviewProfileKey: 'publication' },
  });
  const pill = () => container.querySelector('[class*="__pill--published"]');
  await vi.waitFor(() => expect(pill()).toHaveTextContent('Published'));
  await switchLocale();
  expect(pill()).toHaveTextContent('Publicado');
  expect(container.textContent).toContain('published'); // authored summary
  expect(
    container.querySelector('[class*="__pill--vendor-correction"]'),
  ).toHaveTextContent('vendor-correction');
  await switchLocale();
  expect(pill()).toHaveTextContent('Published');
  expect(correction.status).toBe('published');
});

it('localizes governance requirement, review and severity codes while preserving authored labels and custom severity', async () => {
  const { container } = render(Fixture, {
    component: ContentGovernancePanel,
    componentProps: { contentId: 'content-1', reviewProfileKey: 'publication' },
  });
  await vi.waitFor(() =>
    expect(container.textContent).toContain('Latest status: Failed'),
  );
  expect(
    container.querySelector(
      '.smrt-content-governance-panel__review-card-header [data-smrt-part="badge"]',
    ),
  ).toHaveTextContent('Flagged');
  await switchLocale();
  expect(container.textContent).toContain('Último estado: Fallido');
  expect(
    container.querySelector(
      '.smrt-content-governance-panel__review-card-header [data-smrt-part="badge"]',
    ),
  ).toHaveTextContent('Señalado');
  expect(
    container.querySelector(
      '.smrt-content-governance-panel__review-finding [data-smrt-part="badge"]',
    ),
  ).toHaveTextContent('Advertencia');
  expect(container.textContent).toContain('vendor-severity');
  expect(container.textContent).toContain(
    'Sin requisitos bloqueantes pendientes',
  );
  expect(container.textContent).toContain('flagged');
  await switchLocale();
  expect(container.textContent).toContain('Latest status: Failed');
  expect(requirements[0].latestStatus).toBe('failed');
});

it.each([
  'failed',
  'flagged',
  'waived',
  'passed',
  'vendor-status',
])('translates readiness enum identity %s without changing policy or user label', (status) => {
  const profile = {
    profileKey: 'publication',
    ready: false,
    complete: false,
    requirements: [
      { ...requirements[0], blocking: true, latestStatus: status },
    ],
  };
  const translate = (key: string, vars?: Record<string, unknown>) =>
    (spanishMessages[key] ?? key).replace(/\{(\w+)\}/g, (_, name) =>
      String(vars?.[name] ?? ''),
    );
  const result = evaluateContentPublishReadiness({
    status: 'published',
    contentId: 'content-1',
    reviewProfileKey: 'publication',
    reviewProfiles: [profile],
    enforce: true,
    translate,
  });
  const labels: Record<string, string> = {
    failed: 'Fallido',
    flagged: 'Señalado',
    waived: 'Exento',
    passed: 'Aprobado',
  };
  expect(result?.details).toEqual([`failed: ${labels[status] ?? status}`]);
  expect(result?.disableSave).toBe(true);
  expect(profile.requirements[0].latestStatus).toBe(status);
});

it('localizes transparency review codes, retaining custom tokens and user summaries', async () => {
  const transparency = {
    generation: { aiAssisted: false },
    versionHistory: [],
    factsUsed: [],
    references: [],
    otherExtractedFacts: [],
    corrections: [],
    reviews: [
      { id: 'one', status: 'flagged', summary: 'flagged' },
      { id: 'two', status: 'vendor-status' },
    ],
  };
  const { container } = render(Fixture, {
    component: ContentTransparencyReport,
    componentProps: { transparency },
  });
  expect(
    container.querySelector(
      '.smrt-content-transparency-report__item-card-header span',
    ),
  ).toHaveTextContent('Flagged');
  await switchLocale();
  expect(
    container.querySelector(
      '.smrt-content-transparency-report__item-card-header span',
    ),
  ).toHaveTextContent('Señalado');
  expect(container.textContent).toContain('vendor-status');
  expect(container.textContent).toContain('flagged');
  await switchLocale();
  expect(
    container.querySelector(
      '.smrt-content-transparency-report__item-card-header span',
    ),
  ).toHaveTextContent('Flagged');
  expect(transparency.reviews[0].status).toBe('flagged');
});

it('localizes contributor trust while emitting canonical saved values and preserving user names', async () => {
  const onSave = vi.fn();
  const { container } = render(Fixture, {
    component: ContentContributorManager,
    componentProps: {
      contributors: [
        {
          id: 'one',
          trustLevel: 'standard',
          name: 'standard',
          email: 'reader@example.com',
        },
        { id: 'two', trustLevel: 'vendor-trust', name: 'Custom' },
      ],
      onSave,
    },
  });
  expect(container.textContent).toContain('Standard');
  await switchLocale();
  expect(container.textContent).toContain('Estándar');
  expect(container.textContent).toContain('vendor-trust');
  expect(container.textContent).toContain('standard');
  await switchLocale();
  await userEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]);
  const form = container.querySelector('form');
  if (!form) throw Error('Missing contributor form');
  form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  expect(onSave).toHaveBeenCalledWith(
    expect.objectContaining({ trustLevel: 'standard', name: 'standard' }),
  );
});

it.each([
  'submitted',
  'vendor-status',
])('localizes selected contribution status %s without altering selection callbacks', async (status) => {
  const contribution = { id: 'one', status, title: 'submitted' };
  const onSelect = vi.fn();
  const { container } = render(Fixture, {
    component: ContentContributionPortal,
    componentProps: { contributions: [contribution], onSelect },
  });
  const badge = () =>
    container.querySelector(
      '.smrt-content-contribution-portal__detail [data-smrt-part="badge"]',
    ) ??
    container.querySelectorAll('.smrt-content-contribution-portal__pill')[1];
  expect(badge()).toHaveTextContent(
    status === 'submitted' ? 'Submitted' : status,
  );
  await switchLocale();
  expect(badge()).toHaveTextContent(
    status === 'submitted' ? 'Enviado' : status,
  );
  await userEvent.click(screen.getByRole('button', { name: /submitted/ }));
  expect(onSelect).toHaveBeenCalledWith(contribution);
  await switchLocale();
  expect(badge()).toHaveTextContent(
    status === 'submitted' ? 'Submitted' : status,
  );
});

it('localizes editor evidence codes while retaining canonical status classes and custom evidence', async () => {
  const { container } = render(Fixture, {
    component: ContentEditor,
    componentProps: {
      contentId: 'new',
      hideChat: true,
      content: {
        title: 'Host',
        references: [{ id: 'ref', title: 'supports' }],
        referenceIds: ['ref'],
      },
      factAudit: {
        counts: { total: 0 },
        claims: [],
        warnings: [],
        resourceClaims: [
          { id: 'one', sourceId: 'ref', status: 'supports', quote: 'supports' },
          {
            id: 'two',
            sourceId: 'ref',
            status: 'vendor-evidence',
            quote: 'Custom',
          },
        ],
      },
      onSave: vi.fn(),
      onCancel: vi.fn(),
    },
  });
  expect(
    container.querySelector('.smrt-content-editor__resource-claim-body dd'),
  ).toHaveTextContent('Supports');
  await switchLocale();
  expect(
    container.querySelector('.smrt-content-editor__resource-claim-body dd'),
  ).toHaveTextContent('Respalda');
  expect(
    container.querySelector('.smrt-content-editor__evidence-status--supports'),
  ).not.toBeNull();
  expect(container.textContent).toContain('vendor-evidence');
  expect(container.textContent).toContain('supports');
  await switchLocale();
  expect(
    container.querySelector('.smrt-content-editor__resource-claim-body dd'),
  ).toHaveTextContent('Supports');
});

it.each([
  2, 10000,
])('requires the exact displayed canonical count for deletion at supported count %i in en/es/en', async (count) => {
  const identity = { surfaceId: 'content-list', kind: 'table' as const };
  const result = (phase: 'preview' | 'apply') => ({
    version: 1,
    requestId: 'request',
    identity,
    actionId: 'permanent-delete',
    phase,
    ok: true,
    confirmationToken: 'token',
    details: {
      count,
      accepted: count,
      skipped: 0,
      failed: 0,
      representativeLabels: [],
    },
  });
  const preview = vi.fn(async () => result('preview')),
    apply = vi.fn(async () => result('apply'));
  const { container } = render(Fixture, {
    component: ContentListLifecyclePanel,
    componentProps: {
      binding: {
        client: { preview, apply },
        identity,
        maxSelectionSize: count,
      },
      mode: 'trash',
      selectedRowIds: Array.from({ length: count }, (_, i) => `row-${i}`),
      viewKey: 'trash',
      oncomplete: vi.fn(),
    },
  });
  await userEvent.click(
    screen.getByRole('button', { name: 'Delete selected permanently' }),
  );
  await vi.waitFor(() =>
    expect(document.querySelector('input[inputmode="numeric"]')).not.toBeNull(),
  );
  const input = document.querySelector(
    'input[inputmode="numeric"]',
  ) as HTMLInputElement;
  for (const locale of ['en', 'es', 'en']) {
    const expected =
      locale === 'en'
        ? `Type ${count} to confirm`
        : `Escribe ${count} para confirmar`;
    expect(document.body.textContent).toContain(expected);
    if (count === 10000)
      expect(document.body.textContent).toContain(
        locale === 'en'
          ? 'The server resolved 10,000'
          : 'El servidor resolvió 10.000',
      );
    const confirm = screen.getByRole('button', {
      name: new RegExp(`^${locale === 'en' ? 'Confirm' : 'Confirmar'} `),
    }) as HTMLButtonElement;
    for (const invalid of [
      String(count + 1),
      `${count}x`,
      new Intl.NumberFormat(locale).format(count),
    ]) {
      if (invalid === String(count)) continue;
      await userEvent.clear(input);
      await userEvent.type(input, invalid);
      expect(confirm.disabled).toBe(true);
      expect(apply).not.toHaveBeenCalled();
    }
    await userEvent.clear(input);
    await userEvent.type(input, String(count));
    expect(confirm.disabled).toBe(false);
    await switchLocale();
  }
  // Spanish again after three switches; approval still uses the exact raw token.
  await userEvent.click(screen.getByRole('button', { name: /^Confirmar / }));
  await vi.waitFor(() => expect(apply).toHaveBeenCalledTimes(1));
});

it('describes completed blocking checks distinctly from blocked checks in Spanish', () => {
  expect(spanishMessages['content.content_governance_panel.dynamic_43']).toBe(
    'Sin requisitos bloqueantes pendientes',
  );
  expect(spanishMessages['content.content_governance_panel.dynamic_44']).toBe(
    'Incidencias bloqueantes',
  );
});

it('localizes transparency kind and relationship identities, separating absent fallbacks from custom equal text', async () => {
  const relationships = [
    ['supports', 'Supports', 'Respalda'],
    ['contradicts', 'Contradicts', 'Contradice'],
    ['referenced_in', 'Referenced in', 'Referenciado en'],
    ['related', 'Related', 'Relacionado'],
    ['extracted_from', 'Extracted from', 'Extraído de'],
    [undefined, 'linked', 'vinculado'],
    [null, 'linked', 'vinculado'],
    ['', 'linked', 'vinculado'],
    ['linked', 'linked', 'linked'],
    ['vendor-relationship', 'vendor-relationship', 'vendor-relationship'],
    ['manual', 'manual', 'manual'],
    ['toString', 'toString', 'toString'],
  ] as const;
  const kinds = [
    ['manual', 'Manual', 'Manual'],
    ['draft', 'Draft', 'Borrador'],
    ['review', 'Review', 'Revisión'],
    ['publication', 'Publication', 'Publicación'],
    ['correction', 'Correction', 'Corrección'],
    ['auto-generated', 'Auto-generated', 'Generado automáticamente'],
    [undefined, 'Manual', 'Manual'],
    [null, 'Manual', 'Manual'],
    ['', 'Manual', 'Manual'],
    ['vendor-kind', 'vendor-kind', 'vendor-kind'],
    ['supports', 'supports', 'supports'],
    ['__proto__', '__proto__', '__proto__'],
  ] as const;
  const transparency = {
    generation: { aiAssisted: false },
    references: [],
    otherExtractedFacts: [],
    corrections: [],
    reviews: [],
    factsUsed: relationships.map(([relationship], index) => ({
      id: `fact-${index}`,
      textRaw: `fact-${index}`,
      relationship,
    })),
    versionHistory: kinds.map(([kind], index) => ({
      id: `version-${index}`,
      version: index,
      kind,
      summary: 'publication',
    })),
  };
  const original = JSON.stringify(transparency);
  const { container } = render(Fixture, {
    component: ContentTransparencyReport,
    componentProps: { transparency },
  });
  for (const column of [1, 2, 1] as const) {
    for (const [index, row] of relationships.entries()) {
      const label = Array.from(container.querySelectorAll('strong'))
        .find((node) => node.textContent === `fact-${index}`)
        ?.parentElement?.querySelector('span');
      expect(label).toHaveTextContent(row[column]);
    }
    const versions = container.querySelectorAll(
      '.smrt-content-transparency-report__item-card-header span',
    );
    for (const [index, row] of kinds.entries())
      expect(versions[index]?.textContent?.split(' · ')[0]).toBe(row[column]);
    expect(JSON.stringify(transparency)).toBe(original);
    expect(container.textContent).toContain('publication'); // user-authored summary
    await switchLocale();
  }
});
