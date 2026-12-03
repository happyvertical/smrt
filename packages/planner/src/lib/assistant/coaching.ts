import { english, type PlannerTranslate } from '../i18n/translate.js';
import type { CommandResult, PlanSnapshot } from '../planner/commands/types.ts';
import type { Recipe } from '../recipes/types.ts';

/** Trusted guidance derived only after execution, never from proposed model prose. */
export function appliedCoaching(
  before: PlanSnapshot,
  after: PlanSnapshot,
  results: readonly CommandResult[],
  _recipes: readonly Recipe[],
  t: PlannerTranslate = english,
): string {
  if (!results.length || results.some((result) => !result.ok)) return '';
  if (!results.some((result) => result.ok && result.receipt.changed)) return '';
  const visible = after.sections.filter((section) => !section.hidden);
  const section = visible.find((candidate) =>
    candidate.items.some((item) => !item.hidden),
  );
  const item = section?.items.find((candidate) => !candidate.hidden);
  const initial = before.recipes.length === 0 && after.recipes.length > 0;
  const guidance =
    initial && section && item
      ? t(
          'planner.copy.this_is_an_interactive_demo_with_fictional_sample_recor_52cafc',
          { section: section.label, item: item.label },
        )
      : '';
  // Successful setup hands the agenda back to the person. Related catalog
  // entries are capabilities, not an ordered list of unsolicited next steps.
  const question =
    initial && item
      ? t('planner.copy.what_else_would_you_like_your_app_to_do_e9d613')
      : '';
  return [guidance, question].filter(Boolean).join(' ');
}

/** Short literal speech, derived from applied state rather than model prose. */
export function appliedSpokenCoaching(
  before: PlanSnapshot,
  after: PlanSnapshot,
  results: readonly CommandResult[],
  t: PlannerTranslate = english,
  locale?: string,
): string {
  if (!results.length || results.some((result) => !result.ok)) return '';
  if (!results.some((result) => result.ok && result.receipt.changed)) return '';
  const visible = after.sections.filter((section) => !section.hidden);
  const initial = before.recipes.length === 0 && after.recipes.length > 0;
  if (
    initial &&
    visible.some((section) => section.items.some((item) => !item.hidden))
  )
    return t(
      'planner.copy.your_demo_app_is_ready_with_fictional_records_open_its__aab3ea',
    );
  const previous = new Set(
    before.sections.flatMap((section) => section.items.map((item) => item.id)),
  );
  const added = visible.flatMap((section) =>
    section.items
      .filter((item) => !item.hidden && !previous.has(item.id))
      .map((item) => ({ section, item })),
  );
  if (added.length) {
    const section = added[0].section.label;
    const location =
      section.length <= 40 && section.split(/\s+/).length <= 6
        ? t('planner.copy.section_in_the_planner_s_main_menu_3ab7fb', {
            section,
          })
        : t('planner.copy.the_planner_s_main_menu_a81912');
    return t(
      added.length === 1
        ? 'planner.copy.added_count_menu_item_find_it_under_location_9a9987'
        : 'planner.copy.added_count_menu_items_find_them_under_location_d5c000',
      {
        count: locale
          ? new Intl.NumberFormat(locale).format(added.length)
          : added.length,
        location,
      },
    );
  }
  return t('planner.copy.your_changes_are_applied_in_the_planner_776eab');
}
