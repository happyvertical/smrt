import { createDataSurfaceRegistry } from '@happyvertical/smrt-ui/data';
import { WEBMCP_TOOL_EFFECT } from '@happyvertical/smrt-web/webmcp-page-tools';
import { render } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import { spanishMessages } from '../../i18n/catalog.es.js';
import { listSurfaceDescriptor } from '../list-surface.svelte.js';
import type { WebMcpToolSpec } from '../webmcp.svelte.js';
import Fixture from './r68-registration.fixture.svelte';

const identity = { kind: 'list' as const, surfaceId: 'product-captions' };
const english = { locale: 'en', messages: {} };
const spanish = { locale: 'es', messages: { ...spanishMessages } };
const toolSuffixes = [
  'list_form_controls',
  'inspect_form_control',
  'execute_form_control',
  'list_data_surfaces',
  'inspect_data_surface',
  'execute_data_surface_control',
] as const;

function mount(snapshot = english) {
  const registry = createDataSurfaceRegistry();
  const registerSurface = vi.spyOn(registry, 'register');
  const refresh = vi.fn(() => true);
  const tools: { spec: WebMcpToolSpec; signal?: AbortSignal }[] = [];
  document.modelContext = {
    registerTool(spec, options) {
      tools.push({ spec, signal: options?.signal });
    },
  };
  const view = render(Fixture, {
    props: { registry, initialSnapshot: snapshot, refresh },
  });
  return {
    registry,
    registerSurface,
    refresh,
    tools,
    setLocale: (snapshot: typeof english) =>
      view.component.changeSnapshot(snapshot),
    close: () => view.unmount(),
  };
}

afterEach(() => {
  delete document.modelContext;
});

it.each([
  english,
  spanish,
])('resolves the initial $locale list captions while preserving literal fields', async (snapshot) => {
  const fixture = mount(snapshot);
  try {
    await tick();
    const descriptor = fixture.registry.inspect(identity)?.descriptor;
    expect(descriptor?.label).toBe('ui.list_surface.find');
    expect(descriptor?.description).toBe('Sort');
    expect(descriptor?.columns.map(({ label }) => label)).toEqual([
      'ID',
      'SKU',
      'Álbum {labels}',
    ]);
    const controls = descriptor?.controls;
    expect(controls?.map(({ id }) => id)).toEqual([
      'refresh',
      'set-sorting',
      'find',
    ]);
    expect(controls?.map(({ label }) => label)).toEqual(
      snapshot.locale === 'es'
        ? ['Actualizar', 'Ordenar', 'Buscar']
        : ['Refresh', 'Sort', 'Find'],
    );
    expect(controls?.[2]?.description).toContain(
      snapshot.locale === 'es'
        ? 'por SKU o Álbum {labels}'
        : 'by SKU or Álbum {labels}',
    );
    expect(controls?.[2]?.description).toContain('{ text }');
    expect(controls?.[2]?.description).toContain('state.rows');
    expect(controls?.[1]?.description).toContain(
      "{ sorting: [{ columnId, direction: 'asc' | 'desc' }] }",
    );
    expect(controls?.[1]?.description).toContain('state.sort');

    const revision = fixture.registry.inspect(identity)?.revision ?? 0;
    const found = await fixture.registry.execute({
      version: 1,
      commandId: 'r68-find',
      identity,
      expectedRevision: revision,
      controlId: 'find',
      payload: { text: 'B-2' },
    });
    expect(found.ok).toBe(true);
    await fixture.setLocale(snapshot.locale === 'es' ? english : spanish);
    await tick();
    expect(fixture.registerSurface).toHaveBeenCalledTimes(1);
    expect(fixture.registry.inspect(identity)?.descriptor.controls).toEqual(
      controls,
    );
    expect(fixture.registry.inspect(identity)?.state).toMatchObject({
      find: { text: 'B-2', matches: 1 },
      sort: { columnId: 'sku', direction: 'asc' },
    });
  } finally {
    fixture.close();
  }
});

it('localizes exactly the six descriptions during initial Provider registration', async () => {
  const en = mount();
  await tick();
  const englishTools = [...en.tools];
  en.close();
  const es = mount(spanish);
  try {
    await tick();
    const spanishTools = [...es.tools];
    expect(spanishTools.map(({ spec }) => spec.name)).toEqual(
      toolSuffixes.map((suffix) => `smrt_ui_${suffix}`),
    );
    expect(spanishTools.map(({ spec }) => spec.description)).toEqual(
      toolSuffixes.map((suffix) => spanishMessages[`ui.webmcp_ui.${suffix}`]),
    );
    const protocol = ({ spec }: { spec: WebMcpToolSpec }) => ({
      name: spec.name,
      inputSchema: spec.inputSchema,
      annotations: spec.annotations,
      effect: Reflect.get(spec, WEBMCP_TOOL_EFFECT),
    });
    expect(spanishTools.map(protocol)).toEqual(englishTools.map(protocol));
    expect(spanishTools[2].spec.description).toContain(
      'requieren consentimiento',
    );
    expect(spanishTools[2].spec.description).toContain('`focus`');
    expect(spanishTools[2].spec.description).toContain(
      'nunca mueve el foco del teclado',
    );

    await es.setLocale(english);
    await tick();
    expect(es.tools).toEqual(spanishTools);
    expect(es.tools.every(({ signal }) => signal?.aborted === false)).toBe(
      true,
    );
  } finally {
    es.close();
  }
  expect(es.tools).toHaveLength(6);
  expect(es.tools.every(({ signal }) => signal?.aborted === true)).toBe(true);
});

it('keeps the bare descriptor callable without a component or snapshot', () => {
  const descriptor = listSurfaceDescriptor({
    surfaceId: 'bare-list',
    label: 'ui.list_surface.refresh',
    description: 'Description',
    columns: [{ id: 'sku', label: 'SKU', searchable: true }],
    rows: [],
    refresh: () => true,
  });
  expect(descriptor.label).toBe('ui.list_surface.refresh');
  expect(descriptor.controls.map(({ label }) => label)).toEqual([
    'Refresh',
    'Find',
  ]);
  expect(descriptor.controls[1].description).toContain('by SKU.');
});
