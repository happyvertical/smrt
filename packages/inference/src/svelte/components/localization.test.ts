// @vitest-environment jsdom
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { messageCatalog as agentCatalog } from '../../../../agents/src/i18n/catalog.js';
import AgentRunHistory from '../../../../agents/src/svelte/components/AgentRunHistory.svelte';
import AgentScheduleForm from '../../../../agents/src/svelte/components/AgentScheduleForm.svelte';
import AgentSettingsForm from '../../../../agents/src/svelte/components/AgentSettingsForm.svelte';
import ScheduleStatusBadge from '../../../../agents/src/svelte/components/ScheduleStatusBadge.svelte';
import { messageCatalog as jobCatalog } from '../../../../jobs/src/i18n/catalog.js';
import JobStatusBadge from '../../../../jobs/src/svelte/components/JobStatusBadge.svelte';
import { messageCatalog as personaCatalog } from '../../../../personas/src/i18n/catalog.js';
import DirectiveReviewQueue from '../../../../personas/src/svelte/components/DirectiveReviewQueue.svelte';
import { messageCatalog as promptCatalog } from '../../../../prompts/src/i18n/catalog.js';
import PromptSettingsPanel from '../../../../prompts/src/svelte/components/PromptSettingsPanel.svelte';
import { findFusionDefinitionIssues } from '../../config.js';
import { messageCatalog as inferenceCatalog } from '../../i18n/catalog.js';
import { withInferencePresentation } from '../../i18n/presentation.js';
import { AUTO_TIER } from '../../tier-request.js';
import Harness from './__tests__/LocalizationHarness.svelte';
import InferenceAliasEditor from './InferenceAliasEditor.svelte';
import InferenceDefaultView from './InferenceDefaultView.svelte';
import InferenceFusionList from './InferenceFusionList.svelte';
import InferenceSettingsPanel from './InferenceSettingsPanel.svelte';
import InferenceTierRow from './InferenceTierRow.svelte';
import InferenceTranscriptSettings from './InferenceTranscriptSettings.svelte';
import InferenceUsageTable from './InferenceUsageTable.svelte';

const catalogs = [
  inferenceCatalog,
  promptCatalog,
  agentCatalog,
  jobCatalog,
  personaCatalog,
];
function snapshot(locale: string) {
  return {
    locale,
    messages: Object.fromEntries(
      catalogs.flatMap((c) =>
        c.messages
          .filter((m) => m.locale === locale)
          .map((m) => [m.key, m.template]),
      ),
    ),
  };
}
const mounted: ReturnType<typeof mount>[] = [];
function render(
  panel: any,
  panelProps: Record<string, unknown>,
  locale = 'en',
) {
  const target = document.createElement('div');
  document.body.append(target);
  const harness = mount(Harness, {
    target,
    props: { panel, panelProps, snapshot: snapshot(locale) },
  });
  mounted.push(harness);
  flushSync();
  return {
    target,
    switchLocale(locale: string) {
      harness.switchLocale(snapshot(locale));
      flushSync();
    },
  };
}
afterEach(async () => {
  for (const component of mounted.splice(0)) await unmount(component);
  document.body.innerHTML = '';
});

