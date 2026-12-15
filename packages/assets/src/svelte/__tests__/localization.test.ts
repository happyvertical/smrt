// @vitest-environment jsdom

import { validateMessagePlaceholders } from '@happyvertical/smrt-ui/i18n/catalog';
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { messageCatalog as analytics } from '../../../../analytics/src/i18n/catalog.js';
import { enumEnglishMessages as analyticsEnum } from '../../../../analytics/src/i18n/enum-messages.js';
import { fieldEnglishMessages as analyticsField } from '../../../../analytics/src/i18n/field-messages.js';
import { plannerFieldEnglishMessages as analyticsPlannerField } from '../../../../analytics/src/i18n/planner-field-messages.js';
import { screenFieldEnglishMessages as analyticsScreenField } from '../../../../analytics/src/i18n/screen-field-messages.js';
import AnalyticsSummary from '../../../../analytics/src/svelte/AnalyticsSummary.svelte';
import StatCard from '../../../../analytics/src/svelte/StatCard.svelte';
import { enumEnglishMessages as assetsEnum } from '../../../../assets/src/i18n/enum-messages.js';
import { fieldEnglishMessages as assetsField } from '../../../../assets/src/i18n/field-messages.js';
import { inheritedFieldEnglishMessages as assetsInheritedField } from '../../../../assets/src/i18n/inherited-field-messages.js';
import { screenFieldEnglishMessages as assetsScreenField } from '../../../../assets/src/i18n/screen-field-messages.js';
import { messageCatalog as events } from '../../../../events/src/i18n/catalog.js';
import { enumEnglishMessages as eventsEnum } from '../../../../events/src/i18n/enum-messages.js';
import { fieldEnglishMessages as eventsField } from '../../../../events/src/i18n/field-messages.js';
import { screenFieldEnglishMessages as eventsScreenField } from '../../../../events/src/i18n/screen-field-messages.js';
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
import { enumEnglishMessages as imagesEnum } from '../../../../images/src/i18n/enum-messages.js';
import { fieldEnglishMessages as imagesField } from '../../../../images/src/i18n/field-messages.js';
import { inheritedFieldEnglishMessages as imagesInheritedField } from '../../../../images/src/i18n/inherited-field-messages.js';
import { screenFieldEnglishMessages as imagesScreenField } from '../../../../images/src/i18n/screen-field-messages.js';
import ImageEditor from '../../../../images/src/svelte/components/ImageEditor.svelte';
import PhotoCutoutSetup from '../../../../images/src/svelte/components/PhotoCutoutSetup.svelte';
import { messageCatalog as projects } from '../../../../projects/src/i18n/catalog.js';
import { enumEnglishMessages as projectsEnum } from '../../../../projects/src/i18n/enum-messages.js';
import { fieldEnglishMessages as projectsField } from '../../../../projects/src/i18n/field-messages.js';
import { inheritedFieldEnglishMessages as projectsInheritedField } from '../../../../projects/src/i18n/inherited-field-messages.js';
import { plannerFieldEnglishMessages as projectsPlannerField } from '../../../../projects/src/i18n/planner-field-messages.js';
import { screenFieldEnglishMessages as projectsScreenField } from '../../../../projects/src/i18n/screen-field-messages.js';
import DevelopmentRequestList from '../../../../projects/src/svelte/components/DevelopmentRequestList.svelte';
import DeliveryStatus from '../../../../projects/src/svelte/DeliveryStatus.svelte';
import DevelopmentRequestDetail from '../../../../projects/src/svelte/DevelopmentRequestDetail.svelte';
import { messageCatalog as social } from '../../../../social/src/i18n/catalog.js';
import { enumEnglishMessages as socialEnum } from '../../../../social/src/i18n/enum-messages.js';
import { fieldEnglishMessages as socialField } from '../../../../social/src/i18n/field-messages.js';
import { screenFieldEnglishMessages as socialScreenField } from '../../../../social/src/i18n/screen-field-messages.js';
import SocialAccountSettings from '../../../../social/src/svelte/components/SocialAccountSettings.svelte';
import { messageCatalog as support } from '../../../../support/src/i18n/catalog.js';
import { enumEnglishMessages as supportEnum } from '../../../../support/src/i18n/enum-messages.js';
import { fieldEnglishMessages as supportField } from '../../../../support/src/i18n/field-messages.js';
import CaseDetail from '../../../../support/src/svelte/components/CaseDetail.svelte';
import CaseQueue from '../../../../support/src/svelte/components/CaseQueue.svelte';
import RoutingRationale from '../../../../support/src/svelte/components/RoutingRationale.svelte';
import { enumLabel as supportEnumLabel } from '../../../../support/src/svelte/strings.js';
import { messageCatalog as video } from '../../../../video/src/i18n/catalog.js';
import { enumEnglishMessages as videoEnum } from '../../../../video/src/i18n/enum-messages.js';
import { fieldEnglishMessages as videoField } from '../../../../video/src/i18n/field-messages.js';
import { inheritedFieldEnglishMessages as videoInheritedField } from '../../../../video/src/i18n/inherited-field-messages.js';
import { screenFieldEnglishMessages as videoScreenField } from '../../../../video/src/i18n/screen-field-messages.js';
import { messageCatalog as webhooks } from '../../../../webhooks/src/i18n/catalog.js';
import WebhookAdmin from '../../../../webhooks/src/svelte/WebhookAdmin.svelte';
import { messageCatalog as assets } from '../../i18n/catalog.js';
import ActionBar from '../ActionBar.svelte';
import AssetDetail from '../AssetDetail.svelte';
import AssetList from '../AssetList.svelte';
import AssetToolbar from '../AssetToolbar.svelte';
import Harness from './media-localization-harness.svelte';

