import { defineMessages } from '@happyvertical/smrt-ui/i18n/registry';
export const M = defineMessages({
  'planner.cookbook.hydration.backed_up':
    'The saved cookbook could not be read ({reason}) and was kept aside; starting empty.',
  'planner.cookbook.hydration.backup_refused':
    'The saved cookbook could not be read ({reason}). Starting empty without overwriting it; import or reset to save again.',
  'planner.cookbook.hydration.dropped':
    'Some saved page customisations could not be used and were removed: {details}',
  'planner.cookbook.hydration.unavailable_one':
    "{count} recipe in this cookbook isn't available in this version: {ids}. They are kept when you save or export.",
  'planner.cookbook.hydration.unavailable_many':
    "{count} recipes in this cookbook aren't available in this version: {ids}. They are kept when you save or export.",
  'planner.route.blueprint_moved':
    'The Blueprint moved to {tab} in the Planner.',
  'planner.route.cookbook_moved': 'Find the Cookbook on {tab} in the Planner.',
  'planner.route.export_link': 'the Export tab',
  'planner.route.recipe_options': '{section} options',
  'planner.route.recipe_options_title': '{section} options · SMRT Planner',
  'planner.route.recipe_help': '{section} help',
  'planner.route.recipe_help_title': '{section} help · SMRT Planner',
  'planner.shell.static_demo': 'static demo',
  'planner.shell.ai_status': 'AI status',
  'planner.report.invalid_value':
    'That value does not fit {source}. What value did you mean?',
  'planner.report.invalid_operation':
    'I cannot use that operation on {source}. What should the report show instead?',
  'planner.report.build_failed':
    'I could not build that report. What should it show?',
  'planner.settings.tax.default_code': 'Default {rate}',
  'planner.settings.tax.component': 'Tax {rate}',
  'planner.copy.s_models_declare_saving_writes_field_policies_held_in_m_bd6f74':
    "'s models declare. Saving\n        writes field policies, held in memory for now.",
  'planner.copy.https_or_this_computer_36ffa6': '(https, or this computer).',
  'planner.copy.not_in_your_app_yet_43efa9': '(not in your app yet)',
  'planner.copy.from_the_default_tax_rate_a_line_can_choose_another_cod_ac2c73':
    '),\n    from the default tax rate. A line can choose another code; an exempt\n    customer pays none.',
  'planner.copy.or_download_the_cookbook_and_run_93a725':
    '), or download the cookbook and run',
  'planner.copy.to_make_the_app_from_it_yourself_run_this_where_the_fil_10dd43':
    '). To make the app from\n        it yourself, run this where the file is:',
  'planner.copy.and_sent_only_to_e40917': ', and sent only to',
  'planner.copy.downloaded_once_442f76': ', downloaded once.',
  'planner.copy.one_sku_each_d052e7': ', one\n          SKU each',
  'planner.copy.running_on_this_device_159ec1': ', running on this device.',
  'planner.copy.which_understands_more_478e24':
    ', which\n            understands more.',
  'planner.copy.clearing_the_editor_removes_your_custom_styles_styles_a_7c9dbd':
    '. Clearing the editor removes your custom styles. Styles apply only inside the app shell and cannot load files from other sites; add',
  'planner.copy.ai_models_ae2bc7': '/ AI models',
  'planner.copy.all_packages_a2af96': '/ All packages',
  'planner.copy.help_1ee597': '/ Help',
  'planner.copy.what_it_needs_sets_81d1d8': '; what it needs sets',
  'planner.copy.a_better_voice_you_can_download_is_coming_3eb295':
    'A better voice you can download is coming.',
  'planner.copy.a_cookbook_is_a_ready_made_starting_point_the_recipes_m_1a5811':
    'A cookbook is a ready-made starting point: the recipes, menu and settings a\n    kind of business usually needs. Pick one, look it over, then change\n    anything in the other tabs.',
  'planner.copy.a_key_is_saved_for_another_address_so_it_is_not_used_he_3e46dd':
    'A key is saved for another address, so it is not used here. Paste it again for this address.',
  'planner.copy.ai_11fb68': 'AI',
  'planner.copy.ai_models_35b8cb': 'AI models',
  'planner.copy.ai_models_smrt_planner_f599d3': 'AI models · smrt planner',
  'planner.copy.ai_settings_377c48': 'AI settings',
  'planner.copy.ai_settings_change_model_or_voice_94776c':
    'AI settings: change model or voice',
  'planner.copy.ai_callable_eae039': 'AI-callable',
  'planner.copy.actions_ff8059': 'Actions',
  'planner.copy.add_9fd728': 'Add',
  'planner.copy.add_sizes_or_colors_above_to_build_the_grid_173af7':
    'Add sizes or colors above to build the grid.',
  'planner.copy.add_the_asset_library_recipe_to_show_the_product_galler_2aa395':
    'Add the Asset library recipe to show the product gallery.',
  'planner.copy.add_this_recipe_to_set_its_options_68c693':
    'Add this recipe to set its options.',
  'planner.copy.address_56ef8f': 'Address',
  'planner.copy.advanced_styles_9b53f0': 'Advanced Styles',
  'planner.copy.advanced_styles_smrt_planner_83573a':
    'Advanced Styles · smrt planner',
  'planner.copy.all_a52ace': 'All',
  'planner.copy.all_packages_2d79dd': 'All packages',
  'planner.copy.all_packages_smrt_planner_7f43c5':
    'All packages · smrt planner',
  'planner.copy.also_adds_9d9324': 'Also adds',
  'planner.copy.an_earlier_project_has_been_kept_as_a_recovery_copy_of__3c0cf6':
    'An earlier project has been kept as a recovery copy of its cookbook, sample records and settings. Recover it to replace this project, or discard the copy. Conversations are not remembered.',
  'planner.copy.app_planning_8a2e56': 'App planning',
  'planner.copy.appearance_3907fa': 'Appearance',
  'planner.copy.apply_these_styles_2502bd': 'Apply these styles',
  'planner.copy.ask_your_agent_to_write_styles_here_or_start_with_a_sel_36eaed':
    'Ask your agent to write styles here, or start with a selector like',
  'planner.copy.assistant_391e40': 'Assistant',
  'planner.copy.assistant_mode_adbb9d': 'Assistant mode',
  'planner.copy.assistant_unavailable_5efc56': 'Assistant unavailable',
  'planner.copy.back_to_cd9182': 'Back to',
  'planner.copy.back_to_cookbooks_ccc118': 'Back to cookbooks',
  'planner.copy.back_to_the_planner_0438af': 'Back to the Planner',
  'planner.copy.both_replace_everything_listed_above_download_a_copy_fi_7d5571':
    'Both replace everything listed above; download a copy first to keep it.',
  'planner.copy.brand_colour_e67ab0': 'Brand colour',
  'planner.copy.brand_colour_hex_bc6362': 'Brand colour hex',
  'planner.copy.breadcrumb_2bd873': 'Breadcrumb',
  'planner.copy.browse_by_group_45aa89': 'Browse by group',
  'planner.copy.browse_cookbooks_365466': 'Browse cookbooks',
  'planner.copy.browser_access_ab4b5a': 'Browser access.',
  'planner.copy.browser_voices_bf665a': 'Browser voices',
  'planner.copy.build_your_app_7005f0': 'Build your app',
  'planner.copy.build_edit_validate_and_export_your_cookbook_without_a__ed28d7':
    'Build, edit, validate and export your cookbook without a model. No\n          provider is contacted and no browser model is downloaded.',
  'planner.copy.built_into_your_browser_6a81c0': 'Built into your browser.',
  'planner.copy.cli_commands_a13cc6': 'CLI commands',
  'planner.copy.cli_or_download_the_cookbook_and_run_8a13f1':
    'CLI, or download the cookbook and run',
  'planner.copy.calculated_from_quantity_price_discount_and_tax_39e49b':
    'Calculated from quantity, price, discount and tax.',
  'planner.copy.calculated_from_the_line_items_a73326':
    'Calculated from the line items.',
  'planner.copy.calculated_from_the_payments_applied_to_this_record_e1a02e':
    'Calculated from the payments applied to this record.',
  'planner.copy.cancel_19766e': 'Cancel',
  'planner.copy.changing_modes_happens_only_when_you_choose_it_here_47a713':
    'Changing modes happens only when you choose it here.',
  'planner.copy.checking_this_browser_7a9d60': 'Checking this browser.',
  'planner.copy.choose_brand_colour_0f483a': 'Choose brand colour',
  'planner.copy.clear_selection_cea4d2': 'Clear selection',
  'planner.copy.combinations_fcf218': 'Combinations',
  'planner.copy.connect_other_tools_4461c4': 'Connect other tools',
  'planner.copy.continue_31fbef': 'Continue',
  'planner.copy.continue_with_your_current_plan_de3d2b':
    'Continue with your current plan.',
  'planner.copy.contrast_08795b': 'Contrast',
  'planner.copy.cookbook_applied_586502': 'Cookbook applied',
  'planner.copy.cookbook_file_cd6cfa': 'Cookbook file',
  'planner.copy.cookbooks_9a0d9d': 'Cookbooks',
  'planner.copy.copy_command_9a01fe': 'Copy command',
  'planner.copy.copy_prompt_ffc64b': 'Copy prompt',
  'planner.copy.corner_radius_76a6d9': 'Corner radius',
  'planner.copy.could_not_use_this_cookbook_576ea8':
    'Could not use this cookbook',
  'planner.copy.currency_3ac1a9': 'Currency',
  'planner.copy.custom_css_9d3b9a': 'Custom CSS',
  'planner.copy.default_payment_terms_914757': 'Default payment terms',
  'planner.copy.default_tax_rate_40cadb': 'Default tax rate',
  'planner.copy.defaults_for_this_app_they_apply_to_new_records_only_ex_533fe8':
    'Defaults for this app. They apply to new records only; existing records\n    keep their values.',
  'planner.copy.delete_e2d0a5': 'Delete',
  'planner.copy.demo_status_not_reported_for_this_feature_68a496':
    'Demo status not reported for this feature.',
  'planner.copy.density_77a283': 'Density',
  'planner.copy.discard_saved_copy_713031': 'Discard saved copy',
  'planner.copy.dismiss_preserved_edit_b30db5': 'Dismiss preserved edit',
  'planner.copy.download_cookbook_99c088': 'Download cookbook',
  'planner.copy.download_writes_7e974c': 'Download writes',
  'planner.copy.edit_464c4f': 'Edit',
  'planner.copy.everything_s_m_r_t_can_add_to_your_app_switch_a_feature_fdb623':
    'Everything s-m-r-t can add to your app. Switch a feature on to add it, with\n    what it needs, to your cookbook. Each label says how far it runs in this\n    browser-only demo; menu entries appear in the sidebar, while widgets, pages\n    and panels are listed for the real app and are not mounted here.',
  'planner.copy.export_366489': 'Export',
  'planner.copy.export_action_failed_64ad65': 'Export action failed',
  'planner.copy.export_tab_101292': 'Export tab',
  'planner.copy.export_the_app_c995b9': 'Export the app',
  'planner.copy.exposure_can_only_be_narrowed_20c61c':
    'Exposure (can only be narrowed)',
  'planner.copy.features_5697d0': 'Features',
  'planner.copy.fields_616f48': 'Fields',
  'planner.copy.filter_by_package_07316a': 'Filter by package',
  'planner.copy.font_64d0b3': 'Font',
  'planner.copy.for_connecting_other_software_or_an_ai_assistant_to_thi_408c42':
    'For connecting other software or an AI assistant to this app. All of it is\n    generated by s-m-r-t from the model; none of it was written by hand.',
  'planner.copy.forget_the_key_6a0aa1': 'Forget the key',
  'planner.copy.generated_from_the_parameters_9393b5':
    'Generated from the parameters',
  'planner.copy.getting_ready_03e04a': 'Getting ready…',
  'planner.copy.hands_free_120969': 'Hands-free',
  'planner.copy.hear_35e856': 'Hear',
  'planner.copy.help_text_c4cd2b': 'Help text',
  'planner.copy.hidden_by_the_recipe_e89fb2': 'Hidden by the recipe:',
  'planner.copy.i_don_t_need_ai_let_s_just_build_509ae1':
    "I don't need AI, let's just build",
  'planner.copy.images_stay_in_this_browser_demo_and_are_linked_through_3800a9':
    'Images stay in this browser demo and are linked through ProductAsset.',
  'planner.copy.import_cookbook_ec8ea7': 'Import cookbook…',
  'planner.copy.import_failed_0a26f4': 'Import failed',
  'planner.copy.import_or_reset_project_cd271e': 'Import or reset project',
  'planner.copy.import_swaps_this_cookbook_for_one_from_a_file_reset_pr_cdc6ec':
    'Import swaps this cookbook for one from a file. Reset project also clears\n        your conversation, sample records and current Build it draft.',
  'planner.copy.in_this_cookbook_6b0c1a': 'In this cookbook',
  'planner.copy.in_use_750af7': 'In use',
  'planner.copy.inference_off_c8fec3': 'Inference off',
  'planner.copy.key_99a52d': 'Key',
  'planner.copy.kitchen_edit_needs_attention_43e6fd':
    'Kitchen edit needs attention',
  'planner.copy.kitchen_live_preview_c56db9': 'Kitchen live preview:',
  'planner.copy.label_0e6637': 'Label',
  'planner.copy.live_preview_f65ddc': 'Live preview',
  'planner.copy.loading_sample_data_cc78ac': 'Loading sample data...',
  'planner.copy.loading_47d2a5': 'Loading...',
  'planner.copy.mcp_tools_1a32c9': 'MCP tools',
  'planner.copy.make_this_app_your_own_with_css_changes_appear_as_you_t_4e97ae':
    'Make this app your own with CSS. Changes appear as you type and are saved with your cookbook.',
  'planner.copy.menu_99af66': 'Menu',
  'planner.copy.menu_entries_5ff7f6': 'Menu entries',
  'planner.copy.methods_869662': 'Methods',
  'planner.copy.model_5e2c61': 'Model',
  'planner.copy.model_download_progress_273d2f': 'Model download progress',
  'planner.copy.model_provider_ea7038': 'Model provider',
  'planner.copy.models_d17d2d': 'Models',
  'planner.copy.models_no_recipe_covers_add_one_to_give_it_a_list_and_a_a131b9':
    'Models no recipe covers. Add one to give it a list and a form of its own\n    under More in the menu.',
  'planner.copy.moved_smrt_planner_5ea710': 'Moved · smrt planner',
  'planner.copy.needs_5f9bbd': 'Needs',
  'planner.copy.needs_771ff6': 'Needs:',
  'planner.copy.new_18fdd5': 'New',
  'planner.copy.new_documents_use_48ade2': 'New documents use',
  'planner.copy.next_in_your_terminal_d3c1ab': 'Next, in your terminal:',
  'planner.copy.no_features_match_0558dd': 'No features match "',
  'planner.copy.no_package_is_called_2c983a': 'No package is called',
  'planner.copy.no_packages_match_934411': 'No packages match "',
  'planner.copy.no_records_yet_create_one_above_3b97f2':
    'No records yet. Create one above.',
  'planner.copy.no_thanks_497807': 'No thanks',
  'planner.copy.none_dc937b': 'None',
  'planner.copy.none_yet_bd3ce6': 'None yet.',
  'planner.copy.not_now_a0e63d': 'Not now',
  'planner.copy.not_set_4895f7': 'Not set',
  'planner.copy.nothing_customised_yet_add_recipes_or_apply_a_cookbook__889bd8':
    'Nothing customised yet. Add recipes or apply a cookbook first.',
  'planner.copy.nothing_selected_yet_choose_a_package_below_62ce62':
    'Nothing selected yet. Choose a package below.',
  'planner.copy.on_its_own_it_would_be_ed2476': 'On its own it would be',
  'planner.copy.once_per_document_0feaeb': 'Once per document',
  'planner.copy.options_d0db8b': 'Options',
  'planner.copy.order_6be090': 'Order',
  'planner.copy.package_catalog_ac79a6': 'Package catalog',
  'planner.copy.packages_40a208': 'Packages',
  'planner.copy.paste_it_into_claude_code_codex_or_another_coding_agent_8b7b65':
    'Paste it into Claude Code, Codex or another coding agent. The prompt\n        carries the cookbook, creates the app',
  'planner.copy.paste_your_key_e3c28a': 'Paste your key',
  'planner.copy.per_line_141de1': 'Per line',
  'planner.copy.plan_the_app_98e27a': 'Plan the app',
  'planner.copy.planner_38581d': 'Planner',
  'planner.copy.preserved_cookbook_edit_49e8f3': 'Preserved cookbook edit',
  'planner.copy.preserved_edit_ed0aa9': 'Preserved edit',
  'planner.copy.preview_json_4ad2f6': 'Preview JSON',
  'planner.copy.previous_saved_plan_available_270148':
    'Previous saved plan available',
  'planner.copy.prices_include_tax_a8e706': 'Prices include tax',
  'planner.copy.product_images_b65675': 'Product images',
  'planner.copy.project_985959': 'Project',
  'planner.copy.project_action_could_not_finish_750883':
    'Project action could not finish',
  'planner.copy.project_settings_fccd73': 'Project settings',
  'planner.copy.prompt_for_your_coding_agent_c921d4':
    'Prompt for your coding agent',
  'planner.copy.rest_routes_66054d': 'REST routes',
  'planner.copy.read_replies_aloud_462e51': 'Read replies aloud',
  'planner.copy.read_replies_aloud_text_to_speech_e38325':
    'Read replies aloud, text to speech',
  'planner.copy.recipes_d66428': 'Recipes',
  'planner.copy.record_not_found_60de36': 'Record not found',
  'planner.copy.recover_previous_plan_3f6499': 'Recover previous plan',
  'planner.copy.recover_the_previous_plan_c1c93a': 'Recover the previous plan?',
  'planner.copy.remember_this_plan_bef2b5': 'Remember this plan',
  'planner.copy.remembering_keeps_your_cookbook_sample_records_and_sett_f4b40c':
    'Remembering keeps your cookbook, sample records and settings on this device after the session ends. Conversations and contact or request drafts still stay in the current tab session. Turn it off to remove the remembered project copy.',
  'planner.copy.remove_them_c4152f': 'Remove them',
  'planner.copy.reorder_move_or_hide_navigation_entries_and_choose_whic_2efcdb':
    'Reorder, move or hide navigation entries and choose which panels show.\n          The layout is saved with the cookbook.',
  'planner.copy.replace_the_current_cookbook_7909ea':
    'Replace the current cookbook?',
  'planner.copy.replaces_your_current_recipes_menu_and_sample_records_73910f':
    'Replaces your current recipes, menu and sample records.',
  'planner.copy.replaces_your_recipes_menu_and_sample_records_bf4d02':
    'Replaces your recipes, menu and sample records.',
  'planner.copy.reset_brand_colour_ad4a0f': 'Reset brand colour',
  'planner.copy.reset_project_b81442': 'Reset project',
  'planner.copy.reset_this_project_e33154': 'Reset this project?',
  'planner.copy.reset_to_recipe_defaults_abb801': 'Reset to recipe defaults',
  'planner.copy.retry_same_edit_855d05': 'Retry same edit',
  'planner.copy.save_1509f5': 'Save',
  'planner.copy.save_options_8d9fe6': 'Save options',
  'planner.copy.search_49c266': 'Search',
  'planner.copy.search_features_553524': 'Search features',
  'planner.copy.search_models_packages_and_fields_64eab2':
    'Search models, packages and fields',
  'planner.copy.search_packages_d700f7': 'Search packages',
  'planner.copy.search_packages_models_and_fields_eb9774':
    'Search packages, models and fields',
  'planner.copy.secrets_names_only_a2e153': 'Secrets (names only):',
  'planner.copy.section_not_found_148db3': 'Section not found',
  'planner.copy.send_to_kitchen_is_off_23e459': 'Send to kitchen is off',
  'planner.copy.send_to_kitchen_needs_its_link_63c8f1':
    'Send to kitchen needs its link',
  'planner.copy.send_when_i_stop_talking_9009ce': 'Send when I stop talking',
  'planner.copy.sends_your_message_after_a_short_pause_needs_hands_free_81f1a3':
    'Sends your message after a short pause. Needs Hands-free.',
  'planner.copy.sent_to_the_kitchen_40740d': 'Sent to the kitchen',
  'planner.copy.server_aef7de': 'Server',
  'planner.copy.set_up_the_assistant_472a04': 'Set up the assistant',
  'planner.copy.set_up_your_assistant_24f378': 'Set up your assistant',
  'planner.copy.settings_74a883': 'Settings',
  'planner.copy.shape_and_contrast_7feacf': 'Shape and contrast',
  'planner.copy.show_all_2150d8': 'Show all',
  'planner.copy.single_records_f9f60b': 'Single records',
  'planner.copy.speak_cb09d4': 'Speak',
  'planner.copy.specs_e1f443': 'Specs',
  'planner.copy.speech_model_b2f052': 'Speech model',
  'planner.copy.speech_model_download_65e575': 'Speech model download',
  'planner.copy.start_when_i_talk_stop_when_i_pause_230bb3':
    'Start when I talk, stop when I pause.',
  'planner.copy.stays_on_while_52f861': 'Stays on while',
  'planner.copy.stop_using_ef22ba': 'Stop using',
  'planner.copy.stored_in_the_05f2bf': 'Stored in the',
  'planner.copy.tax_codes_4794ed': 'Tax codes',
  'planner.copy.tax_rounding_ab8fb4': 'Tax rounding',
  'planner.copy.test_connection_5bcf31': 'Test connection',
  'planner.copy.the_blueprint_moved_to_the_planner_s_2de9bc':
    "The Blueprint moved to the Planner's",
  'planner.copy.the_cookbook_is_in_the_planner_s_5e4aab':
    "The Cookbook is in the Planner's",
  'planner.copy.the_app_is_paused_until_this_edit_is_retried_the_same_c_dde274':
    'The app is paused until this edit is retried. The same command will be sent so Kitchen can safely recognize a previous success.',
  'planner.copy.the_assistant_is_not_set_up_adac8b':
    'The assistant is not set up.',
  'planner.copy.the_assistant_runs_a_small_model_on_your_graphics_card__d808b7':
    'The assistant runs a small model on your graphics card using WebGPU, and\n        this browser does not offer it. Try a recent Chrome, Edge or Safari on a\n        computer. Nothing else changes: the cards on the Planner page add and\n        remove recipes without it.',
  'planner.copy.the_assistant_s_language_model_97c7d1':
    "The assistant's language model",
  'planner.copy.the_country_codes_are_smrt_s_examples_check_they_apply__210116':
    'The country codes are smrt’s examples; check they apply before using one.',
  'planner.copy.the_kitchen_could_not_use_this_cookbook_c96aa4':
    'The kitchen could not use this cookbook',
  'planner.copy.the_kitchen_is_running_but_this_page_was_opened_without_805f36':
    'The kitchen is running, but this page was opened without its one-time\n      token. Open the address',
  'planner.copy.the_model_could_not_start_27b63d': 'The model could not start:',
  'planner.copy.the_planner_will_show_your_app_here_as_we_plan_it_16fdfa':
    'The planner will show your app here as we plan it.',
  'planner.copy.the_speech_model_is_already_on_this_device_turn_on_voic_c86a19':
    'The speech model is already on this device. Turn on voice typing to\n          talk to the assistant?',
  'planner.copy.the_whole_catalog_a_package_at_a_time_recipes_on_the_pl_190eff':
    'The whole catalog, a package at a time. Recipes on the Planner page are\n      the smaller way in: they add one section of an app, not every model in a\n      package. Your picks live in the URL, so you can share the mock-up.',
  'planner.copy.theme_change_6439c3': 'Theme change',
  'planner.copy.theme_default_689a15': 'Theme default',
  'planner.copy.theme_look_5ca480': 'Theme look',
  'planner.copy.theme_restored_1c580b': 'Theme restored.',
  'planner.copy.theme_settings_697b00': 'Theme settings',
  'planner.copy.there_is_no_help_for_04baf8': 'There is no help for',
  'planner.copy.think_7ed41c': 'Think',
  'planner.copy.this_app_exposes_no_generated_rest_mcp_or_cli_surface_8a2710':
    'This app exposes no generated REST, MCP or CLI surface.',
  'planner.copy.this_browser_has_no_webgpu_which_the_model_needs_try_a__eca18b':
    'This browser has no WebGPU, which the model needs. Try a recent\n          Chrome, Edge or Safari on a computer. The Planner works without it.',
  'planner.copy.this_browser_has_no_speech_synthesis_9a3422':
    'This browser has no speech synthesis.',
  'planner.copy.this_browser_is_not_saving_your_cookbook_so_it_is_kept__cda8ed':
    "This browser is not saving your cookbook, so it is kept in memory only. Export it from the Planner's Export tab to keep a copy.",
  'planner.copy.this_cookbook_brings_its_own_css_it_is_not_applied_unti_1ef4be':
    'This cookbook brings its own CSS. It is not applied until you review and approve it.',
  'planner.copy.this_record_is_not_in_your_app_s_sample_data_7ed59b':
    "This record is not in your app's sample data.",
  'planner.copy.this_section_is_not_in_your_app_a38a5e':
    'This section is not in your app.',
  'planner.copy.this_site_s_server_answers_the_assistant_what_you_type__167fad':
    "This site's server answers the assistant. What you type, and a short\n          summary of your plan, is sent to it. Nothing is downloaded.",
  'planner.copy.this_version_of_3da2a7': 'This version of',
  'planner.copy.undo_theme_change_fd61d5': 'Undo theme change',
  'planner.copy.unknown_package_beb74b': 'Unknown package',
  'planner.copy.unload_6b88fe': 'Unload',
  'planner.copy.use_c36d81': 'Use',
  'planner.copy.use_a_hex_colour_like_c2410c_d46945':
    'Use a hex colour like #c2410c.',
  'planner.copy.use_the_downloadable_model_instead_d84c3c':
    'Use the downloadable model instead',
  'planner.copy.use_this_cookbook_c313b5': 'Use this cookbook',
  'planner.copy.use_this_model_1f2ba2': 'Use this model',
  'planner.copy.using_afe773': 'Using',
  'planner.copy.view_dcc839': 'View',
  'planner.copy.voice_typing_5081d1': 'Voice typing',
  'planner.copy.voice_typing_could_not_start_69c183':
    'Voice typing could not start:',
  'planner.copy.voice_typing_speech_to_text_f1469f':
    'Voice typing, speech to text',
  'planner.copy.wait_for_the_assistant_to_finish_or_stop_it_before_cont_f9f316':
    'Wait for the assistant to finish, or stop it, before continuing.',
  'planner.copy.waiting_for_a_kitchen_plan_a5709a':
    'Waiting for a Kitchen plan…',
  'planner.copy.what_it_adds_032f23': 'What it adds',
  'planner.copy.what_you_type_and_a_short_summary_of_your_plan_is_sent__04233b':
    'What you type, and a short summary of your plan, is sent to this\n          endpoint.',
  'planner.copy.what_your_app_must_also_do_beyond_its_features_unique_r_71eb64':
    'What your app must also do beyond its features: unique rules, workflows,\n    integrations. They go into your build prompt and exported cookbook.',
  'planner.copy.you_get_4cd8ef': 'You get',
  'planner.copy.your_app_9c3728': 'Your app',
  'planner.copy.your_app_starts_here_0b322d': 'Your app starts here',
  'planner.copy.your_browser_can_t_do_voice_typing_on_its_own_download__716909':
    "Your browser can't do voice typing on its own. Download a",
  'planner.copy.your_graphics_card_has_room_for_370164':
    'Your graphics card has room for',
  'planner.copy.your_plan_sample_records_and_settings_stay_in_this_brow_9a50e6':
    'Your plan, sample records and settings stay in this browser session by default. Conversations and contact or request drafts stay in the current tab session.',
  'planner.copy.your_recipes_theme_layout_and_customised_pages_travel_t_953840':
    'Your recipes, theme, layout and customised pages travel together as a cookbook. Sample records stay in this preview.',
  'planner.copy.your_selection_7c6640': 'Your selection',
  'planner.copy.and_starts_it_about_95225a': 'and\n        starts it. About',
  'planner.copy.by_a7e2d2': 'by',
  'planner.copy.cookbook_ec134b': 'cookbook',
  'planner.copy.fields_bfe5d6': 'fields',
  'planner.copy.generated_surfaces_c33bbb': 'generated surfaces',
  'planner.copy.help_106a58': 'help',
  'planner.copy.help_smrt_planner_b7617e': 'help · smrt planner',
  'planner.copy.in_the_browser_with_no_key_26c1b8':
    'in the\n              browser with no key.',
  'planner.copy.internal_models_closed_no_generated_surfaces_a396a7':
    'internal models · closed: no generated surfaces',
  'planner.copy.is_ready_17f558': 'is ready.',
  'planner.copy.list_create_edit_and_delete_views_for_055f7c':
    'list, create, edit and delete views for',
  'planner.copy.models_8abbab': 'models ·',
  'planner.copy.needs_it_dc9fb6': 'needs it.',
  'planner.copy.of_28391d': 'of',
  'planner.copy.of_graphics_memory_use_wi_fi_on_a_metered_connection_653556':
    'of graphics memory. Use Wi-Fi on a\n            metered connection.',
  'planner.copy.on_the_file_003ea7': 'on the file.',
  'planner.copy.options_a793ab': 'options',
  'planner.copy.options_smrt_planner_60211f': 'options · smrt planner',
  'planner.copy.plumbing_864b24': 'plumbing',
  'planner.copy.printed_it_ends_in_d67ae3': 'printed (it ends in',
  'planner.copy.puts_its_one_time_token_in_a_file_other_programs_on_thi_9c836c':
    'puts its one-time token in a\n      file other programs on this computer can read, so the planner does not\n      use it. Update the',
  'planner.copy.records_live_inside_their_parent_record_open_one_of_1a6f51':
    'records live inside their parent record. Open\n        one of:',
  'planner.copy.set_up_cff454': 'set up.',
  'planner.copy.speech_model_to_talk_to_the_assistant_b4e65c':
    'speech model to talk to the assistant?',
  'planner.copy.table_switch_fields_on_or_off_and_set_their_label_help__0fb9ba':
    'table. Switch fields on or\n    off and set their label, help, default and order. Saved as field policies.',
  'planner.copy.the_project_059df4': 'the project',
  'planner.copy.to_download_once_needs_5c981a': 'to download once; needs',
  'planner.copy.to_the_address_to_turn_them_off_7ae184':
    'to the address to turn them off.',
  'planner.copy.with_the_smrt_cli_7dbe6d': 'with the smrt CLI',
  'planner.copy.yet_f55f49': 'yet.',
  'planner.copy.from_6c534b': '· from',
  'planner.copy.smrt_planner_347cc7': '· smrt planner',
  'planner.copy.back_to_theme_9146ee': '← Back to Theme',
  'planner.copy.none_declared_144c6e': ' (none declared)',
  'planner.copy.a_line_s_amount_is_what_the_customer_pays_tax_is_part_o_24d409':
    'A line’s amount is what the customer pays; tax is part of it.',
  'planner.copy.add_at_least_one_value_to_sell_such_as_a_size_or_a_colo_830997':
    'Add at least one value to sell, such as a size or a color.',
  'planner.copy.add_to_my_app_bc6013': 'Add to my app',
  'planner.copy.advanced_styles_692f0c': 'Advanced styles',
  'planner.copy.auto_028624': 'Auto',
  'planner.copy.back_to_list_5da8f7': 'Back to list',
  'planner.copy.bright_all_the_time_445aba': 'Bright all the time',
  'planner.copy.build_bdd254': 'Build',
  'planner.copy.comfortable_459a23': 'Comfortable',
  'planner.theme.density.compact': 'Compact',
  'planner.copy.command_copied_35e1ed': 'Command copied.',
  'planner.copy.copied_8d525e': 'Copied',
  'planner.copy.copying_is_not_available_here_the_text_is_selected_pres_30bd23':
    'Copying is not available here. The text is selected: press Ctrl+C (Cmd+C on a Mac) to copy it.',
  'planner.copy.could_not_read_image_529969': 'Could not read image.',
  'planner.copy.could_not_save_4ff8fa': 'Could not save.',
  'planner.copy.created_d70b9e': 'Created',
  'planner.copy.customer_bf3763': 'Customer',
  'planner.copy.dark_60acc5': 'Dark',
  'planner.copy.details_45989d': 'Details',
  'planner.copy.dim_all_the_time_f4ded3': 'Dim all the time',
  'planner.copy.download_d6eafe': 'Download',
  'planner.copy.downloaded_load_it_to_start_e1a495':
    'Downloaded. Load it to start.',
  'planner.copy.downloading_37b345': 'Downloading',
  'planner.copy.downloading_speech_model_73d17d': 'Downloading speech model',
  'planner.copy.due_on_receipt_7bd760': 'Due on receipt',
  'planner.copy.edit_custom_css_for_your_app_5cf181':
    'Edit custom CSS for your app',
  'planner.copy.examples_customers_can_only_book_a_class_if_their_waive_9b0bcd':
    "Examples:\n- Customers can only book a class if their waiver is signed.\n- Send a Slack message when an order over $500 is paid.\n- Staff see their own schedule; managers see everyone's.",
  'planner.copy.extra_large_cc1691': 'Extra large',
  'planner.copy.full_008dac': 'Full',
  'planner.copy.host_model_f664ed': 'Host model',
  'planner.copy.in_your_app_4b1c38': 'In your app',
  'planner.copy.in_browser_model_webllm_2e33bc': 'In-browser model (WebLLM)',
  'planner.copy.it_is_already_on_this_device_0908e5':
    'It is already on this device.',
  'planner.copy.kept_only_in_this_tab_until_reload_c19795':
    'Kept only in this tab until reload',
  'planner.copy.kind_f5387f': 'Kind',
  'planner.copy.large_ab8054': 'Large',
  'planner.copy.layout_a51190': 'Layout',
  'planner.copy.light_dbcd5e': 'Light',
  'planner.copy.load_8a6bdb': 'Load',
  'planner.copy.manual_planning_93d366': 'Manual planning',
  'planner.copy.medium_8e588c': 'Medium',
  'planner.copy.more_d47d7c': 'More',
  'planner.copy.name_dcd1d5': 'Name',
  'planner.copy.needs_the_downloaded_speech_model_cafcd3':
    'Needs the downloaded speech model.',
  'planner.copy.net_15_85758f': 'Net 15',
  'planner.copy.net_30_7423c0': 'Net 30',
  'planner.copy.net_60_804bac': 'Net 60',
  'planner.copy.new_customer_403db2': 'New customer',
  'planner.copy.new_vendor_30043a': 'New vendor',
  'planner.copy.not_downloaded_efb2b9': 'Not downloaded.',
  'planner.copy.nothing_was_saved_2a100b': 'Nothing was saved.',
  'planner.copy.off_ca7981': 'Off',
  'planner.copy.optional_59be71': 'Optional',
  'planner.copy.options_reset_to_the_recipe_defaults_e6e0a2':
    'Options reset to the recipe defaults.',
  'planner.copy.options_saved_the_views_below_use_them_6f1e1b':
    'Options saved. The views below use them.',
  'planner.copy.overview_d4b1ea': 'Overview',
  'planner.copy.price_93c91c': 'Price',
  'planner.copy.product_fb9ef8': 'Product',
  'planner.copy.products_4edc8b': 'Products',
  'planner.copy.project_reset_start_a_new_plan_whenever_you_are_ready_a98a8e':
    'Project reset. Start a new plan whenever you are ready.',
  'planner.copy.prompt_copied_76091b': 'Prompt copied.',
  'planner.copy.remove_c3812f': 'Remove',
  'planner.copy.required_4850b1': 'Required',
  'planner.copy.send_to_kitchen_7b6618': 'Send to kitchen',
  'planner.copy.sending_to_kitchen_6ae72f': 'Sending to kitchen…',
  'planner.copy.simple_3fee95': 'Simple',
  'planner.copy.small_526329': 'Small',
  'planner.copy.standard_ef6691': 'Standard',
  'planner.copy.stock_d5cade': 'Stock',
  'planner.copy.stored_only_in_this_browser_ab2b5f':
    'Stored only in this browser',
  'planner.copy.styles_3626e7': 'Styles',
  'planner.copy.tax_is_added_on_top_of_each_line_s_amount_bd0107':
    'Tax is added on top of each line’s amount.',
  'planner.copy.testing_407b7a': 'Testing…',
  'planner.copy.the_action_could_not_finish_try_again_7a01dd':
    'The action could not finish. Try again.',
  'planner.copy.the_export_action_could_not_finish_try_again_bb5b4b':
    'The export action could not finish. Try again.',
  'planner.copy.the_file_could_not_be_read_f60f47':
    'The file could not be read.',
  'planner.copy.the_model_1ba70b': 'The model',
  'planner.copy.the_previous_plan_could_not_be_recovered_its_saved_copy_9ee082':
    'The previous plan could not be recovered. Its saved copy is preserved.',
  'planner.copy.the_previous_saved_copy_could_not_be_removed_please_try_1a5bfc':
    'The previous saved copy could not be removed. Please try again.',
  'planner.copy.the_project_could_not_be_fully_reset_please_try_again_04335c':
    'The project could not be fully reset. Please try again.',
  'planner.copy.theme_efb52e': 'Theme',
  'planner.copy.this_cookbook_has_custom_css_waiting_for_your_approval_723ba0':
    'This cookbook has custom CSS waiting for your approval',
  'planner.copy.this_site_s_server_d92c0e': "This site's server",
  'planner.copy.touch_69f689': 'Touch',
  'planner.copy.try_again_d8b839': 'Try again',
  'planner.copy.turn_on_5a1f09': 'Turn on',
  'planner.copy.turning_on_fbd70a': 'Turning on',
  'planner.copy.turning_on_voice_typing_f67e98': 'Turning on voice typing',
  'planner.copy.untitled_product_6b2a3e': 'Untitled product',
  'planner.copy.updated_3a5ecc': 'Updated',
  'planner.copy.use_this_cookbook_d43d4e': 'Use this cookbook?',
  'planner.copy.vendor_f8aa82': 'Vendor',
  'planner.copy.you_chose_the_downloadable_model_6842fc':
    'You chose the downloadable model.',
  'planner.copy.your_browser_can_t_do_voice_typing_on_its_own_30c2e3':
    "Your browser can't do voice typing on its own.",
  'planner.copy.your_model_941e13': 'Your model',
  'planner.copy.your_storage_preference_could_not_be_changed_your_exist_42a4b5':
    'Your storage preference could not be changed. Your existing plan is preserved.',
  'planner.copy.the_address_above_1e3bed': 'the address above',
  'planner.copy.unknown_package_0d5a06': 'unknown package',
  'planner.copy.value1_hidden_7ef88a': ' ({value1} hidden)',
  'planner.copy.in_value1_935a17': ' in {value1}',
  'planner.copy.with_value1_for_each_f22c20': ', with {value1} for each',
  'planner.copy.add_a_value1_1c8975': 'Add a {value1}',
  'planner.copy.add_image_for_value1_e0c780': 'Add image for {value1}',
  'planner.copy.add_value1_to_my_app_d200c3': 'Add {value1} to my app',
  'planner.copy.added_value1_and_the_packages_it_needs_value2_dc719d':
    'Added {value1} and the packages it needs: {value2}.',
  'planner.copy.added_value1_to_the_menu_3a9dd1': 'Added {value1} to the menu.',
  'planner.copy.added_value1_069f3d': 'Added {value1}.',
  'planner.copy.default_value_for_value1_04a958': 'Default value for {value1}',
  'planner.copy.delete_value1_ff5250': 'Delete {value1}',
  'planner.copy.edit_value1_b3cfc6': 'Edit {value1}',
  'planner.copy.expose_value1_over_value2_value3_e295f8':
    'Expose {value1} over {value2}{value3}',
  'planner.copy.help_text_for_value1_3cf299': 'Help text for {value1}',
  'planner.copy.imported_value1_value2_1fe733': 'Imported {value1}.{value2}',
  'planner.copy.importing_replaces_value1_with_value2_3a3118':
    'Importing replaces {value1} with {value2}.',
  'planner.copy.in_your_app_needed_by_value1_32530d':
    'In your app (needed by {value1})',
  'planner.copy.include_value1_in_my_app_4c7f5d': 'Include {value1} in my app',
  'planner.copy.label_for_value1_a6750e': 'Label for {value1}',
  'planner.copy.new_value1_e9bc6e': 'New {value1}',
  'planner.copy.no_tax_reported_as_value1_376b6c':
    'No tax, reported as {value1}',
  'planner.copy.options_for_value1_82d262': 'Options for {value1}',
  'planner.copy.order_of_value1_45ffc0': 'Order of {value1}',
  'planner.copy.remove_value1_needed_by_value2_8a75a4':
    'Remove {value1} (needed by {value2})',
  'planner.copy.remove_value1_from_my_app_d7d92b':
    'Remove {value1} from my app',
  'planner.copy.removed_value1_from_the_menu_bdc79b':
    'Removed {value1} from the menu.',
  'planner.copy.removed_value1_fa1912': 'Removed {value1}.',
  'planner.copy.use_field_value1_value2_7e90c7': 'Use field {value1}{value2}',
  'planner.copy.use_the_value1_cookbook_c85aab': 'Use the {value1} cookbook?',
  'planner.copy.view_value1_2efb65': 'View {value1}',
  'planner.copy.why_value1_19dcab': 'Why {value1}?',
  'planner.copy.combination_5f3258': 'combination',
  'planner.copy.combinations_3de1a9': 'combinations',
  'planner.copy.feature_2ad562': 'feature',
  'planner.copy.features_5b8a8b': 'features',
  'planner.copy.image_6105d6': 'image',
  'planner.copy.images_21b2ee': 'images',
  'planner.copy.one_of_value1_95bdef': 'one of {value1}',
  'planner.copy.recipes_63b8bd': 'recipes',
  'planner.copy.record_70ce87': 'record',
  'planner.copy.run_acba25': 'run',
  'planner.copy.runs_1f64ff': 'runs',
  'planner.copy.you_bb0347': 'you',
  'planner.copy.value1_added_value2_menu_sections_explore_them_in_the_l_cc9f81':
    '{value1} added {value2} menu sections. Explore them in the left sidebar.',
  'planner.copy.value1_features_3043eb': '{value1} features',
  'planner.copy.value1_fields_3ed901': '{value1} fields',
  'planner.copy.value1_help_fb3089': '{value1} help',
  'planner.copy.value1_options_1b7ef3': '{value1} options',
  'planner.copy.value1_options_and_help_2665da': '{value1} options and help',
  'planner.copy.value1_overview_6f6ccf': '{value1} overview',
  'planner.copy.value1_recipes_51c9e0': '{value1} recipes',
  'planner.copy.value1_value2_feature_25e479': '{value1} {value2} feature',
  'planner.copy.value1_providers_9103d0': '{value1}: providers',
  'planner.copy.value1_reasons_9ce836': '{value1}: reasons',
  'planner.copy.value1_what_you_get_88507e': '{value1}: what you get',
  'planner.copy.think_inference_off_f10cd2': 'Think: inference off',
  'planner.copy.think_server_30838c': 'Think: Server',
  'planner.copy.think_your_own_model_not_connected_c5b5c8':
    'Think: your own model not connected',
  'planner.copy.in_browser_0f1293': 'In browser',
  'planner.copy.think_unavailable_this_browser_has_no_webgpu_6969b2':
    'Think: unavailable, this browser has no WebGPU',
  'planner.copy.think_not_set_up_1d6c42': 'Think: not set up',
  'planner.copy.hear_unavailable_this_browser_has_no_microphone_access_ad3f9c':
    'Hear: unavailable, this browser has no microphone access',
  'planner.copy.hear_voice_typing_ready_using_your_browser_594b55':
    'Hear: voice typing ready, using your browser',
  'planner.copy.hear_voice_typing_ready_using_the_downloaded_model_c2ec15':
    'Hear: voice typing ready, using the downloaded model',
  'planner.copy.hear_downloading_the_speech_model_cf0d52':
    'Hear: downloading the speech model',
  'planner.copy.hear_not_set_up_c5e96b': 'Hear: not set up',
  'planner.copy.speak_unavailable_this_browser_has_no_speech_synthesis_995fb8':
    'Speak: unavailable, this browser has no speech synthesis',
  'planner.copy.speak_reading_replies_aloud_with_browser_voices_95b787':
    'Speak: reading replies aloud with browser voices',
  'planner.copy.speak_not_switched_on_72b5cf': 'Speak: not switched on',
  'planner.copy.your_model_value1_abcbfe': 'Your model: {value1}',
  'planner.copy.think_value1_89b57c': 'Think: {value1}',
  'planner.copy.think_value1_ready_176569': 'Think: {value1} ready',
  'planner.copy.think_value1_loading_value2_5931b0':
    'Think: {value1} loading, {value2}%',
  'planner.copy.think_value1_downloaded_not_loaded_0bb5c0':
    'Think: {value1} downloaded, not loaded',
  'planner.copy.inference_is_off_planning_validation_and_export_still_w_10322b':
    'Inference is off. Planning, validation and export still work without a model.',
  'planner.copy.your_messages_and_a_short_summary_of_your_plan_go_to_th_33a8c1':
    "Your messages and a short summary of your plan go to this site's server. Voice typing and reading aloud stay on this device.",
  'planner.copy.your_messages_and_a_short_summary_of_your_plan_go_to_th_0e4949':
    'Your messages and a short summary of your plan go to the model endpoint you choose, and nowhere else. Voice typing and reading aloud stay on this device.',
  'planner.copy.everything_runs_on_this_device_nothing_you_type_or_say__0326a0':
    'Everything runs on this device. Nothing you type or say leaves the page.',
  'planner.copy.match_the_surrounding_app_864f63': 'Match the surrounding app',
  'planner.copy.follow_this_device_78fc57': 'Follow this device',
  'planner.copy.yes_85a39a': 'Yes',
  'planner.copy.no_1ea442': 'No',
  'planner.copy.count_record_77c48a': '{count} record',
  'planner.copy.count_records_8ebc75': '{count} records',
  'planner.copy.count_feature_1f60f8': '{count} feature',
  'planner.copy.count_features_393c40': '{count} features',
  'planner.copy.count_image_bd7307': '{count} image',
  'planner.copy.count_images_8848e3': '{count} images',
  'planner.copy.count_combination_4f7c95': '{count} combination',
  'planner.copy.count_combinations_8e73d1': '{count} combinations',
  'planner.copy.required_e68d8d': ' (required)',
  'planner.copy.locked_d990ae': ' (locked)',
  'planner.copy.50_deposit_balance_on_completion_afc864':
    '50% deposit, balance on completion',
  'planner.copy.none_552e42': '(none)',
  'planner.copy.about_size_gb_81b04f': 'about {size} GB',
  'planner.copy.about_size_mb_f7f871': 'about {size} MB',
  'planner.copy.size_bytes_6a73dc': '{size} bytes',
  'planner.copy.size_kb_9d5d72': '{size} KB',
  'planner.copy.add_the_name_cookbook_17b671': 'Add the {name} cookbook',
  'planner.copy.qwen3_1_7b_recommended_8a2c7c': 'Qwen3 1.7B (recommended)',
  'planner.copy.llama_3_2_1b_smallest_306fd0': 'Llama 3.2 1B (smallest)',
  'planner.copy.qwen3_4b_smarter_larger_53946e': 'Qwen3 4B (smarter, larger)',
  'planner.copy.accurate_and_still_quick_best_for_talking_as_you_go_def_2aa938':
    'Accurate and still quick, best for talking as you go (default)',
  'planner.copy.fastest_less_accurate_8e6abd': 'Fastest, less accurate',
  'planner.copy.english_the_original_choice_59d0f6':
    'English, the original choice',
  'planner.copy.live_b64ac0': 'Live',
  'planner.copy.mock_7dacd2': 'Mock',
  'planner.copy.sample_95a2f1': 'Sample',
  'planner.copy.runs_for_real_in_your_browser_b50cda':
    'Runs for real in your browser.',
  'planner.copy.runs_in_your_browser_but_a_provider_is_faked_d0eaa8':
    'Runs in your browser, but a provider is faked.',
  'planner.copy.shows_sample_data_only_it_cannot_reach_what_it_needs_c0a81a':
    'Shows sample data only; it cannot reach what it needs.',
  'planner.copy.needs_a_server_which_this_browser_only_demo_does_not_ha_30634a':
    'Needs a server, which this browser-only demo does not have.',
  'planner.copy.language_model_fd1c91': 'Language model',
  'planner.copy.email_969ccb': 'Email',
  'planner.copy.file_storage_879ebf': 'File storage',
  'planner.copy.text_messages_512662': 'Text messages',
  'planner.copy.payments_632e1c': 'Payments',
  'planner.copy.shell_widget_f450cf': 'Shell widget',
  'planner.copy.page_0a30a8': 'Page',
  'planner.copy.settings_panel_a5b272': 'Settings panel',
  'planner.copy.playground_a6273f': 'Playground',
  'planner.copy.try_it_fe6951': 'Try it',
  'planner.copy.overview_widget_ecec2e': 'Overview widget',
  'planner.copy.list_and_form_dcac11': 'List and form',
  'planner.copy.records_only_3a32aa': 'Records only',
  'planner.copy.people_only_agents_cannot_read_this_d5fdc3':
    'People only; agents cannot read this.',
  'planner.copy.its_package_builds_for_a_browser_7ae7ac':
    'Its package builds for a browser.',
  'planner.copy.its_package_does_not_build_for_a_browser_yet_1f2d08':
    'Its package does not build for a browser yet',
  'planner.copy.and_is_tracked_in_issues_ff5fcc': 'and is tracked in {issues}',
  'planner.copy.you_08b041': 'You',
  'planner.copy.a_key_is_only_sent_over_https_or_to_this_computer_use_a_7b216d':
    'A key is only sent over https, or to this computer. Use an https address.',
  'planner.copy.an_edit_is_already_pending_your_additional_draft_is_pre_1fd7ba':
    'An edit is already pending. Your additional draft is preserved.',
  'planner.copy.connect_your_model_on_the_ai_page_first_then_i_can_help_663a4d':
    'Connect your model on the AI page first, then I can help. The cards on the Planner page work without one.',
  'planner.copy.could_not_connect_63306d': 'Could not connect.',
  'planner.copy.could_not_set_it_up_3b1271': 'Could not set it up.',
  'planner.copy.custom_openai_compatible_endpoint_7eab6c':
    'Custom OpenAI-compatible endpoint',
  'planner.copy.download_a_model_first_then_i_can_help_the_cards_on_the_71875e':
    'Download a model first, then I can help. The cards on the Planner page work without one.',
  'planner.copy.enter_a_key_first_9f33e6': 'Enter a key first.',
  'planner.copy.enter_an_http_s_address_and_a_model_first_8b0f75':
    'Enter an http(s) address and a model first.',
  'planner.copy.help_me_plan_my_app_a238ed': 'Help me plan my app',
  'planner.copy.help_me_plan_my_app_ask_me_what_my_business_needs_befor_212364':
    'Help me plan my app. Ask me what my business needs before adding recipes.',
  'planner.copy.help_me_work_out_what_my_business_app_should_track_ask__1b0f2f':
    'Help me work out what my business app should track. Ask about my business first.',
  'planner.copy.inference_is_off_the_cards_on_the_planner_page_work_wit_a072a6':
    'Inference is off. The cards on the Planner page work without it.',
  'planner.copy.kitchen_did_not_return_a_plan_snapshot_33d58a':
    'Kitchen did not return a plan snapshot.',
  'planner.copy.kitchen_rejected_this_edit_your_draft_is_preserved_belo_a5e389':
    'Kitchen rejected this edit. Your draft is preserved below; dismiss it to keep editing.',
  'planner.copy.kitchen_returned_a_different_plan_9a979b':
    'Kitchen returned a different plan.',
  'planner.copy.kitchen_updated_the_plan_while_you_were_editing_your_dr_cce436':
    'Kitchen updated the plan while you were editing. Your draft is preserved; dismiss it to keep editing.',
  'planner.copy.not_ready_yet_a5a7fc': 'Not ready yet.',
  'planner.copy.ollama_on_this_computer_13fa12': 'Ollama (on this computer)',
  'planner.copy.ollama_only_answers_pages_it_trusts_start_it_with_ollam_bd5617':
    'Ollama only answers pages it trusts. Start it with OLLAMA_ORIGINS set to this site, for example OLLAMA_ORIGINS=https://your-site.example ollama serve (on macOS: launchctl setenv OLLAMA_ORIGINS https://your-site.example, then restart Ollama). A page served from http://localhost needs no change.',
  'planner.copy.only_one_host_backed_planner_may_be_mounted_in_this_doc_3b07a1':
    'Only one host-backed Planner may be mounted in this document.',
  'planner.copy.openai_accepts_calls_from_web_pages_when_the_request_ca_751723':
    'OpenAI accepts calls from web pages when the request carries a key. Use a restricted key with a low spending limit: anyone with access to this browser profile can read it.',
  'planner.copy.openrouter_accepts_calls_from_any_web_page_so_no_setup__fe937a':
    'OpenRouter accepts calls from any web page, so no setup is needed. Use a key with a spending limit.',
  'planner.copy.page_customisations_overviews_are_not_kept_by_this_host_e7941c':
    'Page customisations (overviews) are not kept by this host and were dropped.',
  'planner.copy.starting_aeed4d': 'Starting',
  'planner.copy.the_assistant_is_not_available_right_now_the_cards_on_t_287cae':
    'The assistant is not available right now. The cards on the Planner page work without it.',
  'planner.copy.the_cookbook_exposure_must_be_an_object_2418be':
    'The cookbook "exposure" must be an object.',
  'planner.copy.the_cookbook_features_must_be_a_list_of_model_names_a7b7b0':
    'The cookbook "features" must be a list of model names.',
  'planner.copy.the_cookbook_overviews_must_be_an_object_659c32':
    'The cookbook "overviews" must be an object.',
  'planner.copy.the_cookbook_policies_must_be_a_list_691fc8':
    'The cookbook "policies" must be a list.',
  'planner.copy.the_cookbook_recipes_must_be_a_list_of_recipe_ids_db26c2':
    'The cookbook "recipes" must be a list of recipe ids.',
  'planner.copy.the_cookbook_specs_must_be_a_string_abb567':
    'The cookbook "specs" must be a string.',
  'planner.copy.the_cookbook_theme_must_be_an_object_c682c6':
    'The cookbook "theme" must be an object.',
  'planner.copy.the_cookbook_version_must_be_a_whole_number_14819a':
    'The cookbook "version" must be a whole number.',
  'planner.copy.the_kitchen_could_not_be_reached_is_smrt_kitchen_still__3681c7':
    'The kitchen could not be reached. Is `smrt kitchen` still running?',
  'planner.copy.the_saved_key_was_entered_for_another_address_enter_it__9ec0e4':
    'The saved key was entered for another address. Enter it again for this one.',
  'planner.copy.the_server_must_answer_the_browser_s_cors_preflight_all_f9dd09':
    'The server must answer the browser\'s CORS preflight: allow this site\'s origin, the "authorization" and "content-type" headers, and the POST and OPTIONS methods.',
  'planner.copy.the_theme_custom_must_be_an_object_c6fd09':
    'The theme "custom" must be an object.',
  'planner.copy.the_theme_colorscheme_must_be_light_dark_or_system_76ef5f':
    'The theme colorScheme must be light, dark or system.',
  'planner.copy.the_theme_custom_primary_must_be_a_hex_colour_like_c241_edcd07':
    'The theme custom primary must be a hex colour like #c2410c.',
  'planner.copy.the_theme_customcss_is_too_long_65_536_characters_maxim_f2e4b7':
    'The theme customCss is too long (65,536 characters maximum).',
  'planner.copy.the_theme_customcss_must_be_a_string_c48d94':
    'The theme customCss must be a string.',
  'planner.copy.this_file_is_not_a_valid_cookbook_3dd074':
    'This file is not a valid cookbook.',
  'planner.copy.this_file_is_not_valid_json_1f109b':
    'This file is not valid JSON.',
  'planner.copy.this_is_not_a_cookbook_expected_a_json_object_f77d66':
    'This is not a cookbook: expected a JSON object.',
  'planner.copy.this_is_not_a_cookbook_it_has_no_version_091585':
    'This is not a cookbook: it has no "version".',
  'planner.copy.this_is_not_a_cookbook_its_schema_is_not_a_cookbook_sch_a8d35e':
    'This is not a cookbook: its "$schema" is not a cookbook schema this planner knows.',
  'planner.copy.unknown_cookbook_ab53db': 'Unknown cookbook.',
  'planner.copy.what_should_my_app_track_fb0efb': 'What should my app track?',
  'planner.copy.could_not_reach_the_endpoint_is_it_running_and_does_it__931179':
    'could not reach the endpoint. Is it running, and does it allow this page (CORS)?',
  'planner.copy.add_your_app_styles_here_9f6762':
    '/* Add your app styles here */',
  'planner.copy.build_it_5e3832': 'Build it',
  'planner.copy.build_it_prepares_your_current_plan_and_conversation_fo_338fde':
    'Build it prepares your current plan and conversation for the next build step.',
  'planner.copy.export_opens_the_cookbook_download_and_prompt_options_f_93ea95':
    'Export opens the cookbook download and prompt options for your current plan.',
  'planner.copy.the_chef_hat_opens_cookbooks_recipes_theme_and_settings_30f070':
    'The chef hat opens Cookbooks, Recipes, Theme and Settings to plan your app.',
  'planner.copy.specs_holds_anything_your_app_must_also_do_beyond_its_f_bb589f':
    'Specs holds anything your app must also do beyond its features.',
  'planner.copy.styles_changes_how_your_app_looks_theme_and_settings_814e4c':
    'Styles changes how your app looks: theme and settings.',
  'planner.copy.edit_lets_you_rearrange_the_menu_and_page_layout_in_the_66ebe4':
    'Edit lets you rearrange the menu and page layout in the planner.',
  'planner.copy.arrival_guidance_was_already_shown_72131c':
    'Arrival guidance was already shown.',
  'planner.copy.no_new_visible_menu_item_was_added_f069c3':
    'No new visible menu item was added.',
  'planner.copy.guidance_is_no_longer_active_dbca8f':
    'Guidance is no longer active.',
  'planner.copy.the_actual_guide_target_is_not_available_7f9ad6':
    'The actual guide target is not available.',
  'planner.copy.the_actual_guide_target_is_not_visible_4c16f8':
    'The actual guide target is not visible.',
  'planner.copy.dismiss_guidance_411f96': 'Dismiss guidance',
  'planner.copy.find_item_under_section_in_the_planner_s_main_menu_bca17b':
    'Find {item} under {section} in the planner’s main menu.',
  'planner.copy.open_cookbooks_f6e040': 'Open Cookbooks',
  'planner.copy.open_recipes_00b693': 'Open Recipes',
  'planner.copy.browse_features_ca58e7': 'Browse features',
  'planner.copy.open_layout_c231c2': 'Open Layout',
  'planner.copy.open_settings_3f9401': 'Open Settings',
  'planner.copy.open_export_bcbbed': 'Open Export',
  'planner.copy.add_a_feature_ad1a02': 'Add a feature',
  'planner.copy.add_name_2cc06c': 'Add {name}',
  'planner.copy.report_on_source_8e09ee': 'Report on {source}',
  'planner.copy.source_by_month_49df4c': '{source} by month',
  'planner.copy.source_totals_67b1a6': '{source} totals',
  'planner.copy.header_left_side_bd1a82': 'header, left side',
  'planner.copy.header_middle_75831f': 'header, middle',
  'planner.copy.header_right_side_d23f78': 'header, right side',
  'planner.copy.footer_left_side_9da56d': 'footer, left side',
  'planner.copy.footer_middle_c55118': 'footer, middle',
  'planner.copy.footer_right_side_ddf940': 'footer, right side',
  'planner.copy.left_sidebar_top_b58a02': 'left sidebar, top',
  'planner.copy.left_sidebar_bottom_243d8b': 'left sidebar, bottom',
  'planner.copy.right_sidebar_top_05c9e7': 'right sidebar, top',
  'planner.copy.right_sidebar_bottom_ec8c82': 'right sidebar, bottom',
  'planner.copy.sign_in_oauth_256c67': 'Sign-in (OAuth)',
  'planner.copy.count_model_no_screens_of_their_own_ab1bae':
    '{count} model, no screens of their own',
  'planner.copy.count_models_no_screens_of_their_own_71f9bf':
    '{count} models, no screens of their own',
  'planner.copy.count_field_86a1e5': '{count} field',
  'planner.copy.count_fields_38edde': '{count} fields',
  'planner.copy.billing_address_1f516a': 'Billing address',
  'planner.copy.clothing_5bea3a': 'Clothing',
  'planner.copy.clothing_item_ae8942': 'Clothing item',
  'planner.copy.colors_88c45d': 'Colors',
  'planner.copy.contact_email_6d7fce': 'Contact email',
  'planner.copy.contact_phone_07243f': 'Contact phone',
  'planner.copy.credit_limit_914a45': 'Credit limit',
  'planner.copy.customer_type_4ac86a': 'Customer type',
  'planner.copy.description_526e00': 'Description',
  'planner.copy.lead_time_days_e654c9': 'Lead time (days)',
  'planner.copy.minimum_order_c33ab9': 'Minimum order',
  'planner.copy.notes_8a7525': 'Notes',
  'planner.copy.payment_terms_c81327': 'Payment terms',
  'planner.copy.payout_addresses_b3039b': 'Payout addresses',
  'planner.copy.quantity_822bab': 'Quantity',
  'planner.copy.shipping_address_37441a': 'Shipping address',
  'planner.copy.simple_product_29a19e': 'Simple product',
  'planner.copy.sizes_74a397': 'Sizes',
  'planner.copy.status_920e41': 'Status',
  'planner.copy.tax_id_b39071': 'Tax ID',
  'planner.copy.tax_exempt_241d16': 'Tax exempt',
  'planner.copy.no_features_match_query_a92b3d': 'No features match “{query}”.',
  'planner.copy.no_packages_match_query_a7c84d': 'No packages match “{query}”.',
  'planner.copy.name_stays_on_while_by_needs_at_least_one_name_recipe_ee26e5':
    '{name} stays on while {by} needs at least one {name} recipe.',
  'planner.copy.name_stays_on_while_by_needs_it_8d6e2f':
    '{name} stays on while {by} needs it.',
  'planner.copy.recipe_is_the_last_group_recipe_on_and_by_needs_one_59f6bf':
    '{recipe} is the last {group} recipe on, and {by} needs one.',
  'planner.copy.the_kitchen_answered_status_1db74a':
    'The kitchen answered {status}.',
  'planner.copy.replace_95e154': 'Replace',
  'planner.copy.recover_plan_0c761a': 'Recover plan',
  'planner.copy.recovering_replaces_this_project_with_its_previous_cook_2d0730':
    'Recovering replaces this project with its previous cookbook, sample records and settings. Current manual edits will be lost. It does not recover conversations or contact and request drafts.',
  'planner.copy.this_clears_your_plan_conversation_sample_records_manua_2d6ccc':
    'This clears your plan, conversation, sample records, manual edits and current Build it draft. Manual edits will be lost. Your theme preference and identity settings are kept. Download the cookbook first if you want a copy. A reset cannot unsend a request you already sent.',
  'planner.copy.label_is_required_760bcf': '{label} is required.',
  'planner.copy.cannot_save_yet_fields_is_required_5ae9d6':
    'Cannot save yet: {fields} is required.',
  'planner.copy.cannot_save_yet_fields_are_required_411522':
    'Cannot save yet: {fields} are required.',
  'planner.copy.not_imported_value1_77dd96': ' Not imported: {value1}',
  'planner.copy.extra_records_you_added_one_at_a_time_798334':
    'Extra records you added one at a time.',
  'planner.copy.amount_due_666814': 'Amount due',
  'planner.copy.count_recipe_367fc7': '{count} recipe',
  'planner.copy.count_recipes_e776cf': '{count} recipes',
  'planner.copy.count_saved_option_eb0cb5': '{count} saved option',
  'planner.copy.count_saved_options_b279ac': '{count} saved options',
  'planner.copy.count_customised_page_40d8a4': '{count} customised page',
  'planner.copy.count_customised_pages_1a4527': '{count} customised pages',
  'planner.copy.count_custom_section_78ae4f': '{count} custom section',
  'planner.copy.count_custom_sections_2c702c': '{count} custom sections',
  'planner.copy.count_shell_item_0b3952': '{count} shell item',
  'planner.copy.count_shell_items_1e3930': '{count} shell items',
  'planner.copy.brand_colour_color_3f9fe8': 'brand colour {color}',
  'planner.copy.preset_preset_3e735a': '{preset} preset',
  'planner.theme.palette_named': '{palette} palette',
  'planner.copy.scheme_scheme_c6ede0': '{scheme} scheme',
  'planner.copy.font_font_ec2f67': '{font} font',
  'planner.copy.radius_corners_401bb1': '{radius} corners',
  'planner.copy.touch_density_0cab85': 'touch density',
  'planner.copy.contrast_contrast_c46f01': '{contrast} contrast',
  'planner.copy.custom_css_236084': 'custom CSS',
  'planner.copy.count_hidden_1fa9e2': '{count} hidden',
  'planner.copy.count_renamed_or_restyled_f8aab4':
    '{count} renamed or restyled',
  'planner.copy.count_moved_b109ac': '{count} moved',
  'planner.copy.reordered_d06fe8': 'reordered',
  'planner.copy.items_placed_cfcd31': '{items} placed',
  'planner.copy.panel_settings_a4b6a8': 'panel settings',
  'planner.copy.model_record_854ef3': '{model} record',
  'planner.copy.surfaces_switched_off_10b7be': 'Surfaces switched off',
  'planner.copy.an_empty_cookbook_8d02d3': 'an empty cookbook',
  'planner.copy.a_theme_5e4548': 'a theme',
  'planner.copy.a_layout_dbf9c5': 'a layout',
  'planner.copy.narrowed_surfaces_265b18': 'narrowed surfaces',
  'planner.copy.building_a_report_needs_the_planner_app_and_its_sample__8b9c84':
    'Building a report needs the planner app and its sample records; it will live under Reports.',
  'planner.copy.choose_one_of_the_options_f031e7': 'Choose one of the options.',
  'planner.copy.nothing_in_the_app_changed_bc4607':
    'Nothing in the app changed.',
  'planner.copy.plan_your_app_1c695e': 'Plan your app',
  'planner.copy.stopped_f8ec77': 'Stopped.',
  'planner.copy.that_question_is_no_longer_open_ask_again_7b42f3':
    'That question is no longer open. Ask again?',
  'planner.copy.the_app_changed_while_i_was_preparing_that_reply_i_have_dac947':
    'The app changed while I was preparing that reply. I have kept your newer changes and applied nothing from this reply. Please try again.',
  'planner.copy.the_assistant_is_still_answering_e8aaed':
    'The assistant is still answering.',
  'planner.copy.what_would_you_like_to_build_43083d':
    'What would you like to build?',
  'planner.copy.your_request_could_not_be_confirmed_please_retry_the_sa_beb65b':
    'Your request could not be confirmed. Please retry the same request.',
  'planner.copy.sorry_the_model_could_not_answer_detail_8ed9f1':
    'Sorry, the model could not answer: {detail}',
  'planner.copy.i_run_a_bakery_3c612b': 'I run a bakery…',
  'planner.copy.the_assistant_settings_could_not_be_used_why_so_inferen_029a11':
    'The assistant settings could not be used ({why}), so inference is off. The planner still works manually.',
  'planner.copy.not_an_object_7ea2f3': 'not an object',
  'planner.copy.inference_is_not_an_object_b6adb0':
    '"inference" is not an object',
  'planner.copy.unknown_mode_value_269266': 'unknown mode "{value}"',
  'planner.copy.alternatives_must_be_unique_supported_modes_other_than__319a3f':
    'alternatives must be unique supported modes other than mode',
  'planner.copy.credentialpersistence_must_be_local_or_memory_fe117c':
    'credentialPersistence must be "local" or "memory"',
  'planner.copy.host_mode_needs_host_endpoint_an_http_s_url_or_path_28e60e':
    'host mode needs host.endpoint, an http(s) URL or path',
  'planner.copy.byo_presets_must_be_a_non_empty_valid_list_f29306':
    'byo.presets must be a non-empty valid list',
  'planner.copy.it_is_not_valid_json_e98d94': 'it is not valid JSON',
  'planner.copy.the_file_answered_status_6ae9c0': 'the file answered {status}',
  'planner.copy.connected_to_model_958cc7': 'Connected to {model}.',
  'planner.copy.connected_to_model_but_it_sent_an_empty_reply_84d60f':
    'Connected to {model}, but it sent an empty reply.',
  'planner.copy.could_not_connect_detail_12743d':
    'Could not connect: {detail}.',
  'planner.copy.could_not_connect_the_endpoint_refused_the_key_status_8e970e':
    'Could not connect: the endpoint refused the key ({status}).',
  'planner.copy.could_not_connect_the_endpoint_or_model_was_not_found_4_17755a':
    'Could not connect: the endpoint or model was not found (404), check the address and model name.',
  'planner.copy.could_not_connect_the_endpoint_is_rate_limiting_you_429_1ae7d5':
    'Could not connect: the endpoint is rate limiting you (429).',
  'planner.copy.could_not_connect_the_endpoint_answered_status_74399f':
    'Could not connect: the endpoint answered {status}.',
  'planner.copy.the_endpoint_sent_no_reply_text_3fa7b4':
    'the endpoint sent no reply text',
  'planner.copy.the_address_is_not_a_valid_http_s_url_6bedd2':
    'the address is not a valid http(s) URL',
  'planner.copy.a_key_is_only_sent_over_https_or_to_this_computer_use_a_e42de1':
    'a key is only sent over https, or to this computer; use an https address',
  'planner.copy.records_47a84e': 'Records',
  'planner.copy.which_records_should_the_report_cover_ed36d0':
    'Which records should the report cover?',
  'planner.copy.which_records_should_the_report_cover_add_a_recipe_with_668061':
    'Which records should the report cover? Add a recipe with records first, such as invoicing?',
  'planner.copy.this_month_fd787e': 'This month',
  'planner.copy.last_month_b27e31': 'Last month',
  'planner.copy.this_quarter_bfc63b': 'This quarter',
  'planner.copy.last_quarter_6e5ea9': 'Last quarter',
  'planner.copy.this_year_985971': 'This year',
  'planner.copy.last_year_582275': 'Last year',
  'planner.copy.all_time_9755c8': 'All time',
  'planner.copy.i_could_not_read_value1_for_the_value2_report_can_you_s_a95ec2':
    'I could not read {value1} for the {value2} report. Can you say that again?',
  'planner.copy.value1_have_no_amounts_to_total_should_i_count_them_ins_65c376':
    '{value1} have no amounts to total. Should I count them instead?',
  'planner.copy.which_amount_on_source_should_i_total_019ce4':
    'Which amount on {source} should I total?',
  'planner.copy.which_amount_on_source_should_i_average_c1250d':
    'Which amount on {source} should I average?',
  'planner.copy.which_amount_on_source_should_i_take_the_minimum_of_c6534e':
    'Which amount on {source} should I take the minimum of?',
  'planner.copy.which_amount_on_source_should_i_take_the_maximum_of_3e7efc':
    'Which amount on {source} should I take the maximum of?',
  'planner.copy.which_amount_on_source_should_i_count_cb6cb4':
    'Which amount on {source} should I count?',
  'planner.copy.total_c9b3c3': 'Total',
  'planner.copy.amount_49e96d': 'Amount',
  'planner.copy.period_6e795d': 'Period',
  'planner.copy.which_period_should_the_value1_report_cover_ac6fbb':
    'Which period should the {value1} report cover?',
  'planner.copy.value1_have_no_date_to_group_or_filter_by_should_the_re_c32a7f':
    '{value1} have no date to group or filter by. Should the report cover all of them?',
  'planner.copy.date_99c40a': 'Date',
  'planner.copy.which_date_on_value1_should_the_report_use_2fa454':
    'Which date on {value1} should the report use?',
  'planner.copy.which_field_on_value1_should_value2_filter_value3_c7760d':
    'Which field on {value1} should "{value2}" filter: {value3}?',
  'planner.copy.what_amount_should_value1_be_compared_with_bccd5b':
    'What amount should {value1} be compared with?',
  'planner.copy.i_could_not_build_that_report_value1_what_should_it_sho_79a5e2':
    'I could not build that report ({value1}). What should it show?',
  'planner.copy.value1_by_month_331c24': '{value1} by month',
  'planner.copy.value1_by_week_058c09': '{value1} by week',
  'planner.copy.value1_by_quarter_0f68f6': '{value1} by quarter',
  'planner.copy.group_by_956a51': 'Group by',
  'planner.copy.group_value1_by_b06bd4': 'Group {value1} by…',
  'planner.copy.group_value1_by_what_b1dd0d': 'Group {value1} by what?',
  'planner.copy.that_value_does_not_fit_source_detail_what_value_did_yo_d4a164':
    'That value does not fit {source} ({detail}). What value did you mean?',
  'planner.copy.i_cannot_use_that_on_source_detail_what_should_the_repo_7f3545':
    'I cannot use that on {source} ({detail}). What should the report show instead?',
  'planner.copy.here_is_a_preview_of_title_count_row_approve_it_to_save_5184ca':
    'Here is a preview of {title} ({count} row). Approve it to save it under Saved reports.',
  'planner.copy.here_is_a_preview_of_title_count_rows_approve_it_to_sav_38b3be':
    'Here is a preview of {title} ({count} rows). Approve it to save it under Saved reports.',
  'planner.copy.i_went_with_option_reply_9d2b3b':
    'I went with {option}. {reply}',
  'planner.copy.added_names_71d4d5': 'Added {names}.',
  'planner.copy.names_adds_nothing_to_the_menu_14430d':
    '{names} adds nothing to the menu.',
  'planner.copy.names_add_nothing_to_the_menu_1d8c76':
    '{names} add nothing to the menu.',
  'planner.copy.removed_names_03bb02': 'Removed {names}.',
  'planner.copy.kept_names_needed_ed09e8': 'Kept {names} (needed).',
  'planner.copy.opened_label_968f56': 'Opened {label}.',
  'planner.copy.could_not_open_label_detail_d71ea4':
    'Could not open {label}: {detail}',
  'planner.copy.set_up_name_aba2e0': 'Set up {name}?',
  'planner.copy.the_server_s_command_was_refused_detail_2de817':
    "The server's {command} was refused: {detail}",
  'planner.copy.this_is_an_interactive_demo_with_fictional_sample_recor_52cafc':
    'This is an interactive demo with fictional sample records. Open {section} → {item}, select a record to edit it, or use New to add your own.',
  'planner.copy.what_else_would_you_like_your_app_to_do_e9d613':
    'What else would you like your app to do?',
  'planner.copy.your_demo_app_is_ready_with_fictional_records_open_its__aab3ea':
    'Your demo app is ready with fictional records. Open its main menu to explore or edit a record. Edit arranges the menu and page layout. What else would you like your app to do?',
  'planner.copy.your_changes_are_applied_in_the_planner_776eab':
    'Your changes are applied in the planner.',
  'planner.copy.section_in_the_planner_s_main_menu_3ab7fb':
    '{section} in the planner’s main menu',
  'planner.copy.the_planner_s_main_menu_a81912': 'the planner’s main menu',
  'planner.copy.added_count_menu_item_find_it_under_location_9a9987':
    'Added {count} menu item. Find it under {location}.',
  'planner.copy.added_count_menu_items_find_them_under_location_d5c000':
    'Added {count} menu items. Find them under {location}.',
  'planner.copy.value1_is_not_an_object_5c54a3': '{value1} is not an object',
  'planner.copy.value1_has_no_objectref_3782ea': '{value1} has no objectRef',
  'planner.copy.value1_has_no_fieldname_36ce54': '{value1} has no fieldName',
  'planner.copy.value1_must_have_scopetype_app_46a23c':
    '{value1} must have scopeType "app"',
  'planner.copy.value1_value2_is_invalid_ba1a79':
    '{value1}.{value2} is invalid',
  'planner.copy.value1_visibility_is_invalid_e569af':
    '{value1}.visibility is invalid',
  'planner.copy.value1_displayorder_is_invalid_e3b930':
    '{value1}.displayOrder is invalid',
  'planner.copy.value1_locked_is_invalid_930e61': '{value1}.locked is invalid',
  'planner.copy.layout_must_be_an_object_with_version_1_515c72':
    'layout must be an object with version 1',
  'planner.copy.layout_value1_must_be_a_list_of_strings_30632c':
    'layout.{value1} must be a list of strings',
  'planner.copy.layout_value1_must_be_an_object_c59f7b':
    'layout.{value1} must be an object',
  'planner.copy.layout_itemorder_value1_must_be_a_list_of_strings_8b1ab6':
    'layout.itemOrder.{value1} must be a list of strings',
  'planner.copy.layout_moved_value1_must_be_a_string_00ffa9':
    'layout.moved.{value1} must be a string',
  'planner.copy.this_cookbook_is_version_value1_newer_than_this_planner_7ed688':
    'This cookbook is version {value1}, newer than this planner understands ({value2}). Update the planner or re-export it.',
  'planner.copy.cookbook_version_value1_is_not_supported_this_planner_r_40dfbc':
    'Cookbook version {value1} is not supported (this planner reads version {value2}).',
  'planner.copy.the_cookbook_lists_the_feature_value1_more_than_once_7187ac':
    'The cookbook lists the feature {value1} more than once.',
  'planner.copy.invalid_cookbook_value1_046efc': 'Invalid cookbook: {value1}.',
  'planner.copy.invalid_cookbook_exposure_for_value1_must_list_api_mcp__439922':
    'Invalid cookbook: exposure for {value1} must list api, mcp or cli.',
  'planner.copy.the_cookbook_value1_must_be_a_string_f5e59f':
    'The cookbook "{value1}" must be a string.',
  'planner.copy.the_theme_preset_must_be_one_of_value1_35f184':
    'The theme preset must be one of {value1}.',
  'planner.copy.the_theme_value1_must_be_one_of_value2_4f00bb':
    'The theme {value1} must be one of {value2}.',
  'planner.copy.the_theme_font_must_be_one_of_value1_42ba5e':
    'The theme font must be one of {value1}.',
  'planner.copy.preview_plan_id_changed_f5a473': 'Preview plan id changed.',
  'planner.copy.preview_tool_name_is_unavailable_5f637c':
    'Preview tool {name} is unavailable.',
  'planner.copy.kitchen_preview_answered_status_7c343d':
    'Kitchen preview answered {status}.',
  'planner.copy.overview_id_is_not_a_page_in_this_app_and_was_dropped_70b750':
    'Overview {id} is not a page in this app and was dropped.',
  'planner.copy.overview_id_entry_was_dropped_reason_ca8706':
    'Overview {id}: {entry} was dropped ({reason}).',
  'planner.copy.widget_id_type_112f42': 'widget {id}{type}',
  'planner.copy.an_entry_9fb7f2': 'an entry',
  'planner.copy.sorry_say_that_again_43df06': 'Sorry, say that again?',
  'planner.copy.group_what_9a8a11': 'Group what?',
  'planner.copy.unknown_record_reference_reference_c01374':
    'Unknown record reference {reference}',
  'planner.copy.a_delete_needs_an_id_or_a_match_6913b4':
    'A delete needs an id or a match',
  'planner.copy.no_model_with_id_id_4eaf85': 'No {model} with id {id}',
  'planner.copy.this_model_has_been_issued_so_its_lines_can_no_longer_c_b0b096':
    'This {model} has been issued, so its lines can no longer change.',
  'planner.copy.the_catalog_has_no_model_model_9d4a19':
    'The catalog has no model {model}',
  'planner.copy.a_form_field_maps_to_alias_field_got_target_a5a6da':
    'A form field maps to "alias.field", got "{target}"',
  'planner.copy.form_field_field_maps_to_unknown_alias_e97614':
    'Form field {field} maps to unknown {alias}',
  'planner.copy.model_has_no_field_field_form_field_input_beb29a':
    '{model} has no field {field} (form field {input})',
  'planner.copy.the_measures_c482ee': 'the measures',
  'planner.copy.the_filters_a100ea': 'the filters',
  'planner.copy.a_measure_c74540': 'a measure',
  'planner.copy.a_filter_9101c0': 'a filter',
  'planner.copy.the_field_filter_7ce4e7': 'the {field} filter',
  'planner.copy.more_than_count_measures_b129cf': 'more than {count} measures',
  'planner.copy.more_than_count_filters_aa29ed': 'more than {count} filters',
  'planner.copy.the_period_a32361': 'the period',
  'planner.copy.the_grouping_e18601': 'the grouping',
  'planner.copy.the_time_grouping_c3d3a2': 'the time grouping',
  'planner.copy.the_date_b571e9': 'the date',
  'planner.copy.group_source_by_what_31aadc': 'Group {source} by what?',
  'planner.copy.your_model_records_all_in_one_place_815584':
    'Your {model} records, all in one place.',
  'planner.copy.connect_your_model_on_the_ai_page_first_then_i_can_help_0201cc':
    'Connect your model on the AI page first, then I can help.',
  'planner.copy.no_model_is_connected_yet_so_i_cannot_help_the_planner__c63217':
    'No model is connected yet, so I cannot help. The planner works without one.',
  'planner.copy.the_server_answered_status_3b5975':
    'the server answered {status}',
  'planner.copy.product_image_1d9518': 'Product image',
  'planner.copy.wait_for_the_assistant_to_finish_or_stop_it_then_try_ag_abb4dc':
    'Wait for the assistant to finish, or stop it, then try again.',
  'planner.copy.field_is_value_c3fd02': '{field} is {value}',
  'planner.copy.field_is_not_value_f34865': '{field} is not {value}',
  'planner.copy.field_over_value_c6d57f': '{field} over {value}',
  'planner.copy.field_at_least_value_bbed9f': '{field} at least {value}',
  'planner.copy.field_under_value_6380d7': '{field} under {value}',
  'planner.copy.field_at_most_value_ca6bee': '{field} at most {value}',
  'planner.copy.field_contains_value_009d65': '{field} contains {value}',
});
