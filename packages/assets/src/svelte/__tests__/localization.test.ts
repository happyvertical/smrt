// @vitest-environment jsdom

import { validateMessagePlaceholders } from '@happyvertical/smrt-ui/i18n/catalog';
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { messageCatalog as analytics } from '../../../../analytics/src/i18n/catalog.js';
import AnalyticsSummary from '../../../../analytics/src/svelte/AnalyticsSummary.svelte';
import { messageCatalog as events } from '../../../../events/src/i18n/catalog.js';
import MeetingView from '../../../../events/src/svelte/components/MeetingView.svelte';
import { messageCatalog as features } from '../../../../features/src/i18n/catalog.js';
import { STANDARD_FEATURES } from '../../../../features/src/standard-features.js';
import FeatureSettingsPanel from '../../../../features/src/svelte/components/FeatureSettingsPanel.svelte';
import { standardFeatureCopy } from '../../../../features/src/svelte/strings.js';
import {
  defaultOptionLabel,
  effectiveStateLabel,
  inheritedOptionLabel,
} from '../../../../features/src/svelte/types.js';
import {
  describeImageAdjustments,
  imageAdjustVariants,
} from '../../../../images/src/adjust.js';
import { messageCatalog as images } from '../../../../images/src/i18n/catalog.js';
import { parseFaceOutline } from '../../../../images/src/photo-cutout-setup.js';
import ImageEditor from '../../../../images/src/svelte/components/ImageEditor.svelte';
import PhotoCutoutSetup from '../../../../images/src/svelte/components/PhotoCutoutSetup.svelte';
import { photoErrorText } from '../../../../images/src/svelte/strings.js';
import { messageCatalog as projects } from '../../../../projects/src/i18n/catalog.js';
import DevelopmentRequestList from '../../../../projects/src/svelte/components/DevelopmentRequestList.svelte';
import { messageCatalog as social } from '../../../../social/src/i18n/catalog.js';
import SocialAccountSettings from '../../../../social/src/svelte/components/SocialAccountSettings.svelte';
import { messageCatalog as support } from '../../../../support/src/i18n/catalog.js';
import CaseQueue from '../../../../support/src/svelte/components/CaseQueue.svelte';
import RoutingRationale from '../../../../support/src/svelte/components/RoutingRationale.svelte';
import { enumLabel as supportEnumLabel } from '../../../../support/src/svelte/strings.js';
import { messageCatalog as video } from '../../../../video/src/i18n/catalog.js';
import { messageCatalog as webhooks } from '../../../../webhooks/src/i18n/catalog.js';
import WebhookAdmin from '../../../../webhooks/src/svelte/WebhookAdmin.svelte';
import { messageCatalog as assets } from '../../i18n/catalog.js';
import ActionBar from '../ActionBar.svelte';
import AssetToolbar from '../AssetToolbar.svelte';
import Harness from './media-localization-harness.svelte';

const catalogs = [
  assets,
  images,
  video,
  social,
  analytics,
  events,
  projects,
  support,
  features,
  webhooks,
];
const messages = (locale: string) =>
  Object.fromEntries(
    catalogs
      .flatMap((c) => c.messages)
      .filter((m) => m.locale === locale)
      .map((m) => [m.key, m.template]),
  );
const snapshot = (locale: string) => ({ locale, messages: messages(locale) });
let instance: ReturnType<typeof mount> | undefined;
afterEach(() => {
  if (instance) unmount(instance);
  instance = undefined;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});
