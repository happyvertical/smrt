import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';
import Harness from '../svelte/components/__tests__/LocalizationHarness.svelte';
import AliasEditor from '../svelte/components/InferenceAliasEditor.svelte';
import PromptHistory from '../svelte/components/InferencePromptHistory.svelte';
import { messageCatalog } from './catalog.js';

const snapshot = (locale: string) => ({
  locale,
  messages: Object.fromEntries(
    messageCatalog.messages
      .filter((m) => m.locale === locale)
      .map((m) => [m.key, m.template]),
  ),
});
describe('request-local SSR localization', () => {
  it('renders lazy interface messages in Spanish before importing or mounting a browser surface', () => {
    const props = {
      alias: { name: 'customer-chain', source: 'app', candidates: [] },
      editable: true,
      busy: false,
    };
    const spanish = render(Harness, {
      props: {
        panel: AliasEditor,
        panelProps: props,
        snapshot: snapshot('es'),
      },
    }).body;
    const english = render(Harness, {
      props: {
        panel: AliasEditor,
        panelProps: props,
        snapshot: snapshot('en'),
      },
    }).body;
    expect(spanish).toContain('Guardar alias');
    expect(spanish).toContain('Todavía no hay candidatos.');
    expect(spanish).toContain('customer-chain');
    expect(spanish).not.toContain('Save alias');
    expect(english).toContain('Save alias');
    expect(english).not.toContain('Guardar alias');
  });
});

it('renders actual recorded-history Spanish captions and accessible names in isolated SSR requests', () => {
  const panelProps = {
    onHistory: async () => ({ promptKey: 'literal.prompt', hashes: [] }),
    onCompare: async () => {
      throw new Error('not invoked by SSR');
    },
  };
  const es = render(Harness, {
    props: { panel: PromptHistory, panelProps, snapshot: snapshot('es') },
  }).body;
  const en = render(Harness, {
    props: { panel: PromptHistory, panelProps, snapshot: snapshot('en') },
  }).body;
  expect(es).toContain('Historial y comparación de instrucciones');
  expect(es).toContain('Valor del lado A');
  expect(es).toContain('Cargar historial de plantillas');
  expect(es).not.toContain('Prompt history and comparison');
  expect(en).toContain('Prompt history and comparison');
  expect(en).not.toContain('Historial y comparación de instrucciones');
});
