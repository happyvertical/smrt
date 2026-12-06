// @vitest-environment jsdom
import { createDataSurfaceRegistry } from '@happyvertical/smrt-ui/data-surface';
import { createI18nContext, type I18nStore } from '@happyvertical/smrt-ui/i18n';
import { render, screen } from '@happyvertical/smrt-vitest/svelte';
import { tick } from 'svelte';
import { describe, expect, it } from 'vitest';
import { messageCatalog } from '../i18n/catalog.js';
import Fixture from './components/assistant/__tests__/LocalizationFixture.svelte';
import producer from './components/assistant/__tests__/workflow-presenter.fixture.json';
import AssistantDock from './components/assistant/AssistantDock.svelte';
import { formatAssistantDockStatus } from './components/assistant/assistant-status.js';
import {
  type AssistantWorkflowRun,
  createInMemoryAssistantTransport,
  normalizeAssistantWorkflowRun,
} from './components/assistant/assistant-transport.js';
import { createAssistantDockController } from './components/assistant/create-assistant-dock-controller.svelte.js';

const snapshot = (locale: string) => ({
  locale,
  messages: {
    ...Object.fromEntries(
      messageCatalog.messages
        .filter((row) => row.locale === locale)
        .map((row) => [row.key, row.template]),
    ),
    'template_sveltekit.workflow.step.plan':
      locale === 'es' ? 'Preparar el plan' : 'Shape the plan',
    'template_sveltekit.workflow.note.checking':
      locale === 'es' ? 'Comprobando {currency}' : 'Checking {currency}',
  },
});
const run = (): AssistantWorkflowRun => ({
  runId: 'workflow/USD:1',
  status: 'checking',
  step: {
    index: 1,
    count: 2,
    name: 'Shape the plan',
    nameKey: 'template_sveltekit.workflow.step.plan',
  },
  note: 'Checking USD {amount}',
  noteKey: 'template_sveltekit.workflow.note.checking',
  noteVariables: { currency: 'USD {amount}' },
});
async function transportFor(workflow: AssistantWorkflowRun) {
  const transport = createInMemoryAssistantTransport();
  const thread = await transport.createThread('Literal host thread');
  transport.workflowRun = async () => workflow;
  return { transport, thread };
}
describe('active durable workflow presentation', () => {
  it('retains explicit hints through actual controller normalization and formats a presentation copy', async () => {
    const original = run();
    const { transport, thread } = await transportFor(original);
    const controller = createAssistantDockController({
      transport,
      registry: createDataSurfaceRegistry(),
    });
    await controller.openThread(thread.id);
    expect(controller.workflowRun).toEqual(original);
    expect(controller.status.label).toBe(
      'Thinking this through · Shape the plan (1/2) · Checking USD {amount}',
    );
    const i18n = createI18nContext(snapshot('es'));
    expect(
      formatAssistantDockStatus(
        controller.status,
        i18n.t,
        i18n.locale,
        i18n.hasMessage,
      ),
    ).toBe(
      'Analizando esto · Preparar el plan (1/2) · Comprobando USD {amount}',
    );
    expect(original).toEqual(run());
    expect(controller.workflowRun?.runId).toBe('workflow/USD:1');
    expect(controller.workflowRun?.status).toBe('checking');
    controller.dispose();
  });
  it('switches a mounted existing status without reloading or rewriting workflow data', async () => {
    const original = run();
    const { transport } = await transportFor(original);
    let store!: I18nStore;
    render(Fixture, {
      props: {
        view: AssistantDock,
        viewProps: {
          transport,
          registry: createDataSurfaceRegistry(),
          contextMode: 'server',
          conversations: 'single',
        },
        snapshot: snapshot('en'),
        onstore: (next) => {
          store = next;
        },
      },
    });
    await screen.findByText(
      'Thinking this through · Shape the plan (1/2) · Checking USD {amount}',
    );
    store.snapshot = snapshot('es');
    await tick();
    expect(
      screen.getByText(
        'Analizando esto · Preparar el plan (1/2) · Comprobando USD {amount}',
      ),
    ).toBeTruthy();
    expect(original).toEqual(run());
  });
  it('preserves same-English unhinted custom text and unknown dictionary keys', async () => {
    const original = run();
    delete original.step.nameKey;
    original.noteKey = 'constructor';
    const { transport } = await transportFor(original);
    render(Fixture, {
      props: {
        view: AssistantDock,
        viewProps: {
          transport,
          registry: createDataSurfaceRegistry(),
          contextMode: 'server',
          conversations: 'single',
        },
        snapshot: snapshot('es'),
      },
    });
    expect(
      await screen.findByText(
        'Analizando esto · Shape the plan (1/2) · Checking USD {amount}',
      ),
    ).toBeTruthy();
    expect(screen.queryByText('Preparar el plan')).toBeNull();
  });
  it('presents actual shell producer vectors through the controller without changing public state', async () => {
    const translated = Object.fromEntries(
      producer.messages
        .filter((row) => row.locale === 'es')
        .map((row) => [row.key, row.template]),
    );
    const i18n = createI18nContext({
      ...snapshot('es'),
      messages: { ...snapshot('es').messages, ...translated },
    });
    for (const vector of producer.vectors) {
      const original = normalizeAssistantWorkflowRun(vector);
      if (!original) throw new Error('Invalid actual presenter fixture');
      const { transport, thread } = await transportFor(original);
      const controller = createAssistantDockController({
        transport,
        registry: createDataSurfaceRegistry(),
      });
      await controller.openThread(thread.id);
      expect(controller.workflowRun).toEqual(vector);
      if (vector.status !== 'done') {
        const label = formatAssistantDockStatus(
          controller.status,
          i18n.t,
          i18n.locale,
          i18n.hasMessage,
        );
        expect(label).toContain(translated[vector.step.nameKey]);
        expect(label).toContain(translated[vector.noteKey]);
        expect(label).toMatch(/^Analizando esto · /);
      } else {
        expect(controller.status.workflow).toBeUndefined();
      }
      controller.dispose();
    }
  });

  it('bounds scalar hint dictionaries without exposing arbitrary metadata or interpreting markup', () => {
    const value = {
      ...run(),
      privateError: 'secret',
      noteVariables: {
        currency: '<img src=x onerror=alert(1)>',
        nested: {},
        invalid: Infinity,
        zero: 0,
        bool: false,
        empty: null,
      },
    };
    const normalized = normalizeAssistantWorkflowRun(value);
    if (!normalized) throw new Error('Invalid workflow fixture');
    expect(normalized).not.toHaveProperty('privateError');
    expect(normalized.noteVariables).toEqual({
      currency: '<img src=x onerror=alert(1)>',
      zero: 0,
      bool: false,
      empty: null,
    });
    expect(
      normalizeAssistantWorkflowRun({ ...value, status: 'unknown' }),
    ).toBeUndefined();
    expect(
      normalizeAssistantWorkflowRun({
        ...value,
        step: { ...value.step, count: NaN },
      }),
    ).toBeUndefined();
    const i18n = createI18nContext(snapshot('es'));
    expect(
      formatAssistantDockStatus(
        { state: 'working', label: 'literal', workflow: normalized },
        i18n.t,
        i18n.locale,
        i18n.hasMessage,
      ),
    ).toContain('<img src=x onerror=alert(1)>');
  });
});