function render(
  component: any,
  props: Record<string, unknown> = {},
  locale = 'en',
) {
  const target = document.createElement('div');
  document.body.append(target);
  const harness = mount(Harness, {
    target,
    props: { component, props, snapshot: snapshot(locale) },
  });
  instance = harness;
  flushSync();
  return {
    target,
    switchLocale: (locale: string) => {
      harness.switchSnapshot(snapshot(locale));
      flushSync();
    },
    overrideMessages: (locale: string, overrides: Record<string, string>) => {
      harness.switchSnapshot({
        locale,
        messages: { ...messages(locale), ...overrides },
      });
      flushSync();
    },
  };
}
describe('exact package inventories', () => {
  for (const catalog of catalogs)
    it(`${catalog.packageName} is deterministic with exact Spanish parity`, () => {
      const en = catalog.messages.filter((m) => m.locale === 'en');
      const es = catalog.messages.filter((m) => m.locale === 'es');
      expect(es.map((m) => m.key)).toEqual(en.map((m) => m.key));
      for (const m of en) {
        const translation = es.find((e) => e.key === m.key)!;
        expect(
          validateMessagePlaceholders(m.template, translation.template),
        ).toBe(true);
        expect(m.template).not.toContain('{plural}');
      }
      expect(catalog.messages.map((m) => m.key + ':' + m.locale)).toEqual(
        [...catalog.messages.map((m) => m.key + ':' + m.locale)].sort(),
      );
    });
});
it('feature inheritance labels switch after mount, preserving host labels and wire values', () => {
  const { target, switchLocale } = render(FeatureSettingsPanel, {
    showGlobal: true,
    globalEditable: true,
    features: [
      {
        featureKey: 'app:Invoice#drafts',
        label: 'Host label',
        defaultEnabled: true,
        effectiveEnabled: true,
        inheritedEnabled: false,
      },
    ],
  });
  expect(target.textContent).toContain('Default (disabled)');
  switchLocale('es');
  expect(target.textContent).toContain('Predeterminado (desactivado)');
  expect(target.textContent).toContain('Host label');
  expect(target.textContent).toContain('Organización');
  expect(
    target.querySelector('input[name=featureKey]')?.getAttribute('value'),
  ).toBe('app:Invoice#drafts');
});
it('support queue preserves user subjects and translates status, unknown fallback and a11y after switch', () => {
  const { target, switchLocale } = render(CaseQueue, {
    cases: [
      {
        id: 'c1',
        caseNumber: 'C-2',
        subject: 'Customer text',
        status: 'new',
        priority: '__proto__',
        channelKind: 'email',
        assignedSpecialistId: null,
        updatedAt: '2026-01-02T12:00:00Z',
      },
    ],
  });
  switchLocale('es');
  expect(target.textContent).toContain('Customer text');
  expect(target.textContent).toContain('Nuevo');
  expect(target.textContent).toContain('Desconocido');
  expect(
    target.querySelector('[aria-label="Abrir caso C-2: Customer text"]'),
  ).toBeTruthy();
});
it('webhook failure and future enums remain translated after a locale switch', async () => {
  const { target, switchLocale } = render(WebhookAdmin, {
    subscriptions: [],
    deliveries: [{ id: 'D1', status: 'future', attempts: 2 }],
    onCreate: vi.fn().mockRejectedValue(new Error('secret transport detail')),
    onToggle: vi.fn(),
    onReplay: vi.fn(),
  });
  target
    .querySelector('form')!
    .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await vi.waitFor(() =>
    expect(target.textContent).toContain('could not be completed'),
  );
  switchLocale('es');
  expect(target.textContent).toContain('No se pudo completar');
  expect(target.textContent).toContain('Desconocido');
  expect(target.textContent).not.toContain('secret transport detail');
});
it('meeting display uses requested locale and council timezone with record names intact', () => {
  const { target, switchLocale } = render(MeetingView, {
    meeting: {
      name: 'Council record',
      startDate: '2026-01-02T01:00:00Z',
      council: { name: 'Host council', timezone: 'America/Los_Angeles' },
    },
  });
  switchLocale('es');
  expect(target.textContent).toContain('enero');
  expect(target.textContent).toContain('Council record');
  expect(target.textContent).toContain('1 de enero');
});
it('analytics numbers and metric labels switch together', () => {
  const { target, switchLocale } = render(AnalyticsSummary, {
    stats: {
      todayPageviews: 12345,
      yesterdayPageviews: 11000,
      todayUsers: 50,
      yesterdayUsers: 40,
      trend: 'up',
      trendPercent: 12,
    },
  });
  switchLocale('es');
  expect(target.textContent).toContain('Visitas a páginas hoy');
  expect(target.textContent).toContain((12345).toLocaleString('es'));
  expect(target.textContent).toContain('frente a ayer');
});
it('toolbar options are derived, while type selection preserves protocol values', () => {
  const { target, switchLocale } = render(AssetToolbar, {
    view: 'grid',
    filters: { types: [], search: '', tags: [] },
    sort: { field: 'createdAt', direction: 'desc' },
    onFilterChange: vi.fn(),
    onSortChange: vi.fn(),
    onViewChange: vi.fn(),
  });
  switchLocale('es');
  expect(target.textContent).toContain('Imágenes');
  expect(target.querySelector('[value=image]')).toBeTruthy();
  expect(
    target.querySelector('[aria-label="Vista de Cuadrícula"]'),
  ).toBeTruthy();
});
it('bulk selection uses whole singular and plural Spanish messages', () => {
  const { target, switchLocale } = render(ActionBar, {
    selectedAssets: [{ id: 'A1', name: 'Domain asset' }],
    onClearSelection: vi.fn(),
    onDelete: vi.fn(),
  });
  switchLocale('es');
  expect(target.textContent).toContain('1 recurso seleccionado');
  expect(target.textContent).not.toContain('asset');
});
it('editor owned success status remains reactive after async save', async () => {
  const { target, switchLocale } = render(ImageEditor, {
    image: { id: 'I1', name: 'User image', width: 300, height: 200 },
    client: {
      resize: vi
        .fn()
        .mockResolvedValue({ image: { id: 'I2', name: 'User image' } }),
    },
  });
  [...target.querySelectorAll('button')]
    .find((b) => b.textContent?.includes('Apply Resize'))!
    .click();
  await vi.waitFor(() =>
    expect(target.textContent).toContain('Image resized successfully'),
  );
  switchLocale('es');
  expect(target.textContent).toContain(
    'Tamaño de imagen cambiado correctamente',
  );
});
it('photo setup initial status and controls switch without replacing entered speech data', () => {
  const { target, switchLocale } = render(PhotoCutoutSetup);
  switchLocale('es');
  expect(target.textContent).toContain('Elige una foto');
  expect(target.textContent).toContain('Elegir foto');
  expect(target.textContent).not.toContain('Choose a photo');
});
it('development list defaults and wire-enum display switch without translating descriptions', () => {
  const { target, switchLocale } = render(DevelopmentRequestList, {
    requests: [
      {
        id: 'R1',
        requesterId: 'U1',
        type: 'feature',
        status: 'submitted',
        visibility: 'requester',
        description: 'User feature request',
      },
    ],
  });
  switchLocale('es');
  expect(target.textContent).toContain('Funcionalidad');
  expect(target.textContent).toContain('Solicitante');
  expect(target.textContent).toContain('User feature request');
});

