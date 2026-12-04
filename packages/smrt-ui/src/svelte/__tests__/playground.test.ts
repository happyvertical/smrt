import { describe, expect, it } from 'vitest';
import { getMessagePlaceholders } from '../../i18n/catalog.js';
import { playgroundSpanishMessages } from '../../i18n/catalog.playground.es.js';
import { getRegisteredDefault } from '../../i18n/registry.js';
import * as publicPlayground from '../../playground.js';

const playground = publicPlayground.default;
const expected = [
  [
    'permission-picker',
    'permission_picker',
    'grouped_searchable_native_form_permission_grants_with_retained_server_retry_selections',
  ],
  [
    'code-selectors',
    'currency_country_province',
    'localized_code_choices_retained_values_and_free_text_regions',
  ],
  [
    'base-controls',
    'base_controls',
    'inputs_select_textarea_toggle_form_grouping_buttons_and_status_badges',
  ],
  [
    'interactive-controls',
    'interactive_controls',
    'checkboxes_switches_radios_sliders_ranges_segmented_choices_comboboxes_multiselect_tags_date_time_fi',
  ],
  [
    'feedback-overlays',
    'feedback_overlays',
    'alerts_toasts_progress_meters_spinners_popovers_menus_disclosure_accordions_and_drawers',
  ],
  [
    'collections',
    'collections_content_lists',
    'reusable_collection_toolbar_and_selectable_list_grid_pattern_for_content_heavy_applications',
  ],
  [
    'data-table',
    'data_table',
    'accessible_local_and_manual_tables_with_query_lifecycle_states_grouped_reports_saved_layout_responsi',
  ],
  [
    'calendar',
    'calendar',
    'time_zone_aware_month_grid_with_all_day_bands_and_n_more_and_the_phone_agenda_day_strip_day_list',
  ],
  [
    'capture',
    'camera_signature_capture',
    'live_camera_capture_with_review_and_retake_and_a_stylus_aware_signature_pad_both_posting_files_throu',
  ],
  [
    'styleless-mode',
    'styleless_mode_heading',
    'toggle_unstyled_css_across_the_catalogue_components_keep_layout_and_drop_their_themed_look_so_consum',
  ],
  [
    'touch-tools',
    'touch_keypad_document_viewer',
    'glove_sized_number_money_keypad_with_integer_minor_units_and_a_pinch_zoom_document_viewer_that_reads',
  ],
] as const;

describe('smrt-ui playground', () => {
  it('publishes themed base-control, data-table, capture, and touch previews', () => {
    expect(playground.packageName).toBe('@happyvertical/smrt-ui');
    expect(playground.entries.map((entry) => entry.id)).toEqual([
      'permission-picker',
      'code-selectors',
      'base-controls',
      'interactive-controls',
      'feedback-overlays',
      'collections',
      'data-table',
      'calendar',
      'capture',
      'styleless-mode',
      'touch-tools',
    ]);

    for (const entry of playground.entries) {
      expect(entry.loadComponent).toEqual(expect.any(Function));
      expect(entry.modes).toHaveProperty('mock');
    }
  });
});

describe('localized foundation manifest', () => {
  it('changes interface metadata while retaining preview identity and loaders', () => {
    const spanish = Object.fromEntries(
      playgroundSpanishMessages.map(({ key, template }) => [key, template]),
    );
    const spanishCaption = (suffix: string) => {
      const key = `ui.playground.${suffix}`;
      expect(Object.hasOwn(spanish, key), key).toBe(true);
      return spanish[key];
    };
    expect(publicPlayground.getLocalizedPlayground).toBeTypeOf('function');
    const localized = publicPlayground.getLocalizedPlayground(
      (key) => spanish[key] ?? key,
    );
    expect(localized.displayName).toBe(spanishCaption('ui_foundation'));
    expect(localized.description).toBe(
      spanishCaption(
        'provider_free_controls_and_data_primitives_rendered_in_the_active_s_m_r_t_theme',
      ),
    );
    expect(localized.entries.map(({ id }) => id)).toEqual(
      expected.map(([id]) => id),
    );
    for (const [id, title, description] of expected) {
      const entry = localized.entries.find((item) => item.id === id)!;
      const source = playground.entries.find((item) => item.id === id)!;
      expect(entry.title, id).toBe(spanishCaption(title));
      expect(entry.description, id).toBe(spanishCaption(description));
      expect(entry.loadComponent, id).toBe(source.loadComponent);
      expect(entry.modes.mock.label, id).toBe(spanishCaption('interactive'));
    }
    const english = publicPlayground.getLocalizedPlayground(
      (key) => getRegisteredDefault(key) ?? key,
    );
    expect(english).toEqual(playground);
  });

  it('ships Spanish messages with the same named placeholders as English', () => {
    for (const { key, template } of playgroundSpanishMessages) {
      const english = getRegisteredDefault(key);
      expect(english, key).toBeDefined();
      expect(getMessagePlaceholders(template), key).toEqual(
        getMessagePlaceholders(english!),
      );
    }
  });
});
