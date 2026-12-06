import type {
  SmrtRouteLoadKind,
  SmrtRouteNavigationItem,
  SmrtRouteNavigationMeta,
} from '@happyvertical/smrt-types';
import type {
  ContentData,
  ContentTransparencyData,
} from '../../mock-smrt-client.js';

export const CONTENT_ROUTE_IDS = {
  workspace: 'content.workspace',
  facts: 'content.facts',
  governance: 'content.governance',
  contributions: 'content.contributions',
  article: 'content.article',
} as const;

export type ContentRouteKey = keyof typeof CONTENT_ROUTE_IDS;
export type ContentRouteId = (typeof CONTENT_ROUTE_IDS)[ContentRouteKey];

interface ContentRouteMeta {
  id: ContentRouteId;
  title: string;
  titleKey?: string;
  description: string;
  descriptionKey?: string;
  defaultPath: string;
  loadKind?: SmrtRouteLoadKind;
  nav?: SmrtRouteNavigationMeta;
}

export interface ContentRouteNavigationItem extends SmrtRouteNavigationItem {
  routeId: ContentRouteId;
}

export interface PublishedContentArticleRouteData {
  content: ContentData;
  transparency: ContentTransparencyData | null;
}

export interface LoadPublishedArticleRouteInput {
  fetch: typeof globalThis.fetch;
  slug: string;
  apiBasePath?: string;
}

export const CONTENT_ROUTE_META = {
  workspace: {
    id: CONTENT_ROUTE_IDS.workspace,
    title: 'Contents',
    titleKey: 'content.route_metadata.title_1',
    description:
      'Author, review, and publish content records against the content module workflows.',
    descriptionKey: 'content.route_metadata.description_2',
    defaultPath: '/workspace',
    nav: {
      label: 'Workspace',
      labelKey: 'content.route_metadata.label_3',
      description: 'Authoring and publishing workspace',
      descriptionKey: 'content.route_metadata.description_4',
      icon: 'file-text',
      order: 10,
      group: 'content',
    },
  },
  governance: {
    id: CONTENT_ROUTE_IDS.governance,
    title: 'Governance Admin',
    titleKey: 'content.route_metadata.title_5',
    description:
      'Manage review policies, profiles, and publication assignments for governed content.',
    descriptionKey: 'content.route_metadata.description_6',
    defaultPath: '/governance',
    nav: {
      label: 'Governance',
      labelKey: 'content.route_metadata.label_7',
      description: 'Policy, profile, and assignment management',
      descriptionKey: 'content.route_metadata.description_8',
      icon: 'shield-check',
      order: 20,
      group: 'content',
    },
  },
  facts: {
    id: CONTENT_ROUTE_IDS.facts,
    title: 'Fact Catalog',
    titleKey: 'content.route_metadata.title_9',
    description:
      'Browse extracted facts, search by text or domain, and confirm what content workflows can cite.',
    descriptionKey: 'content.route_metadata.description_10',
    defaultPath: '/facts',
    nav: {
      label: 'Facts',
      labelKey: 'content.route_metadata.label_11',
      description: 'Browse indexed facts and confidence',
      descriptionKey: 'content.route_metadata.description_12',
      icon: 'sparkles',
      order: 15,
      group: 'content',
    },
  },
  contributions: {
    id: CONTENT_ROUTE_IDS.contributions,
    title: 'Contribution Intake and Review',
    titleKey: 'content.route_metadata.title_13',
    description:
      'Review contributor submissions, moderation state, and promotion flows into content.',
    descriptionKey: 'content.route_metadata.description_14',
    defaultPath: '/contributions',
    nav: {
      label: 'Contributions',
      labelKey: 'content.route_metadata.label_15',
      description: 'Contributor intake, moderation, and promotion',
      descriptionKey: 'content.route_metadata.description_16',
      icon: 'inbox',
      order: 30,
      group: 'content',
    },
  },
  article: {
    id: CONTENT_ROUTE_IDS.article,
    title: 'Published article',
    titleKey: 'content.route_metadata.title_17',
    description:
      'Render a published content record with its public transparency information.',
    descriptionKey: 'content.route_metadata.description_18',
    defaultPath: '/articles/[slug]',
    loadKind: 'page',
  },
} as const satisfies Record<ContentRouteKey, ContentRouteMeta>;

type ContentNavigableRouteKey = Exclude<ContentRouteKey, 'article'>;

const CONTENT_NAV_ROUTE_KEYS = [
  'workspace',
  'facts',
  'governance',
  'contributions',
] as const satisfies readonly ContentNavigableRouteKey[];

export function getContentRouteDefaultPath(routeId: ContentRouteId): string {
  const route = Object.values(CONTENT_ROUTE_META).find(
    (entry) => entry.id === routeId,
  );
  if (!route) {
    throw new Error(`Unknown content route id: ${routeId}`);
  }

  return route.defaultPath;
}

export function buildPublishedArticlePath(
  slug: string,
  basePath = CONTENT_ROUTE_META.article.defaultPath,
): string {
  const normalizedBase = basePath.replace(/\/\[[^/]+\]$/, '');
  return `${normalizedBase}/${slug}`;
}

export function createContentRouteNavigation(
  pathOverrides: Partial<Record<ContentRouteId, string>> = {},
  translate?: (key: string) => string,
): ContentRouteNavigationItem[] {
  return CONTENT_NAV_ROUTE_KEYS.map((routeKey) => {
    const route = CONTENT_ROUTE_META[routeKey];

    return {
      routeId: route.id,
      href: pathOverrides[route.id] || route.defaultPath,
      label: localizedNavigationText(
        route.nav.labelKey,
        route.nav.label,
        translate,
      ),
      labelKey: route.nav.labelKey,
      description: localizedNavigationText(
        route.nav.descriptionKey,
        route.nav.description,
        translate,
      ),
      descriptionKey: route.nav.descriptionKey,
      icon: route.nav.icon,
      order: route.nav.order,
      group: route.nav.group,
    };
  }).sort((left, right) => (left.order || 0) - (right.order || 0));
}

export const CONTENT_DEFAULT_ROUTE_NAVIGATION = createContentRouteNavigation();

export function getContentRouteHref(
  navigation: ContentRouteNavigationItem[],
  routeId: ContentRouteId,
): string {
  return (
    navigation.find((item) => item.routeId === routeId)?.href ||
    getContentRouteDefaultPath(routeId)
  );
}

function localizedNavigationText(
  key: string,
  fallback: string,
  translate?: (key: string) => string,
): string {
  const value = translate?.(key);
  return value && value !== key ? value : fallback;
}

/** Explicit key hints opt package-authored navigation into active presentation. */
export function localizeContentRouteNavigation(
  items: readonly ContentRouteNavigationItem[],
  translate: (key: string) => string,
): ContentRouteNavigationItem[] {
  return items.map((item) => ({
    ...item,
    label: item.labelKey
      ? localizedNavigationText(item.labelKey, item.label, translate)
      : item.label,
    ...(item.descriptionKey && item.description
      ? {
          description: localizedNavigationText(
            item.descriptionKey,
            item.description,
            translate,
          ),
        }
      : {}),
  }));
}