vi.mock(
  '../../../../images/node_modules/@happyvertical/animation/dist/index.js',
  async (original) => ({
    ...(await original<object>()),
    mountPhotoCutout: vi.fn(() => ({
      destroy: vi.fn(),
      setMouthOpen: vi.fn(),
      setExpression: vi.fn(),
    })),
  }),
);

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
it('webhook failures relocalize and unknown open status remains data after a locale switch', async () => {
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
  expect(target.textContent).toContain('future');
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
    analytics: { labels: 90, descriptions: 24 },
    assets: { labels: 47, descriptions: 26 },
    events: { labels: 60, descriptions: 21 },
    images: { labels: 25, descriptions: 16 },
    projects: { labels: 385, descriptions: 46 },
    social: { labels: 103, descriptions: 22 },
    support: { labels: 330, descriptions: 15 },
    video: { labels: 323, descriptions: 125 },
  };
  const sources = {
    analytics: [
      analyticsEnum,
      analyticsField,
      analyticsPlannerField,
      analyticsScreenField,
    ],
    assets: [assetsEnum, assetsField, assetsInheritedField, assetsScreenField],
    events: [eventsEnum, eventsField, eventsScreenField],
    images: [imagesEnum, imagesField, imagesInheritedField, imagesScreenField],
    projects: [
      projectsEnum,
      projectsField,
      projectsInheritedField,
      projectsPlannerField,
      projectsScreenField,
    ],
    social: [socialEnum, socialField, socialScreenField],
    support: [supportEnum, supportField],
    video: [videoEnum, videoField, videoInheritedField, videoScreenField],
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
      if (locale === 'en') {
        const sourceMessages = sources[pkg as keyof typeof sources]
          .flatMap((source) =>
            Array.isArray(source)
              ? source
              : Object.entries(source).map(([key, template]) => ({
                  key,
                  template,
                })),
          )
          .filter((message) => message.key.startsWith(`${pkg}.fields.`));
        const expectedDefaults = Object.fromEntries(
          sourceMessages.map((message) => [message.key, message.template]),
        );
        expect(fields.map((message) => message.key).sort()).toEqual(
          Object.keys(expectedDefaults).sort(),
        );
        expect(
          Object.fromEntries(
            fields.map((message) => [message.key, message.template]),
          ),
        ).toEqual(expectedDefaults);
      }
      for (const field of fields)
        expect(field.key).toMatch(
          /^[a-z_]+\.fields\.[A-Z][A-Za-z0-9]*\.[A-Za-z][A-Za-z0-9_]*(?:\.values\.[A-Za-z0-9_-]+)?\.(label|description)$/,
        );
    }
  }
  const en = messages('en');
  const es = messages('es');
  const parentHelp = 'projects.fields.Project.parentId.description';
  const boardConnection = 'projects.fields.ProjectBoard.tokenConfigKey.label';
  expect([en[parentHelp], es[parentHelp]]).toEqual([
    'The larger project this project belongs to, if any.',
    'El proyecto más amplio al que pertenece este proyecto, si lo hay.',
  ]);
  expect([en[boardConnection], es[boardConnection]]).toEqual([
    'Connection setting',
    'Ajuste de conexión',
  ]);
  const requestTitle = 'projects.fields.DevelopmentRequest.title.label';
  const requestWithdrawn =
    'projects.fields.DevelopmentRequest.status.values.withdrawn.label';
  const historyWithdrawn =
    'projects.fields.DevelopmentRequestHistory.toStatus.values.withdrawn.label';
  expect([en[requestTitle], es[requestTitle]]).toEqual(['Title', 'Título']);
  expect([en[requestWithdrawn], es[requestWithdrawn]]).toEqual([
    'Withdrawn',
    'Retirada',
  ]);
  expect([en[historyWithdrawn], es[historyWithdrawn]]).toEqual([
    'Withdrawn',
    'Retirada',
  ]);
  expect(
    projects.messages.some(({ key }) =>
      key.startsWith('projects.fields.DevelopmentRequest.intakeFingerprint.'),
    ),
  ).toBe(false);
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

