/** Framework-owned metadata; record and protocol values remain unchanged. */
import { defineMessages } from '@happyvertical/smrt-ui/i18n';
export const metadataMessages = defineMessages({
  'reports.metadata.displayname': 'Reports',
  'reports.metadata.description': 'Saved runtime reports and live results.',
  'reports.metadata.entries.saved_reports.title': 'Saved reports',
  'reports.metadata.entries.saved_reports.description':
    'Saved reports as cards, whose and archived filters, and archive in a menu.',
  'reports.metadata.entries.report_detail.title': 'Report detail',
  'reports.metadata.entries.report_detail.description':
    'Money values with chart and table views.',
  'reports.metadata.entries.report_confirmation.title': 'Report confirmation',
  'reports.metadata.entries.report_confirmation.description':
    'Review a bounded proposal before saving.',
  'reports.metadata.entries.report_picker.title': 'Report picker',
  'reports.metadata.entries.report_picker.description':
    'Choose a saved report and its measure.',
  'reports.metadata.entries.reports_unavailable.title': 'Reports unavailable',
  'reports.metadata.entries.reports_unavailable.description':
    'Static hosts do not make server requests.',
  'reports.metadata.entries.report_empty.title': 'Empty report',
  'reports.metadata.entries.report_empty.description':
    'A valid report with no matching rows.',
  'reports.recipes.reports.materialized.label': 'Scheduled reports',
  'reports.recipes.reports.materialized.summary':
    'Keep totals and trends ready to read, refreshed on a schedule and open to the assistant.',
  'reports.recipes.reports.runtime.label': 'Reports',
  'reports.recipes.reports.runtime.summary':
    'Ask for a report, approve it, and share its live totals with your team.',
  'reports.recipes.reports.runtime.nav.runtimereport.label': 'Saved reports',
  'reports.recipes.reports.runtime.nav.runtimereport.noun': 'report',
  'reports.recipes.reports.runtime.nav.runtimereport.description':
    'Reports your team approved, kept up to date.',
  'reports.recipes.reports.runtime.surfaces.saved_reports.label':
    'Saved reports',
  'reports.recipes.reports.runtime.surfaces.saved_reports.description':
    'Your team’s saved reports with their latest figures.',
  'reports.recipes.reports.runtime.surfaces.saved_reports.options.limit.label':
    'Reports shown',
  'reports.recipes.reports.runtime.surfaces._happyvertical_smrt_reports_svelte_runtimereportsroute.label':
    'Reports',
  'reports.recipes.reports.runtime.surfaces._happyvertical_smrt_reports_svelte_runtimereportdetailroute.label':
    'Report detail',
  'reports.recipes.reports.runtime.surfaces.runtime_report_chart.label':
    'Report chart',
  'reports.recipes.reports.runtime.surfaces.runtime_report_chart.description':
    'Chart a measure from a saved report.',
  'reports.recipes.reports.runtime.surfaces.runtime_report_chart.options.reportid.label':
    'Report',
  'reports.recipes.reports.runtime.surfaces.runtime_report_chart.options.measure.label':
    'Measure',
  'reports.recipes.reports.runtime.surfaces.runtime_report_chart.options.dimension.label':
    'Dimension',
});
