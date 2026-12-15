import type { LocalInferenceTarget } from '@happyvertical/smrt-desktop/local-inference';
import type { RuntimeReportSpec } from '@happyvertical/smrt-reports/svelte';

export const LOCAL_HELP_TARGET_ID = /^[a-z0-9][a-z0-9._-]{0,63}$/;
export type LocalHelpBlock = 'qualification-required';

export interface HelpTargetCatalog {
  defaultTargetId: string | null;
  targets: (LocalInferenceTarget &
    (
      | { state: 'check-on-ask' }
      | { state: 'unavailable'; action: LocalHelpBlock }
    ))[];
}

export const MAX_HELP_QUESTION = 512;

export interface HelpExcerpt {
  chapterTitle: string;
  heading: string;
  quote: string;
  url: string;
}

export type HelpReply =
  | { status: 'answer'; excerpts: HelpExcerpt[] }
  | {
      status: 'no-coverage' | 'failed' | 'incomplete' | 'timeout' | 'cancelled';
    }
  | {
      status: 'unavailable';
      action:
        | LocalHelpBlock
        | 'browse-help'
        | 'install-model'
        | 'wait'
        | 'enable-apple-intelligence';
    };

export const HELP_NAME = /^[A-Za-z][A-Za-z0-9_-]{0,79}$/;
export const HELP_VIEWS = [
  'home',
  'list',
  'detail',
  'new',
  'reports',
  'report',
] as const;
export type HelpView = (typeof HELP_VIEWS)[number];

export type HelpContext =
  | { view: 'home' | 'reports' }
  | { view: 'list' | 'detail' | 'new' | 'report'; name: string };

export type HelpLink = { label: string; href: string };

export interface ContextHelpChapter {
  version: number;
  view: HelpView;
  title?: string;
  href?: string;
  fields: {
    label: string;
    type: string;
    required: boolean;
    calculated: boolean;
    currency?: string;
  }[];
  tasks: HelpLink[];
  reports: HelpLink[];
  report?: {
    source: HelpLink;
    dimensions?: {
      field: string;
      bucket?: RuntimeReportSpec['dimensions'][number]['bucket'];
    }[];
    measures?: {
      fn: RuntimeReportSpec['measures'][number]['fn'];
      field?: string;
      currency?: string;
    }[];
    filtered?: boolean;
  };
}

export interface ContextHelpReply {
  chapter: ContextHelpChapter | null;
  manual: HelpLink | null;
}

/** Accept one task view and, where required, one exact definition identifier. */
export function parseHelpContext(
  view: unknown,
  name: unknown,
): HelpContext | null {
  if (view === 'home' || view === 'reports')
    return name === undefined ? { view } : null;
  if (
    view !== 'list' &&
    view !== 'detail' &&
    view !== 'new' &&
    view !== 'report'
  )
    return null;
  return typeof name === 'string' && HELP_NAME.test(name)
    ? { view, name }
    : null;
}

/** This deliberately takes route metadata rather than the URL or record ID. */
export function helpContextForRoute(
  route: string | null,
  params: { model?: string; name?: string },
): HelpContext | null {
  switch (route) {
    case '/':
      return { view: 'home' };
    case '/m/[model]':
      return parseHelpContext('list', params.model);
    case '/m/[model]/[id]':
      return parseHelpContext('detail', params.model);
    case '/m/[model]/new':
      return parseHelpContext('new', params.model);
    case '/reports':
      return { view: 'reports' };
    case '/reports/[name]':
      return parseHelpContext('report', params.name);
    default:
      return null;
  }
}
