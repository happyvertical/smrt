import type {
  ApplicationCollectionSeed,
  ApplicationDataScope,
  ApplicationView,
  ApplicationViewSeed,
  SmrtWebCollectionDefinition,
} from '@happyvertical/smrt-web';
import type { Summary } from '../../src/web/__tests__/application-data/service.js';

export interface Bootstrap {
  scope: ApplicationDataScope;
  folder: string;
  summary?: ApplicationViewSeed;
  collection?: ApplicationCollectionSeed;
  preload: boolean;
}

export const notes: SmrtWebCollectionDefinition<{ title: string }> = {
  name: 'notes',
  className: 'Note',
  endpoint: '/notes',
  idField: 'id',
  actions: ['list'],
  fields: { title: { type: 'text', required: true } },
};

export function summary(
  screen: 'list' | 'detail',
): ApplicationView<string, Summary> {
  return {
    name: screen === 'list' ? 'notes.summary' : 'notes.detail',
    version: '1',
    dependencies: [notes.name],
    policy: 'protected',
    parseParams(folder) {
      if (typeof folder !== 'string') throw new Error('Invalid folder');
      return folder;
    },
    parseResult(value) {
      if (
        !value ||
        typeof value !== 'object' ||
        !('count' in value) ||
        typeof value.count !== 'number' ||
        !Number.isSafeInteger(value.count) ||
        !('latest' in value) ||
        typeof value.latest !== 'string'
      ) {
        throw new Error('Invalid summary');
      }
      return { count: value.count, latest: value.latest };
    },
    async load(folder, { signal, revision }) {
      const response = await fetch(
        `/summary?folder=${encodeURIComponent(folder)}`,
        {
          signal,
          headers: revision ? { 'If-None-Match': `"${revision}"` } : {},
        },
      );
      if (response.status === 403) return { kind: 'denied' };
      if (!response.ok) throw new Error('Summary unavailable');
      return response.json();
    },
  };
}

export const list = summary('list');
export const detail = summary('detail');