describe('owned interface localization', () => {
  it('keeps the canonical auto request identity beside translated explanatory copy', () => {
    const onSaveDefaultTier = vi.fn();
    const view = render(InferenceSettingsPanel, {
      advancedOpen: true,
      defaultTier: {
        effectiveTier: 'good',
        appTier: 'good',
        supplyingLevel: 'config',
      },
      onSaveDefaultTier,
    });
    const code = view.target.querySelector('h3 code');
    expect(code?.textContent).toBe(AUTO_TIER);
    expect(code?.textContent).toBe('auto');
    expect(code?.parentElement?.textContent).toBe('auto default tier');
    view.switchLocale('es');
    expect(code?.textContent).toBe('auto');
    expect(code?.parentElement?.textContent).toBe('auto nivel predeterminado');
    expect(view.target.textContent).toContain('auto se resuelve como');
    const select = view.target.querySelector<HTMLSelectElement>(
      'select[name="autoTier"]',
    );
    expect(select?.value).toBe('good');
    select?.form?.dispatchEvent(
      new Event('submit', { bubbles: true, cancelable: true }),
    );
    expect(onSaveDefaultTier).toHaveBeenCalledWith({
      scope: 'app',
      tier: 'good',
    });
  });
  it('localizes tier display labels while preserving submitted wire values', () => {
    const onSaveDefaults = vi.fn();
    const view = render(
      InferenceDefaultView,
      {
        defaults: { mode: 'off', defaultTier: 'good' },
        providers: [],
        discoveredModels: [],
        busy: false,
        onSaveDefaults,
      },
      'es',
    );
    const select = view.target.querySelector<HTMLSelectElement>(
      '[name="defaultTier"]',
    )!;
    expect(select.value).toBe('good');
    expect(select.selectedOptions[0].textContent).toBe('bueno');
    view.target
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    expect(onSaveDefaults).toHaveBeenCalledWith({
      mode: 'off',
      defaultTier: 'good',
    });
  });
  it('compact wizard variant: one Save stores the choices then the key; advanced fields sit behind More options', async () => {
    const calls: string[] = [];
    const view = render(InferenceDefaultView, {
      defaults: {},
      providers: [
        {
          id: 'openai',
          label: 'OpenAI',
          kind: 'provider',
          requiresApiKey: true,
        },
      ],
      discoveredModels: [],
      busy: false,
      compact: true,
      onSaveDefaults: (c: unknown) =>
        calls.push(`defaults:${JSON.stringify(c)}`),
      onSaveKey: async (c: { key: string }) => {
        calls.push(`key:${c.key}`);
      },
    });
    const q = (sel: string) => view.target.querySelector<HTMLElement>(sel);
    expect(q('[name="baseUrl"]')).toBeNull();
    expect(q('[name="defaultTier"]')).toBeNull();
    expect(view.target.textContent).not.toContain('default tier');
    const select = q('[name="provider"]') as HTMLSelectElement;
    select.value = 'openai';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    flushSync();
    const key = q('[name="apiKey"]') as HTMLInputElement;
    key.value = 'sk-test';
    key.dispatchEvent(new Event('input', { bubbles: true }));
    flushSync();
    [...view.target.querySelectorAll('button')]
      .find((b) => b.textContent?.trim() === 'More options')!
      .click();
    flushSync();
    expect(view.target.textContent).toContain('Default tier');
    q('form')!.dispatchEvent(
      new Event('submit', { bubbles: true, cancelable: true }),
    );
    await new Promise((r) => setTimeout(r, 0));
    expect(calls).toEqual([
      'defaults:{"mode":"byo","defaultTier":"good","provider":"openai"}',
      'key:sk-test',
    ]);
  });
  it('switches prompt controls after mount without translating content or losing edits', () => {
    const view = render(PromptSettingsPanel, {
      prompts: [
        {
          key: 'billing.invoice',
          description: 'Invoice drafts',
          effectiveTemplate: 'Draft invoice for {customer}',
          supplyingLevel: 'default',
        },
      ],
      showApp: true,
      appEditable: true,
      onSave() {},
    });
    const area = view.target.querySelector<HTMLTextAreaElement>(
      '[name="tenantTemplate"]',
    )!;
    area.value = 'User draft {customer}';
    area.dispatchEvent(new Event('input', { bubbles: true }));
    flushSync();
    view.switchLocale('es');
    expect(view.target.textContent).toContain('Personalización del inquilino');
    expect(view.target.textContent).toContain(
      'Valor predeterminado del registro',
    );
    expect(view.target.textContent).toContain('Invoice drafts');
    expect(view.target.textContent).toContain('Draft invoice for {customer}');
    expect(area.value).toBe('User draft {customer}');
    expect(area.getAttribute('aria-label')).toBe(
      'Personalización del inquilino',
    );
    view.switchLocale('en');
    expect(view.target.textContent).toContain('Tenant override');
  });
  it('preserves custom prompt labels while localizing empty and loading controls', () => {
    const view = render(
      PromptSettingsPanel,
      { emptyMessage: 'Host empty message' },
      'es',
    );
    expect(view.target.textContent?.trim()).toBe('Host empty message');
    const form = render(AgentScheduleForm, { loading: true }, 'es');
    expect(form.target.textContent).toContain('Guardando...');
    expect(form.target.textContent).toContain('Todos los días a medianoche');
    expect(
      form.target
        .querySelector('button[type="submit"]')
        ?.hasAttribute('disabled'),
    ).toBe(true);
  });
  it('switches mode maps, error messages, and candidate accessibility labels', async () => {
    const defaults = render(InferenceDefaultView, {
      defaults: { provider: 'openai' },
      providers: [
        {
          id: 'openai',
          label: 'OpenAI',
          kind: 'provider',
          requiresApiKey: true,
        },
      ],
      discoveredModels: [],
      busy: false,
      onTestConnection: async () => {
        throw new Error('upstream');
      },
    });
    expect(defaults.target.textContent).toContain('Bring your own key');
    defaults.switchLocale('es');
    expect(defaults.target.textContent).toContain('Usar su propia clave');
    expect(defaults.target.textContent).toContain('OpenAI');
    [...defaults.target.querySelectorAll('button')]
      .find((b) => b.textContent?.includes('Probar conexión'))!
      .click();
    await Promise.resolve();
    await Promise.resolve();
    flushSync();
    expect(defaults.target.textContent).toContain('Fallido:');
    expect(defaults.target.textContent).toContain(
      'No se pudo ejecutar la prueba.',
    );
    defaults.switchLocale('en');
    expect(defaults.target.textContent).toContain('The test could not run.');
    const alias = render(
      InferenceAliasEditor,
      {
        alias: {
          name: 'customer-chain',
          source: 'app',
          candidates: [{ provider: 'openai', model: 'gpt-test' }],
        },
        editable: true,
        busy: false,
      },
      'es',
    );
    expect(
      alias.target.querySelector('[aria-label="Subir openai/gpt-test"]'),
    ).not.toBeNull();
    expect(alias.target.textContent).toContain('customer-chain');
  });
  it('switches package probe and validation prose while preserving raw details and identifiers', async () => {
    const detail =
      'https://local.test/models answered 401 (credential rejected)';
    const probe = render(InferenceDefaultView, {
      defaults: { provider: 'openai' },
      providers: [
        {
          id: 'openai',
          label: 'OpenAI',
          kind: 'provider',
          requiresApiKey: true,
        },
      ],
      discoveredModels: [],
      busy: false,
      onTestConnection: async () =>
        withInferencePresentation({ reachable: false, detail }, 'detail'),
    });
    [...probe.target.querySelectorAll('button')]
      .find((b) => b.textContent?.includes('Test connection'))!
      .click();
    await Promise.resolve();
    await Promise.resolve();
    flushSync();
    expect(probe.target.textContent).toContain(detail);
    probe.switchLocale('es');
    expect(probe.target.textContent).toContain(
      'https://local.test/models respondió 401 (credencial rechazada)',
    );
    probe.switchLocale('en');
    expect(probe.target.textContent).toContain(detail);
    const issue = findFusionDefinitionIssues(
      null,
      'fusions.user-choice',
      undefined,
    )[0];
    const view = render(InferenceFusionList, {
      fusions: [
        {
          name: 'user-choice',
          source: 'config',
          editable: false,
          definition: {},
          issues: [
            issue,
            { path: 'user', message: 'User diagnostic {original}' },
            { path: 'unknown', message: 'Customer must be an object' },
            { path: 'unknown', message: issue.message },
            withInferencePresentation(
              {
                path: 'fusions.user-choice.seats[0]',
                message:
                  'fusions.user-choice.seats[0].target must be a tier name or a target ({ alias }, { candidates } or { provider, model })',
              },
              'message',
            ),
          ],
        },
      ],
      editable: false,
      busy: false,
    });
    view.switchLocale('es');
    expect(view.target.textContent).toContain(
      'fusions.user-choice debe ser un objeto con mode y seats',
    );
    expect(view.target.textContent).toContain('User diagnostic {original}');
    expect(view.target.textContent).toContain('Customer must be an object');
    expect(view.target.textContent).toContain(issue.message);
    expect(view.target.textContent).toContain(
      '({ alias }, { candidates } o { provider, model })',
    );
    expect(issue.message).toBe(
      'fusions.user-choice must be an object with mode and seats',
    );
  });
  it('preserves unknown diagnostics and exact stock host messages across locale changes', async () => {
    const raw = 'The test could not run.';
    const view = render(InferenceAliasEditor, {
      alias: {
        name: 'raw',
        source: 'app',
        candidates: [{ provider: 'openai' }],
      },
      editable: false,
      busy: false,
      onTestCandidate: async () => ({ reachable: false, detail: raw }),
    });
    view.target.querySelector('button')!.click();
    await Promise.resolve();
    await Promise.resolve();
    flushSync();
    const panel = render(InferenceSettingsPanel, {
      message: 'Saved.',
      error: 'Ana is not signed in.',
    });
    for (const locale of ['es', 'en']) {
      view.switchLocale(locale);
      panel.switchLocale(locale);
      expect(view.target.textContent).toContain(raw);
      expect(view.target.textContent).toContain(
        locale === 'es' ? 'Fallido:' : 'Failed:',
      );
      expect(panel.target.textContent).toContain('Saved.');
      expect(panel.target.textContent).toContain('Ana is not signed in.');
    }
    const history = render(AgentRunHistory, {
      history: [
        {
          id: 'run',
          agentType: 'Test',
          status: 'failed',
          startedAt: null,
          completedAt: null,
          durationMs: null,
        },
      ],
    });
    history.switchLocale('es');
    expect(history.target.textContent).toContain('Fallido');
    expect(history.target.textContent).not.toContain('Fallidos');
    history.switchLocale('en');
    expect(history.target.textContent).toContain('Failed');
  });
  it('localizes status vocabularies and uses an explicit unknown fallback', () => {
    const job = render(JobStatusBadge, { status: 'running' }, 'es');
    expect(job.target.textContent).toContain('En ejecución');
    job.switchLocale('en');
    expect(job.target.textContent).toContain('Running');
    expect(
      render(JobStatusBadge, { status: 'future-status' }, 'es').target
        .textContent,
    ).toContain('Desconocido');
    expect(
      render(ScheduleStatusBadge, { status: 'paused' }, 'es').target
        .textContent,
    ).toContain('En pausa');
    const persona = render(
      DirectiveReviewQueue,
      {
        proposals: [
          {
            id: 'p',
            status: 'pending',
            personaName: 'Custom persona',
            rationale: 'User rationale',
            currentInstructions: '',
            proposedInstructions: 'User instruction',
            confidence: 0.85,
          },
        ],
      },
      'es',
    );
    expect(persona.target.textContent).toContain('Pendiente');
    expect(persona.target.textContent).toContain('de confianza');
    expect(persona.target.textContent).not.toContain('{value}');
    expect(persona.target.textContent).toContain('User rationale');
    expect(persona.target.textContent).toContain('(ninguna)');
  });
  it('translates generated field validation with preserved schema labels', () => {
    const view = render(
      AgentSettingsForm,
      {
        config: {},
        schema: {
          fields: [
            {
              id: 'title',
              label: 'Custom field',
              type: 'text',
              required: true,
            },
          ],
        },
        onSave: async () => {},
      },
      'es',
    );
    view.target
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    flushSync();
    expect(view.target.textContent).toContain('Custom field es obligatorio');
    view.switchLocale('en');
    expect(view.target.textContent).toContain('Custom field is required');
  });
  it('formats transcript percentages and plural retention using the active locale', () => {
    const view = render(
      InferenceTranscriptSettings,
      {
        settings: {
          enabled: true,
          sample: 0.125,
          maxBytes: 12345,
          retentionDays: 1,
          supplyingLevel: 'config',
          promptOverrides: ['p'],
        },
        editable: false,
        busy: false,
      },
      'es',
    );
    expect(view.target.textContent).toContain('1 día');
    expect(view.target.textContent).toContain('12,5');
    expect(view.target.textContent).toContain('1 clave de prompt.');
    expect(view.target.textContent).toContain('Configuración');
    view.switchLocale('en');
    expect(view.target.textContent).toContain('1 day');
    expect(view.target.textContent).toContain('12.5');
  });
});

