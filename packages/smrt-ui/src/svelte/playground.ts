import { P } from '../i18n/strings.playground.js';

const loadBaseControls = () =>
  import('./playground/BaseControlsPreview.svelte');
const loadDataTable = () => import('./playground/DataTablePreview.svelte');
const loadInteractiveControls = () =>
  import('./playground/InteractiveControlsPreview.svelte');
const loadFeedback = () => import('./playground/FeedbackPreview.svelte');
const loadCollections = () => import('./playground/CollectionsPreview.svelte');
const loadCalendar = () => import('./playground/CalendarPreview.svelte');
const loadCapture = () => import('./playground/CapturePreview.svelte');
const loadTouchTools = () => import('./playground/TouchToolsPreview.svelte');
const loadPermissionPicker = () =>
  import('./playground/PermissionPickerPreview.svelte');
const loadStyleless = () => import('./playground/StylelessPreview.svelte');

const playground = {
  packageName: '@happyvertical/smrt-ui',
  displayName: 'UI Foundation',
  displayNameKey: P['ui.playground.ui_foundation'],
  descriptionKey:
    P[
      'ui.playground.provider_free_controls_and_data_primitives_rendered_in_the_active_s_m_r_t_theme'
    ],
  description:
    'Provider-free controls and data primitives rendered in the active s-m-r-t theme.',
  entries: [
    {
      id: 'permission-picker',
      title: 'Permission Picker',
      titleKey: P['ui.playground.permission_picker'],
      descriptionKey:
        P[
          'ui.playground.grouped_searchable_native_form_permission_grants_with_retained_server_retry_selections'
        ],
      description:
        'Grouped, searchable native-form permission grants with retained server retry selections.',
      loadComponent: loadPermissionPicker,
      order: 9,
      tags: ['forms', 'permissions', 'roles', 'search'],
      modes: {
        mock: {
          label: 'Interactive',
          labelKey: P['ui.playground.interactive'],
        },
      },
    },
    {
      id: 'code-selectors',
      title: 'Currency, Country & Province',
      titleKey: P['ui.playground.currency_country_province'],
      descriptionKey:
        P[
          'ui.playground.localized_code_choices_retained_values_and_free_text_regions'
        ],
      description:
        'Localized code choices, retained values, and free-text regions.',
      loadComponent: () => import('./playground/CodeSelectorsPreview.svelte'),
      order: 8,
      tags: ['forms', 'currency', 'address'],
      modes: {
        mock: {
          label: 'Interactive',
          labelKey: P['ui.playground.interactive'],
        },
      },
    },
    {
      id: 'base-controls',
      title: 'Base Controls',
      titleKey: P['ui.playground.base_controls'],
      descriptionKey:
        P[
          'ui.playground.inputs_select_textarea_toggle_form_grouping_buttons_and_status_badges'
        ],
      description:
        'Inputs, select, textarea, toggle, form grouping, buttons, and status badges.',
      loadComponent: loadBaseControls,
      order: 1,
      tags: ['forms', 'inputs', 'buttons', 'badges'],
      modes: {
        mock: {
          label: 'Interactive',
          labelKey: P['ui.playground.interactive'],
        },
      },
    },
    {
      id: 'interactive-controls',
      title: 'Interactive Controls',
      titleKey: P['ui.playground.interactive_controls'],
      descriptionKey:
        P[
          'ui.playground.checkboxes_switches_radios_sliders_ranges_segmented_choices_comboboxes_multiselect_tags_date_time_fi'
        ],
      description:
        'Checkboxes, switches, radios, sliders, ranges, segmented choices, comboboxes, multiselect, tags, date/time, files, and agent interaction.',
      loadComponent: loadInteractiveControls,
      order: 2,
      tags: ['forms', 'sliders', 'choices', 'agent-interaction'],
      modes: {
        mock: {
          label: 'Interactive',
          labelKey: P['ui.playground.interactive'],
        },
      },
    },
    {
      id: 'feedback-overlays',
      title: 'Feedback & Overlays',
      titleKey: P['ui.playground.feedback_overlays'],
      descriptionKey:
        P[
          'ui.playground.alerts_toasts_progress_meters_spinners_popovers_menus_disclosure_accordions_and_drawers'
        ],
      description:
        'Alerts, toasts, progress, meters, spinners, popovers, menus, disclosure, accordions, and drawers.',
      loadComponent: loadFeedback,
      order: 3,
      tags: ['feedback', 'progress', 'overlays'],
      modes: {
        mock: {
          label: 'Interactive',
          labelKey: P['ui.playground.interactive'],
        },
      },
    },
    {
      id: 'collections',
      title: 'Collections & Content Lists',
      titleKey: P['ui.playground.collections_content_lists'],
      descriptionKey:
        P[
          'ui.playground.reusable_collection_toolbar_and_selectable_list_grid_pattern_for_content_heavy_applications'
        ],
      description:
        'Reusable collection toolbar and selectable list/grid pattern for content-heavy applications.',
      loadComponent: loadCollections,
      order: 4,
      tags: ['content', 'list', 'grid', 'search'],
      modes: {
        mock: {
          label: 'Interactive',
          labelKey: P['ui.playground.interactive'],
        },
      },
    },
    {
      id: 'data-table',
      title: 'Data Table',
      titleKey: P['ui.playground.data_table'],
      descriptionKey:
        P[
          'ui.playground.accessible_local_and_manual_tables_with_query_lifecycle_states_grouped_reports_saved_layout_responsi'
        ],
      description:
        'Accessible local and manual tables with query lifecycle states, grouped reports, saved layout, responsive overflow, and virtualization.',
      loadComponent: loadDataTable,
      order: 5,
      tags: ['data', 'table', 'manual-query', 'reporting', 'accessibility'],
      modes: {
        mock: {
          label: 'Interactive',
          labelKey: P['ui.playground.interactive'],
        },
      },
    },
    {
      id: 'calendar',
      title: 'Calendar',
      titleKey: P['ui.playground.calendar'],
      descriptionKey:
        P[
          'ui.playground.time_zone_aware_month_grid_with_all_day_bands_and_n_more_and_the_phone_agenda_day_strip_day_list'
        ],
      description:
        'Time-zone-aware month grid with all-day bands and "+N more", and the phone agenda (day strip + day list).',
      loadComponent: loadCalendar,
      order: 6,
      tags: ['calendar', 'events', 'agenda', 'mobile'],
      modes: {
        mock: {
          label: 'Interactive',
          labelKey: P['ui.playground.interactive'],
        },
      },
    },
    {
      id: 'capture',
      title: 'Camera & Signature Capture',
      titleKey: P['ui.playground.camera_signature_capture'],
      descriptionKey:
        P[
          'ui.playground.live_camera_capture_with_review_and_retake_and_a_stylus_aware_signature_pad_both_posting_files_throu'
        ],
      description:
        'Live camera capture with review and retake, and a stylus-aware signature pad, both posting files through a native multipart form.',
      loadComponent: loadCapture,
      order: 7,
      tags: ['forms', 'camera', 'signature', 'files'],
      modes: {
        mock: {
          label: 'Interactive',
          labelKey: P['ui.playground.interactive'],
        },
      },
    },
    {
      id: 'styleless-mode',
      title: 'Styleless Mode',
      titleKey: P['ui.playground.styleless_mode_heading'],
      descriptionKey:
        P[
          'ui.playground.toggle_unstyled_css_across_the_catalogue_components_keep_layout_and_drop_their_themed_look_so_consum'
        ],
      description:
        'Toggle unstyled.css across the catalogue: components keep layout and drop their themed look, so consumer CSS can restyle them.',
      loadComponent: loadStyleless,
      order: 10,
      tags: ['styling', 'styleless', 'layers', 'restyling'],
      modes: {
        mock: {
          label: 'Interactive',
          labelKey: P['ui.playground.interactive'],
        },
      },
    },
    {
      id: 'touch-tools',
      title: 'Touch Keypad & Document Viewer',
      titleKey: P['ui.playground.touch_keypad_document_viewer'],
      descriptionKey:
        P[
          'ui.playground.glove_sized_number_money_keypad_with_integer_minor_units_and_a_pinch_zoom_document_viewer_that_reads'
        ],
      description:
        'Glove-sized number/money keypad with integer minor units, and a pinch-zoom document viewer that reads files through an injected fetch.',
      loadComponent: loadTouchTools,
      order: 11,
      tags: ['forms', 'touch', 'keypad', 'money', 'pdf', 'viewer'],
      modes: {
        mock: {
          label: 'Interactive',
          labelKey: P['ui.playground.interactive'],
        },
      },
    },
  ],
};

/** Resolve manifest copy inside a host reactive derivation using its active translator. */
export function getLocalizedPlayground(t: (key: string) => string) {
  return {
    ...playground,
    displayName: t(playground.displayNameKey),
    description: t(playground.descriptionKey),
    entries: playground.entries.map((entry) => ({
      ...entry,
      title: t(entry.titleKey),
      description: t(entry.descriptionKey),
      modes: {
        mock: { ...entry.modes.mock, label: t(entry.modes.mock.labelKey) },
      },
    })),
  };
}

export default playground;
