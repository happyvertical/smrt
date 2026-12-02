import { client, proposal, result, saved } from './preview-data.js';

export default {
  packageName: '@happyvertical/smrt-reports',
  displayName: 'Reports',
  displayNameKey: 'reports.metadata.displayname',
  description: 'Saved runtime reports and live results.',
  descriptionKey: 'reports.metadata.description',
  entries: [
    {
      id: 'saved-reports',
      title: 'Saved reports',
      titleKey: 'reports.metadata.entries.saved_reports.title',
      description:
        'Saved reports as cards, whose and archived filters, and archive in a menu.',
      descriptionKey: 'reports.metadata.entries.saved_reports.description',
      loadComponent: () =>
        import('./SavedReports.svelte').then((m) => m.default),
      props: { client: client() },
      order: 1,
    },
    {
      id: 'report-detail',
      title: 'Report detail',
      titleKey: 'reports.metadata.entries.report_detail.title',
      description: 'Money values with chart and table views.',
      descriptionKey: 'reports.metadata.entries.report_detail.description',
      loadComponent: () =>
        import('./ReportDetail.svelte').then((m) => m.default),
      props: { id: saved.id, client: client(), locale: 'en-US' },
      order: 2,
    },
    {
      id: 'report-confirmation',
      title: 'Report confirmation',
      titleKey: 'reports.metadata.entries.report_confirmation.title',
      description: 'Review a bounded proposal before saving.',
      descriptionKey:
        'reports.metadata.entries.report_confirmation.description',
      loadComponent: () =>
        import('./ReportConfirmation.svelte').then((m) => m.default),
      props: { proposal, confirm: async () => saved },
      order: 3,
    },
    {
      id: 'report-picker',
      title: 'Report picker',
      titleKey: 'reports.metadata.entries.report_picker.title',
      description: 'Choose a saved report and its measure.',
      descriptionKey: 'reports.metadata.entries.report_picker.description',
      loadComponent: () =>
        import('./ReportPicker.svelte').then((m) => m.default),
      props: {
        client: client(),
        reportId: saved.id,
        measure: 'total',
        dimension: 'region',
        onchange: () => {},
      },
      order: 4,
    },
    {
      id: 'reports-unavailable',
      title: 'Reports unavailable',
      titleKey: 'reports.metadata.entries.reports_unavailable.title',
      description: 'Static hosts do not make server requests.',
      descriptionKey:
        'reports.metadata.entries.reports_unavailable.description',
      loadComponent: () =>
        import('./RuntimeReportsRoute.svelte').then((m) => m.default),
      props: { serverAvailable: false },
      order: 5,
    },
    {
      id: 'report-empty',
      title: 'Empty report',
      titleKey: 'reports.metadata.entries.report_empty.title',
      description: 'A valid report with no matching rows.',
      descriptionKey: 'reports.metadata.entries.report_empty.description',
      loadComponent: () =>
        import('./ReportResult.svelte').then((m) => m.default),
      props: { result: { ...result, rows: [], rowCount: 0 } },
      order: 6,
    },
  ],
};
