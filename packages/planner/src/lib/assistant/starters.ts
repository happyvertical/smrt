import { english, type PlannerTranslate } from '../i18n/translate.js';
import {
  type PlannerReportSource,
  sourceCaptionKey,
} from '../reports/sources.ts';

/** Examples use only the active plan's declared runtime report sources. */
export function plannerConversationStarters(
  sources: readonly PlannerReportSource[],
  t: PlannerTranslate = english,
  hasMessage?: (key: string) => boolean,
) {
  const starters = [
    {
      label: t('planner.copy.help_me_plan_my_app_a238ed'),
      prompt:
        'Help me plan my app. Ask me what my business needs before adding recipes.',
    },
  ];
  const source = sources[0];
  if (!source)
    return [
      ...starters,
      {
        label: t('planner.copy.what_should_my_app_track_fb0efb'),
        prompt:
          'Help me work out what my business app should track. Ask about my business first.',
      },
    ];
  const key = sourceCaptionKey(source);
  const label = key && hasMessage?.(key) ? t(key) : source.label;
  starters.push({
    label: t('planner.copy.report_on_source_8e09ee', { source: label }),
    prompt: `Create a runtime report counting ${source.label} in the sample data.`,
  });
  if (source.dateField)
    starters.push({
      label: t('planner.copy.source_by_month_49df4c', { source: label }),
      prompt: `Create a runtime report counting ${source.label} by month using ${source.dateField} in the sample data.`,
    });
  if (source.amountField)
    starters.push({
      label: t('planner.copy.source_totals_67b1a6', { source: label }),
      prompt: `Create a runtime report showing the total ${source.amountField} for ${source.label} in the sample data.`,
    });
  return starters;
}