it('localizes known fusion shadow sources and leaves foreign values literal', () => {
  const view = render(
    InferenceFusionList,
    {
      fusions: [
        {
          name: 'literal fusion',
          source: 'app',
          shadows: ['registry', 'config', 'inference.interface.save'],
          description: 'Opaque {description}',
          definition: {},
        },
      ],
      editable: false,
      busy: false,
    },
    'es',
  );
  const messages = snapshot('es').messages;
  expect(view.target.textContent).toContain(
    [
      messages['inference.interface.source_registry'],
      messages['inference.interface.source_config'],
      'inference.interface.save',
    ].join(', '),
  );
  expect(view.target.textContent).toContain('Opaque {description}');
});

it('keeps arbitrary usage dimension keys literal even when they name a message or prototype member', () => {
  const view = render(
    InferenceUsageTable,
    {
      busy: false,
      usage: {
        by: ['model', 'inference.interface.save', 'toString'],
        buckets: [
          {
            key: {
              model: 'literal-model',
              'inference.interface.save': 'opaque-value',
              toString: 'literal-prototype-name',
            },
            calls: 1,
            totalTokens: 10,
            estimatedCost: 0,
          },
          {
            key: {
              model: 'second row',
              'inference.interface.save': 'second value',
            },
            calls: 1,
            totalTokens: 5,
            estimatedCost: 0,
          },
        ],
      },
    },
    'es',
  );
  const headings = [...view.target.querySelectorAll('thead th')].map(
    (th) => th.textContent,
  );
  expect(headings.slice(0, 3)).toEqual([
    snapshot('es').messages['inference.interface.model'],
    'inference.interface.save',
    'toString',
  ]);
  expect(view.target.textContent).toContain('opaque-value');
  expect(view.target.textContent).toContain('literal-prototype-name');
  expect(
    view.target.querySelector('tbody tr:last-child td:nth-child(3)')
      ?.textContent,
  ).toBe(snapshot('es').messages['inference.interface.unattributed']);
});

it('preserves exact host tier captions and typed persisted model names', () => {
  const view = render(
    InferenceTierRow,
    {
      row: {
        tier: 'good',
        effectiveTarget: { provider: 'openai', model: 'default model' },
        effectiveLabel: 'openai/default model',
        appRevertLabel: 'Alias custom host caption',
        inheritedLabel: 'Fusion custom host caption',
      },
      scope: 'tenant',
      busy: false,
      aliases: [],
      fusions: [],
    },
    'es',
  );
  expect(view.target.textContent).toContain('openai/default model');
  expect(view.target.textContent).toContain('Fusion custom host caption');
  const app = render(
    InferenceTierRow,
    {
      row: {
        tier: 'good',
        effectiveLabel: 'Fusion author-owned caption',
        appRevertLabel: 'Alias custom host caption',
      },
      scope: 'app',
      busy: false,
      aliases: [],
      fusions: [],
    },
    'es',
  );
  expect(app.target.textContent).toContain('Fusion author-owned caption');
  expect(app.target.textContent).toContain('Alias custom host caption');
});