it('image adjustment presentation translates without changing stable IDs or pixel operations', () => {
  const translate = (key: string, vars: Record<string, string | number> = {}) =>
    (messages('es')[key] ?? key).replace(/\{([^}]+)\}/g, (_, name) =>
      String(vars[name] ?? ''),
    );
  const original = imageAdjustVariants('brighter');
  const localized = imageAdjustVariants('brighter', {
    locale: 'es',
    translate,
  });
  expect(localized.map((v) => [v.id, v.adjustments])).toEqual(
    original.map((v) => [v.id, v.adjustments]),
  );
  expect(localized[0].label).toContain('más clara');
  expect(imageAdjustVariants('brighter', { translate: (key) => key })).toEqual(
    original,
  );
  expect(
    describeImageAdjustments(
      { brightness: 1.2, rotate: 90 },
      { locale: 'es', translate },
    ),
  ).toContain('girada a la derecha');
  expect(describeImageAdjustments({}, { locale: 'es', translate })).toBe(
    'sin cambios',
  );
});

it('social policy modes and attention states relocalize without changing host values', async () => {
  const change = vi.fn();
  const { target, switchLocale } = render(SocialAccountSettings, {
    accounts: [
      {
        id: 'S1',
        name: 'User social account',
        platform: 'youtube',
        isActive: true,
        status: 'missing_permissions',
        needsAttention: false,
        publishMode: 'stage_remote',
        publicPublishingAllowed: false,
      },
    ],
    onChangePublishPolicy: change,
  });
  switchLocale('es');
  expect(target.textContent).toContain('Preparar en el servicio remoto');
  expect(target.textContent).toContain('Faltan permisos');
  expect(target.textContent).toContain('User social account');
  const select = target.querySelector('select')!;
  select.value = 'private_or_scheduled';
  select.dispatchEvent(new Event('change', { bubbles: true }));
  await vi.waitFor(() => expect(change).toHaveBeenCalled());
  expect(change.mock.calls[0][1]).toEqual({
    publishMode: 'private_or_scheduled',
  });
});

it('routing factor labels, boolean states and qualified status relocalize while custom evidence remains data', () => {
  const { target, switchLocale } = render(RoutingRationale, {
    ranking: [
      {
        specialistId: 'U1',
        displayName: 'User specialist',
        score: 12345.5,
        eligible: true,
        factors: {
          projectQualification: 'qualified',
          weeklyAvailable: false,
          openCases: 2,
          customerRule: 'Domain text',
        },
      },
    ],
  });
  switchLocale('es');
  expect(target.textContent).toContain('Cualificación para el proyecto');
  expect(target.textContent).toContain('Cualificado');
  expect(target.textContent).toContain('Disponibilidad semanal: No');
  expect(target.textContent).toContain('customerRule: Domain text');
});