it('keeps webhook endpoint guidance fixed and submits only the entered endpoint', async () => {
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
  overrideMessages('es', {
    'webhooks.ui.endpoint_example': 'https://preview.example/endpoint',
  });
  expect(input.placeholder).toBe('https://partner.example/webhooks');
  expect(input.value).toBe('');
  expect(create).not.toHaveBeenCalled();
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
  expect(input.placeholder).toBe('https://partner.example/webhooks');
  expect(input.value).toBe(endpoint);
  target
    .querySelector('form')!
    .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await vi.waitFor(() => expect(create).toHaveBeenCalled());
  expect(create.mock.calls[0][0].url).toBe(endpoint);
});

it('renders webhook attempts with an invalid host locale and preserves the delivery record', async () => {
  const replay = vi.fn().mockResolvedValue(undefined);
  const delivery = {
    id: 'canonical-delivery',
    status: 'failed',
    attempts: 12345,
    responseStatus: 503,
  };
  const { target, switchLocale } = render(WebhookAdmin, {
    subscriptions: [],
    deliveries: [delivery],
    onCreate: vi.fn(),
    onToggle: vi.fn(),
    onReplay: replay,
  });
  const row = target.querySelector<HTMLTableRowElement>('tbody tr')!;
  switchLocale('es_ES');
  expect(row.cells[2].textContent).toBe('12345');
  expect(row.cells[3].textContent).toBe('503');
  switchLocale('es-ES');
  expect(row.cells[2].textContent).toBe(
    new Intl.NumberFormat('es-ES').format(12345),
  );
  switchLocale('en');
  expect(row.cells[2].textContent).toBe(
    new Intl.NumberFormat('en').format(12345),
  );
  row.querySelector('button')!.click();
  await vi.waitFor(() =>
    expect(replay).toHaveBeenCalledExactlyOnceWith('canonical-delivery'),
  );
  expect(delivery).toEqual({
    id: 'canonical-delivery',
    status: 'failed',
    attempts: 12345,
    responseStatus: 503,
  });
});

