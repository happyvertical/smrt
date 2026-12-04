import { english, type PlannerTranslate } from './translate.js';

const countKeys = {
  records: {
    one: 'planner.copy.count_record_77c48a',
    other: 'planner.copy.count_records_8ebc75',
  },
  fields: {
    one: 'planner.copy.count_field_86a1e5',
    other: 'planner.copy.count_fields_38edde',
  },
  features: {
    one: 'planner.copy.count_feature_1f60f8',
    other: 'planner.copy.count_features_393c40',
  },
  images: {
    one: 'planner.copy.count_image_bd7307',
    other: 'planner.copy.count_images_8848e3',
  },
  combinations: {
    one: 'planner.copy.count_combination_4f7c95',
    other: 'planner.copy.count_combinations_8e73d1',
  },
} as const;

export function plannerCount(
  count: number,
  noun: keyof typeof countKeys,
  locale: string,
  t: PlannerTranslate = english,
): string {
  const category =
    new Intl.PluralRules(locale).select(count) === 'one' ? 'one' : 'other';
  return t(countKeys[noun][category], {
    count: new Intl.NumberFormat(locale).format(count),
  });
}