it('stock feature copy and public label helpers translate without rewriting customized definitions', () => {
  const stock = STANDARD_FEATURES.find(
    (feature) => feature.featureKey === 'sync.devices',
  )!;
  const { target, switchLocale } = render(FeatureSettingsPanel, {
    features: [{ ...stock, effectiveEnabled: false }],
  });
  switchLocale('es');
  expect(target.textContent).toContain('Sincronización de dispositivos');
  expect(target.textContent).toContain(
    'Sincroniza datos entre los dispositivos',
  );
  const translate = (key: string) => messages('es')[key] ?? key;
  expect(defaultOptionLabel(true, translate)).toBe('Predeterminado (activado)');
  expect(
    inheritedOptionLabel(
      { featureKey: 'stock', defaultEnabled: false, effectiveEnabled: false },
      translate,
    ),
  ).toBe('Predeterminado (heredado)');
  expect(effectiveStateLabel(false, translate)).toBe('Desactivado');
  expect(defaultOptionLabel(true, (key) => key)).toBe('Default (enabled)');
});

it('recognized local image diagnostics translate at display time and external diagnostics stay data', () => {
  let message = '';
  try {
    parseFaceOutline({ points: [] });
  } catch (error) {
    message = (error as Error).message;
  }
  const translate = (key: string) => messages('es')[key] ?? key;
  expect(photoErrorText(translate, message)).toBe(
    'el contorno de la cara necesita entre 5 y 64 puntos',
  );
  expect(photoErrorText(translate, 'Choose a photo below 16 megapixels.')).toBe(
    'Elige una foto de menos de 16 megapíxeles.',
  );
  expect(photoErrorText(translate, 'Upstream diagnostic text')).toBe(
    'Upstream diagnostic text',
  );
});

it('default severity codes have localized labels while plan-defined severities remain host data', () => {
  const translate = (key: string) => messages('es')[key] ?? key;
  expect(supportEnumLabel(translate, 'sev1')).toBe('Crítico');
  expect(supportEnumLabel(translate, 'sev4')).toBe('Pregunta');
  expect(supportEnumLabel(translate, 'Customer severity', true)).toBe(
    'Customer severity',
  );
});

it('customized standard feature definitions retain their host-authored copy', () => {
  for (const stock of STANDARD_FEATURES) {
    expect(standardFeatureCopy[stock.featureKey].label).toBe(stock.label);
    expect(standardFeatureCopy[stock.featureKey].description).toBe(
      stock.description,
    );
  }
  const stock = STANDARD_FEATURES.find(
    (feature) => feature.featureKey === 'sync.devices',
  )!;
  const { target } = render(
    FeatureSettingsPanel,
    {
      features: [
        {
          ...stock,
          label: 'Custom stock title',
          description: 'Custom stock description',
          effectiveEnabled: false,
        },
      ],
    },
    'es',
  );
  expect(target.textContent).toContain('Custom stock title');
  expect(target.textContent).toContain('Custom stock description');
  expect(target.textContent).not.toContain('Sincronización de dispositivos');
});

it.each([
  0, 2,
])('selection count %i uses an empty state or the complete Spanish plural sentence', (count) => {
  const { target } = render(
    ActionBar,
    {
      selectedAssets: Array.from({ length: count }, (_, index) => ({
        id: `A${index}`,
        name: `User document ${index}`,
      })),
      onClearSelection: vi.fn(),
      onDelete: vi.fn(),
    },
    'es',
  );
  if (count === 0) expect(target.textContent).toBe('');
  else expect(target.textContent).toContain('2 recursos seleccionados');
});