describe('accepted media review regressions', () => {
  it('localizes the analytics subtitle through en/es/en', () => {
    const { target, switchLocale } = render(AnalyticsSummary, {
      stats: {
        todayPageviews: 5,
        yesterdayPageviews: 4,
        todayUsers: 3,
        yesterdayUsers: 2,
        trend: 'up',
        trendPercent: 25,
      },
    });
    expect(target.textContent).toContain('unique visitors');
    switchLocale('es');
    expect(target.textContent).toContain('visitantes únicos');
    switchLocale('en');
    expect(target.textContent).toContain('unique visitors');
  });
  it('preserves a host StatCard subtitle even when it equals a message key', () => {
    const literal = 'analytics.ui.users_today {count}';
    const { target, switchLocale } = render(StatCard, {
      label: 'Host',
      value: '3',
      subtitle: literal,
    });
    switchLocale('es');
    expect(target.textContent).toContain(literal);
  });
  it.each([
    undefined,
    '',
    'Not/AZone',
  ])('uses UTC for an unusable council zone %s without changing the date', (zone) => {
    const meeting = {
      name: 'Host meeting',
      startDate: '2026-01-02T01:00:00Z',
      council: { name: 'Host council', timezone: zone },
    };
    const { target, switchLocale } = render(MeetingView, { meeting });
    expect(target.textContent).toContain('January 2');
    switchLocale('es');
    expect(target.textContent).toContain('2 de enero');
    switchLocale('en');
    expect(target.textContent).toContain('January 2');
    expect(meeting.startDate).toBe('2026-01-02T01:00:00Z');
  });
  it('gives a valid explicit zone precedence over the council zone', () => {
    const { target } = render(MeetingView, {
      timeZone: 'America/Edmonton',
      meeting: {
        name: 'Host',
        startDate: '2026-01-02T01:00:00Z',
        council: { timezone: 'UTC' },
      },
    });
    expect(target.textContent).toContain('January 1');
  });
  it.each([
    'in_progress',
    'completed',
  ])('keeps raw %s CSS identity while relocalizing the caption', (status) => {
    const { target, switchLocale } = render(DevelopmentRequestList, {
      requests: [
        {
          id: 'R',
          type: 'feature',
          status,
          description: 'Host description',
          visibility: 'requester',
        },
      ],
    });
    const selector = `.smrt-development-request-list__status-${status}`;
    expect(target.querySelector(selector)).toBeTruthy();
    switchLocale('es');
    expect(target.querySelector(selector)).toBeTruthy();
    expect(
      [...target.querySelector(selector)!.classList].filter(
        (c) => !c.startsWith('svelte-'),
      ),
    ).toEqual([
      'smrt-development-request-list__status',
      `smrt-development-request-list__status-${status}`,
    ]);
    switchLocale('en');
    expect(target.querySelector(selector)).toBeTruthy();
  });
  it('forwards the detail zone and preserves open event types and explicit labels', () => {
    const at = '2026-01-02T01:00:00Z';
    const events = [
      { id: 'E', sequence: 1, type: 'Host event {name}', occurredAt: at },
      {
        id: 'E2',
        sequence: 2,
        type: 'open',
        label: 'Explicit open',
        occurredAt: at,
      },
    ];
    const { target, switchLocale } = render(DevelopmentRequestDetail, {
      request: {
        id: 'R',
        type: 'feature',
        status: 'submitted',
        description: 'Host',
      },
      events,
      timeZone: 'America/Edmonton',
    });
    const expected = (locale: string) =>
      new Intl.DateTimeFormat(locale, {
        timeZone: 'America/Edmonton',
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(new Date(at));
    expect(target.querySelector('time')?.textContent?.trim()).toBe(
      expected('en'),
    );
    switchLocale('es');
    expect(target.querySelector('time')?.textContent?.trim()).toBe(
      expected('es'),
    );
    expect(target.textContent).toContain('Host event {name}');
    expect(target.textContent).toContain('Explicit open');
    expect(target.querySelector('article > dl dd')?.textContent).toBe(
      'Enviado',
    );
    expect(target.querySelector('time')?.getAttribute('datetime')).toBe(
      '2026-01-02T01:00:00.000Z',
    );
    expect(events[0].occurredAt).toBe(at);
    switchLocale('en');
    expect(target.textContent).toContain('Host event {name}');
  });
  it('translates known delivery types and preserves unknown type text and explicit empty labels', () => {
    const { target, switchLocale } = render(DeliveryStatus, {
      events: [
        {
          id: 'E',
          sequence: 1,
          type: 'branch',
          occurredAt: '2026-01-02T01:00:00Z',
        },
        {
          id: 'E2',
          sequence: 2,
          type: 'Custom_wire-ID',
          occurredAt: '2026-01-02T01:00:00Z',
        },
        {
          id: 'E3',
          sequence: 3,
          type: 'branch',
          label: '',
          occurredAt: '2026-01-02T01:00:00Z',
        },
      ],
    });
    switchLocale('es');
    expect(
      [...target.querySelectorAll('strong')].map((e) => e.textContent),
    ).toEqual(['Rama', 'Custom_wire-ID', '']);
  });
  it.each([
    0, 1, 2, 1000,
  ])('uses a complete reopen sentence for count %i', (count) => {
    const { target, switchLocale } = render(CaseDetail, {
      caseView: {
        id: 'C',
        caseNumber: 'C1',
        subject: 'Host',
        priority: 'normal',
        status: 'new',
        reopenCount: count,
      },
    });
    const caption = () =>
      target.querySelector('.smrt-case-detail__reopens')?.textContent?.trim();
    expect(caption()).toBe(
      count
        ? `Reopened ${count.toLocaleString('en')} ${count === 1 ? 'time' : 'times'}`
        : undefined,
    );
    switchLocale('es');
    expect(caption()).toBe(
      count
        ? `Reabierto ${count.toLocaleString('es')} ${count === 1 ? 'vez' : 'veces'}`
        : undefined,
    );
    switchLocale('en');
    expect(caption()).toBe(
      count
        ? `Reopened ${count.toLocaleString('en')} ${count === 1 ? 'time' : 'times'}`
        : undefined,
    );
  });
  it.each([
    'social.ui.the_change_did_not_save',
    'Host {time}/{error}/{name} {"a":1}',
    null,
  ])('preserves callback diagnostics with explicit provenance: %s', async (diagnostic) => {
    const change = vi
      .fn()
      .mockRejectedValue(diagnostic === null ? null : new Error(diagnostic));
    const { target, switchLocale } = render(SocialAccountSettings, {
      accounts: [
        {
          id: 'S1',
          name: 'Host',
          platform: 'youtube',
          isActive: true,
          status: 'connected',
          publishMode: 'stage_remote',
          publicPublishingAllowed: false,
        },
      ],
      onChangePublishPolicy: change,
    });
    const select = target.querySelector('select')!;
    select.value = 'private_or_scheduled';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(() =>
      expect(target.querySelector('[role=alert]')).toBeTruthy(),
    );
    const text = () => target.querySelector('[role=alert]')?.textContent;
    expect(text()).toBe(diagnostic ?? 'The change did not save.');
    switchLocale('es');
    expect(text()).toBe(
      diagnostic ?? messages('es')['social.ui.the_change_did_not_save'],
    );
    switchLocale('en');
    expect(text()).toBe(diagnostic ?? 'The change did not save.');
    expect(change.mock.calls[0][1]).toEqual({
      publishMode: 'private_or_scheduled',
    });
    expect(change.mock.calls[0][2]).toEqual({ confirmPublic: false });
  });
  it('uses position terminology for a numeric participant result', () => {
    expect(
      messages('es')['events.fields.EventParticipant.placement.label'],
    ).toBe('Posición');
  });
});

describe('accepted photo and asset date regressions', () => {
  const saved = {
    pngDataUrl: 'data:image/png;base64,AA==',
    rig: {},
    savedAt: '2026-01-02T01:00:00Z',
  };
  const click = (target: HTMLElement, caption: string) =>
    [...target.querySelectorAll('button')]
      .find((b) => b.textContent?.trim() === caption)!
      .click();
  it.each([
    undefined,
    'America/Edmonton',
  ])('formats loaded timestamps in %s while preserving the saved payload', async (timeZone) => {
    const input = structuredClone(saved);
    const { target, switchLocale } = render(PhotoCutoutSetup, {
      loadSetup: vi.fn().mockResolvedValue(input),
      timeZone,
    });
    click(target, 'Load saved character');
    await vi.waitFor(() =>
      expect(
        target.querySelector('[data-smrt-part=status]')?.textContent,
      ).toContain('Saved character loaded'),
    );
    const time = (locale: string) =>
      new Date(saved.savedAt).toLocaleTimeString(locale, {
        timeZone: timeZone ?? 'UTC',
      });
    expect(
      target.querySelector('[data-smrt-part=status]')?.textContent,
    ).toContain(time('en'));
    switchLocale('es');
    expect(
      target.querySelector('[data-smrt-part=status]')?.textContent,
    ).toContain(time('es'));
    switchLocale('en');
    expect(
      target.querySelector('[data-smrt-part=status]')?.textContent,
    ).toContain(time('en'));
    expect(input).toEqual(saved);
  });
  it.each([
    'Host {time}/{error}/{name} {"raw":1}',
    'images.ui.speech_preview_failed',
    null,
  ])('keeps raw speech failures literal and owned fallback reactive: %s', async (diagnostic) => {
    const speechPreview = vi
      .fn()
      .mockRejectedValue(diagnostic === null ? null : new Error(diagnostic));
    const { target, switchLocale } = render(PhotoCutoutSetup, {
      loadSetup: vi.fn().mockResolvedValue(saved),
      speechPreview,
    });
    click(target, 'Load saved character');
    await vi.waitFor(() =>
      expect(
        [...target.querySelectorAll('button')].some(
          (b) => b.textContent?.trim() === 'Play speech',
        ),
      ).toBe(true),
    );
    click(target, 'Play speech');
    const status = () =>
      target.querySelector('[data-smrt-part=status]')?.textContent;
    await vi.waitFor(() =>
      expect(status()).toBe(
        diagnostic ?? messages('en')['images.ui.speech_preview_failed'],
      ),
    );
    switchLocale('es');
    expect(status()).toBe(
      diagnostic ?? messages('es')['images.ui.speech_preview_failed'],
    );
    switchLocale('en');
    expect(status()).toBe(
      diagnostic ?? messages('en')['images.ui.speech_preview_failed'],
    );
    expect(speechPreview.mock.calls[0][0]).toBe(
      'Hello, I am your HappyVertical assistant.',
    );
  });
  it.each([
    AssetList,
    AssetDetail,
  ])('actual asset date consumers honor the requested zone', (component) => {
    const asset = {
      id: 'A',
      name: 'Host',
      type: 'document',
      mimeType: 'text/plain',
      size: 10,
      createdAt: '2026-01-02T01:00:00Z',
      updatedAt: '2026-01-02T01:00:00Z',
    };
    const { target, switchLocale } = render(component, {
      asset,
      assets: [asset],
      open: true,
      timeZone: 'America/Edmonton',
      selectedIds: new Set(),
      sort: { field: 'createdAt', direction: 'desc' },
      onSortChange: vi.fn(),
      onSelectionChange: vi.fn(),
      onAssetClick: vi.fn(),
      onclose: vi.fn(),
    });
    expect(target.textContent).toContain('Jan 1');
    switchLocale('es');
    expect(target.textContent).toContain('1 ene');
    expect(asset.createdAt).toBe('2026-01-02T01:00:00Z');
  });
});

it('known webhook status captions preserve the raw retry gate and callback identity', async () => {
  const onReplay = vi.fn().mockResolvedValue(undefined);
  const statuses = [
    'cancelled',
    'retrying',
    'pending',
    'delivering',
    'delivered',
    'failed',
    'HostStatus',
  ];
  const deliveries = statuses.map((status, index) => ({
    id: `wire-ID-${index}`,
    status,
    attempts: 1,
  }));
  const { target, switchLocale } = render(WebhookAdmin, {
    subscriptions: [],
    deliveries,
    onCreate: vi.fn(),
    onToggle: vi.fn(),
    onReplay,
  });
  switchLocale('es');
  const rows = [...target.querySelectorAll('tbody tr')];
  expect(rows.map((row) => row.querySelectorAll('td')[1]?.textContent)).toEqual(
    [
      'Cancelado',
      'Reintentando',
      'Pendiente',
      'Entregando',
      'Entregado',
      'Fallido',
      'HostStatus',
    ],
  );
  expect(
    rows.flatMap((row) => [...row.querySelectorAll('button')]),
  ).toHaveLength(1);
  rows[5].querySelector('button')!.click();
  await vi.waitFor(() => expect(onReplay).toHaveBeenCalledWith('wire-ID-5'));
  switchLocale('en');
  expect(deliveries.map((d) => d.status)).toEqual(statuses);
});
