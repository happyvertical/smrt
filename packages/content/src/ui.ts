/**
 * Content Module UI Slot Declarations
 *
 * This file defines the UI extension points for the content module.
 * UI components are implemented in the ./svelte subpath.
 */

import type { ModuleUISlot, SmrtModuleMeta } from '@happyvertical/smrt-types';

/**
 * Content module UI slots
 */
export const CONTENT_UI_SLOTS: Record<string, ModuleUISlot> = {
  'article-card': {
    id: 'article-card',
    label: 'Article Card',
    labelKey: 'content.metadata.module_label_1',
    description: 'Article preview card with title, excerpt, and metadata',
    descriptionKey: 'content.metadata.module_description_2',
    icon: 'file-text',
    category: 'display',
    order: 1,
    propsInterface: 'ArticleCardProps',
  },
  'article-list': {
    id: 'article-list',
    label: 'Article List',
    labelKey: 'content.metadata.module_label_3',
    description: 'Grid or list of article cards',
    descriptionKey: 'content.metadata.module_description_4',
    icon: 'list',
    category: 'list',
    order: 2,
    propsInterface: 'ArticleListProps',
  },
  markdown: {
    id: 'markdown',
    label: 'Markdown',
    labelKey: 'content.metadata.module_label_5',
    description: 'Markdown content renderer with syntax highlighting',
    descriptionKey: 'content.metadata.module_description_6',
    icon: 'code',
    category: 'display',
    order: 3,
    propsInterface: 'MarkdownProps',
  },
};

/**
 * Content module metadata
 */
export const CONTENT_MODULE_META: SmrtModuleMeta = {
  name: '@happyvertical/smrt-content',
  displayName: 'Content',
  displayNameKey: 'content.metadata.module_displayName_7',
  description: 'Content processing: documents, web content, and media',
  descriptionKey: 'content.metadata.module_description_8',
  uiSlots: CONTENT_UI_SLOTS,
  models: ['Content', 'Article', 'Document'],
  collections: ['ContentCollection', 'ArticleCollection', 'DocumentCollection'],
};
