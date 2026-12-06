import { createI18nContext } from '@happyvertical/smrt-ui/i18n';
import { expect, it } from 'vitest';
import { plannerConversationStarters } from '../src/lib/assistant/starters.ts';
import { resolvePlannerSnapshot } from '../src/lib/i18n/snapshot.ts';
import { recipes } from '../src/lib/recipes/index.ts';
import {
  plannerReportSources,
  sourceCaptionKey,
} from '../src/lib/reports/sources.ts';

it('offers an intentional planning start for an empty app', () => {
  const result = plannerConversationStarters([]);
  expect(result.map((value) => value.label)).toEqual([
    'Help me plan my app',
    'What should my app track?',
  ]);
  expect(
    result.every((value) => !value.prompt.includes('runtime report')),
  ).toBe(true);
});
it('uses only real source fields for runtime report questions', () => {
  const sources = plannerReportSources(['commerce.sales'], recipes);
  expect(sources.length).toBeGreaterThan(0);
  const result = plannerConversationStarters(sources);
  expect(result).toContainEqual({
    label: `Report on ${sources[0].label}`,
    prompt: `Create a runtime report counting ${sources[0].label} in the sample data.`,
  });
  expect(result.some((value) => value.label.endsWith('by month'))).toBe(
    !!sources[0].dateField,
  );
  expect(result.some((value) => value.label.endsWith('totals'))).toBe(
    !!sources[0].amountField,
  );
});

it('uses only an explicit available source key for starter captions while preserving raw prompt text', () => {
  const [source] = plannerReportSources(['commerce.invoicing'], recipes);
  if (!source) throw new Error('No stock invoice report source');
  const key = sourceCaptionKey(source);
  if (!key) throw new Error('No stock invoice report caption key');
  const store = createI18nContext(resolvePlannerSnapshot('es', { [key]: key }));
  const caption = (name: string) =>
    store.t('planner.copy.report_on_source_8e09ee', { source: name });
  const starters = (input: typeof source, hasMessage = store.hasMessage) =>
    plannerConversationStarters([input], store.t, hasMessage)[1];
  expect(starters(source)).toEqual({
    label: caption(key),
    prompt: 'Create a runtime report counting Invoices in the sample data.',
  });
  expect(starters(source, () => false)?.label).toBe(caption('Invoices'));
  expect(starters({ ...source, label: key })).toEqual({
    label: caption(key),
    prompt: `Create a runtime report counting ${key} in the sample data.`,
  });
});