it('exports every reachable code-owned generated field label and declared help with exact concrete case', () => {
  const expected: Record<string, { labels: number; descriptions: number }> = {
    analytics: { labels: 57, descriptions: 22 },
    assets: { labels: 28, descriptions: 26 },
    events: { labels: 41, descriptions: 21 },
    images: { labels: 3, descriptions: 0 },
    projects: { labels: 194, descriptions: 26 },
    social: { labels: 52, descriptions: 22 },
    support: { labels: 228, descriptions: 15 },
    video: { labels: 100, descriptions: 29 },
  };
  for (const catalog of catalogs) {
    const pkg = catalog.packageName.replace('@happyvertical/smrt-', '');
    if (!expected[pkg]) continue;
    for (const locale of ['en', 'es']) {
      const fields = catalog.messages.filter(
        (m) => m.locale === locale && m.key.startsWith(`${pkg}.fields.`),
      );
      expect(fields.filter((m) => m.key.endsWith('.label'))).toHaveLength(
        expected[pkg].labels,
      );
      expect(fields.filter((m) => m.key.endsWith('.description'))).toHaveLength(
        expected[pkg].descriptions,
      );
      for (const field of fields)
        expect(field.key).toMatch(
          /^[a-z_]+\.fields\.[A-Z][A-Za-z0-9]*\.[A-Za-z][A-Za-z0-9_]*\.(label|description)$/,
        );
    }
  }
  const es = messages('es');
  expect(es['assets.fields.Asset.accessMode.label']).toBe('Modo de acceso');
  expect(es['images.fields.Image.alt.label']).toBe('Texto alternativo');
  expect(es['video.fields.VideoShot.scriptText.label']).toBe('Texto del guion');
  expect(es['social.fields.SocialPost.scheduledAt.description']).toContain(
    'un paso independiente que debe ejecutar tu aplicación',
  );
  expect(es['support.fields.SupportCase.subject.label']).toBe('Asunto');
});

it('neutral image format captions use the active catalog without changing selected format or conversion payload', async () => {
  const convert = vi.fn().mockResolvedValue({
    image: { id: 'I2', name: 'User image', width: 300, height: 200 },
  });
  const { target, switchLocale, overrideMessages } = render(ImageEditor, {
    image: { id: 'I1', name: 'User image', width: 300, height: 200 },
    client: { convert },
  });
  const select = target.querySelector<HTMLSelectElement>('select')!;
  const pairs = () =>
    [...select.options].map((option) => [option.value, option.textContent]);
  expect(pairs()).toEqual([
    ['webp', 'WebP'],
    ['jpeg', 'JPEG'],
    ['png', 'PNG'],
  ]);
  switchLocale('es');
  expect(pairs()).toEqual([
    ['webp', 'WebP'],
    ['jpeg', 'JPEG'],
    ['png', 'PNG'],
  ]);
  select.value = 'png';
  select.dispatchEvent(new Event('change', { bubbles: true }));
  flushSync();
  overrideMessages('es', {
    'images.image_editor.format_webp': 'WebP personalizado',
    'images.image_editor.format_jpeg': 'JPEG personalizado',
    'images.image_editor.format_png': 'PNG personalizado',
  });
  expect(pairs()).toEqual([
    ['webp', 'WebP personalizado'],
    ['jpeg', 'JPEG personalizado'],
    ['png', 'PNG personalizado'],
  ]);
  expect(select.value).toBe('png');
  [...target.querySelectorAll('button')]
    .find((button) => button.textContent?.trim() === 'Convertir')!
    .click();
  await vi.waitFor(() =>
    expect(convert).toHaveBeenCalledWith('I1', { format: 'png' }),
  );
});

it('neutral webhook example placeholder follows the active catalog while the bound endpoint stays byte-for-byte data', async () => {
  const create = vi.fn().mockResolvedValue(undefined);
  const { target, switchLocale, overrideMessages } = render(WebhookAdmin, {
    subscriptions: [],
    deliveries: [],
    onCreate: create,
    onToggle: vi.fn(),
    onReplay: vi.fn(),
  });
  const input = target.querySelector<HTMLInputElement>('input[type="url"]')!;
  expect(input.placeholder).toBe('https://partner.example/webhooks');
  expect(input.value).toBe('');
  const endpoint = 'https://receiver.example/a%2Fb?ref=a%2Bb&x=c%3Dd';
  input.value = endpoint;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  flushSync();
  switchLocale('es');
  expect(input.placeholder).toBe('https://partner.example/webhooks');
  expect(input.value).toBe(endpoint);
  overrideMessages('es', {
    'webhooks.ui.endpoint_example': 'https://preview.example/endpoint',
  });
  expect(input.placeholder).toBe('https://preview.example/endpoint');
  expect(input.value).toBe(endpoint);
  target
    .querySelector('form')!
    .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await vi.waitFor(() => expect(create).toHaveBeenCalled());
  expect(create.mock.calls[0][0].url).toBe(endpoint);
});
