import type { TransactionBinding } from '../../engine/definition.ts';
import { modelIcons } from './model-icon.ts';
import type { Description } from './types.ts';

const transactionIcons: Record<TransactionBinding['kind'], string> = {
  sale: 'receipt',
  order: 'shoppingCart',
  invoice: 'fileText',
  'purchase-order': 'clipboard',
};

/** Classified navigation, keeping the configured order before unlisted models. */
export function modelNavigation(
  description: Pick<
    Description,
    'models' | 'experience' | 'transactions' | 'salePosting'
  > | null,
) {
  const models = description?.models ?? {};
  const navigation = new Map(
    description?.experience?.navigation.map((entry) => [entry.model, entry]),
  );
  const lineModels = new Set(
    description?.transactions?.map(({ lines }) => lines.model),
  );
  if (description?.salePosting)
    lineModels.add(description.salePosting.line.model);
  const explicitBrowse = new Set(
    description?.experience?.tasks
      .filter(({ kind }) => kind === 'browse')
      .map(({ model }) => model),
  );
  const names = [
    ...Array.from(navigation.values()).flatMap(({ model, internal }) =>
      !internal && Object.hasOwn(models, model) ? [model] : [],
    ),
    ...Object.keys(models).filter((model) => !navigation.has(model)),
  ].filter((model) => !lineModels.has(model) || explicitBrowse.has(model));
  return {
    primary: names.filter((model) => navigation.get(model)?.visible !== false),
    secondary: names.filter(
      (model) => navigation.get(model)?.visible === false,
    ),
  };
}

export interface MenuItem {
  id: string;
  href: string;
  label: string;
  icon: string;
  description?: string;
  children?: MenuItem[];
}
export interface UserMenuItem {
  id: string;
  href: string;
  label: string;
  badge: number | null;
  badgeLabel?: string;
}

import {
  englishTranslate,
  type InterfaceTranslator,
} from '../../i18n/translate.js';
/** Request-local presentation helpers. Canonical persisted command grammar stays unchanged. */
export function createLocalizedMenu(
  shellTranslate: InterfaceTranslator = englishTranslate,
  locale = 'en',
) {
  function modelHref(model: string): string {
    return `/m/${encodeURIComponent(model)}`;
  }
  function buildMenu(
    description: Pick<
      Description,
      | 'models'
      | 'reports'
      | 'experience'
      | 'salePosting'
      | 'transactions'
      | 'packageActions'
      | 'documents'
    > | null,
  ): MenuItem[] {
    const items: MenuItem[] = [
      {
        id: 'home',
        href: '/',
        label: shellTranslate('app_shell.menu.home_3a7869'),
        icon: 'home',
      },
    ];
    const icons = modelIcons(description?.models ?? {});
    const posting = description?.salePosting;
    if (posting) {
      icons[posting.sale.model] = 'receipt';
      icons[posting.stock.model] = 'package';
    }
    for (const { model, kind } of description?.transactions ?? [])
      icons[model] = transactionIcons[kind];
    for (const name of modelNavigation(description).primary)
      items.push({
        id: `model:${name}`,
        href: modelHref(name),
        label: description?.models[name]?.label || name,
        icon: icons[name],
      });
    // What the packages that are on let a person do (#6693).
    if (description?.packageActions)
      items.push({
        id: 'actions',
        href: '/actions',
        label: shellTranslate('app_shell.menu.actions'),
        icon: 'clipboard',
      });
    // The owner's documents, where the product turned document intake on (#6711).
    if (description?.documents)
      items.push({
        id: 'documents',
        href: '/documents',
        label: shellTranslate('app_shell.menu.documents'),
        icon: 'fileText',
      });
    if (Object.keys(description?.reports ?? {}).length)
      items.push({
        id: 'reports',
        href: '/reports',
        label: shellTranslate('app_shell.menu.reports_dacca3'),
        icon: 'chart',
      });
    return items;
  }
  /**
   * The user menu. `extras.attention` (a count, or null when the queue could
   * not be read) offers "Needs your attention"; `extras.help` offers Help
   * (only a product that ships a manual has it).
   */
  function userMenuItems(
    pending = 0,
    extras: { attention?: number | null; help?: boolean } = {},
  ): UserMenuItem[] {
    const waiting = pending > 0 ? Math.floor(pending) : 0;
    const needs =
      extras.attention && extras.attention > 0
        ? Math.floor(extras.attention)
        : 0;
    return [
      ...(extras.attention !== undefined
        ? [
            {
              id: 'attention',
              href: '/attention',
              label: shellTranslate('app_shell.menu.attention'),
              badge: needs || null,
              ...(needs
                ? {
                    badgeLabel: shellTranslate(
                      'app_shell.menu.attention_waiting',
                      { count: needs },
                    ),
                  }
                : {}),
            },
          ]
        : []),
      {
        id: 'approvals',
        href: '/approvals',
        label: shellTranslate('app_shell.menu.approvals_2bfc34'),
        badge: waiting || null,
        ...(waiting
          ? {
              badgeLabel: shellTranslate(
                'app_shell.menu.waiting_for_your_decision_2ad69e',
                { waiting: waiting },
              ),
            }
          : {}),
      },
      {
        id: 'history',
        href: '/history',
        label: shellTranslate('app_shell.menu.history_0e7696'),
        badge: null,
      },
      {
        id: 'templates',
        href: '/templates',
        label: shellTranslate('app_shell.menu.new_from_template'),
        badge: null,
      },
      {
        id: 'import',
        href: '/import',
        label: shellTranslate('app_shell.menu.import_workbook_690023'),
        badge: null,
      },
      ...(extras.help
        ? [
            {
              id: 'help',
              href: '/help',
              label: shellTranslate('app_shell.menu.help'),
              badge: null,
            },
          ]
        : []),
    ];
  }
  return { modelHref, buildMenu, userMenuItems };
}
export const { modelHref, buildMenu, userMenuItems } = createLocalizedMenu();
