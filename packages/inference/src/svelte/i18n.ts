import { defineMessages } from '@happyvertical/smrt-ui/i18n';
export const M = defineMessages({
  'inference.interface.new_alias_name': 'New alias name',
  'inference.interface.key_from': 'key from',
  'inference.interface.test': 'Test',
  'inference.interface.remove': 'Remove',
  'inference.interface.no_candidates_yet': 'No candidates yet.',
  'inference.interface.add_candidate': 'Add candidate',
  'inference.interface.provider': 'Provider',
  'inference.interface.preset': 'Preset',
  'inference.interface.nested_alias': 'Nested alias',
  'inference.interface.alias': 'Alias',
  'inference.interface.model': 'Model',
  'inference.interface.base_url': 'Base URL',
  'inference.interface.key_variable': 'Key variable',
  'inference.interface.key_variable_e_g_openrouter_api_key':
    'key variable (e.g. OPENROUTER_API_KEY)',
  'inference.interface.add': 'Add',
  'inference.interface.save_alias': 'Save alias',
  'inference.interface.app': 'App',
  'inference.interface.config': 'Config',
  'inference.interface.reachable': 'Reachable',
  'inference.interface.not_tested': 'Not tested',
  'inference.interface.failed': 'Failed',
  'inference.interface.test_failed': 'Failed',
  'inference.interface.revert_to_config': 'Revert to config',
  'inference.interface.remove_alias': 'Remove alias',
  'inference.interface.the_test_could_not_run': 'The test could not run.',
  'inference.interface.hand_changes_to_the_app_s_structure_to_a_workflow_run':
    "Hand changes to the app's structure to a workflow run",
  'inference.interface.preview_a_workflow_run_s_changes_before_applying_them':
    "Preview a workflow run's changes before applying them",
  'inference.interface.ask_before_deleting_or_removing':
    'Ask before deleting or removing',
  'inference.interface.applies_to_chat_in_this_app_deleted_records_cannot_be_restored_requests_from_outside_this_app_and_permanent_purges_always_need_owner_approval':
    'Applies to chat in this app. Deleted records cannot be restored. Requests from outside this app and permanent purges always need owner approval.',
  'inference.interface.local_autonomy':
    'What the AI on this computer may change without asking',
  'inference.interface.local_autonomy_graded':
    'Whatever suits the model’s grade',
  'inference.interface.local_autonomy_ask': 'Nothing: ask before every change',
  'inference.interface.local_autonomy_records':
    'Add and edit records, ask before anything bigger',
  'inference.interface.local_autonomy_full': 'The same as an online AI',
  'inference.interface.local_grade_strong':
    'This model’s grade is Strong, which means it works like an online AI.',
  'inference.interface.local_grade_good':
    'This model’s grade is Good, which means adding and editing records itself and asking before anything bigger.',
  'inference.interface.local_grade_basic':
    'This model’s grade is Basic, which means asking before every change.',
  'inference.interface.local_grade_ungraded':
    'This model has no grade yet, which means asking before every change.',
  'inference.interface.local_autonomy_hint':
    'This never limits what it can do, only what waits for you.',
  'inference.interface.protect_this_computer_from_local_ai_tools':
    'Protect this computer from local AI tools',
  'inference.interface.when_on_claude_code_and_codex_use_the_app_s_protected_tool_setup_when_off_they_can_use_their_own_tools_settings_and_plugins_in_the_app_s_data_folder':
    "When on, Claude Code and Codex use the app's protected tool setup. When off, they can use their own tools, settings and plugins in the app's data folder.",
  'inference.interface.a_chat_message_in_this_app_can_then_run_commands_and_change_files_on_this_computer_including_this_app_s_own_data_without_asking_you_first':
    "A chat message in this app can then run commands and change files on this computer, including this app's own data, without asking you first.",
  'inference.interface.i_understand_turn_off_local_ai_protection':
    'I understand: turn off local AI protection',
  'inference.interface.save_assistant_settings': 'Save assistant settings',
  'inference.interface.reset_to_defaults': 'Reset to defaults',
  'inference.interface.inference': 'Inference',
  'inference.interface.choose_a_provider': 'Choose a provider',
  'inference.interface.find_local_models': 'Find local models',
  'inference.interface.default_tier': 'default tier',
  'inference.interface.default_tier_label': 'Default tier',
  'inference.interface.more_options': 'More options',
  'inference.interface.api_key_label': 'API key',
  'inference.interface.save': 'Save',
  'inference.interface.api_key': 'API key:',
  'inference.interface.the_key_is_stored_on_the_server_and_only_ever_sent_to_this_provider_s_endpoint':
    "The key is stored on the server and only ever sent to this provider's endpoint.",
  'inference.interface.testing': 'Testing…',
  'inference.interface.test_connection': 'Test connection',
  'inference.interface.connected': 'Connected',
  'inference.interface.replace_key': 'Replace key',
  'inference.interface.add_key': 'Add key',
  'inference.interface.save_key': 'Save key',
  'inference.interface.bring_your_own_key': 'Bring your own key',
  'inference.interface.local_model_server': 'Local model server',
  'inference.interface.hosted_by_this_app': 'Hosted by this app',
  'inference.interface.off': 'Off',
  'inference.interface.the_key_was_not_saved': 'The key was not saved.',
  'inference.interface.replaces': 'replaces',
  'inference.interface.no_fusions_are_defined': 'No fusions are defined.',
  'inference.interface.new_config_entry': 'New config entry',
  'inference.interface.new_fusion_json': 'New fusion JSON',
  'inference.interface.a_fusion_is_a_json_object': 'A fusion is a JSON object.',
  'inference.interface.not_valid_json': 'Not valid JSON.',
  'inference.interface.settings': 'Settings',
  'inference.interface.usage': 'Usage',
  'inference.interface.assistant': 'Assistant',
  'inference.interface.advanced': 'Advanced',
  'inference.interface.tier_ladder': 'Tier ladder',
  'inference.interface.no_tier_rows_were_provided':
    'No tier rows were provided.',
  'inference.interface.now': 'Now',
  'inference.interface.auto_resolves_to': 'auto resolves to',
  'inference.interface.aliases': 'Aliases',
  'inference.interface.no_aliases_are_defined': 'No aliases are defined.',
  'inference.interface.fusions': 'Fusions',
  'inference.interface.transcripts': 'Transcripts',
  'inference.interface.this_tenant_binding_is_no_longer_on_the_allow_list_and_is_not_in_effect':
    'This tenant binding is no longer on the allow-list and is not in effect.',
  'inference.interface.target_for': 'Target for',
  'inference.interface.same_as_default': 'Same as default',
  'inference.interface.fusion': 'Fusion',
  'inference.interface.configured_provider': 'Configured provider',
  'inference.interface.choose_an_alias': 'Choose an alias',
  'inference.interface.choose_a_fusion': 'Choose a fusion',
  'inference.interface.same_as_default_reverts_to':
    '"Same as default" reverts to:',
  'inference.interface.store_transcripts': 'Store transcripts',
  'inference.interface.success_sample_rate_0_1': 'Success sample rate (0–1)',
  'inference.interface.max_bytes_per_call': 'Max bytes per call',
  'inference.interface.stored': 'Stored',
  'inference.interface.success_sample_rate': 'Success sample rate',
  'inference.interface.retention': 'Retention',
  'inference.interface.set_by': 'Set by',
  'inference.interface.app_wide_setting_tenants_cannot_change_it':
    'App-wide setting; tenants cannot change it.',
  'inference.interface.on': 'On',
  'inference.interface.app_setting': 'App setting',
  'inference.interface.default': 'Default',
  'inference.interface.group_by': 'Group by',
  'inference.interface.no_usage_recorded_yet': 'No usage recorded yet.',
  'inference.interface.calls': 'Calls',
  'inference.interface.tokens': 'Tokens',
  'inference.interface.est_cost': 'Est. cost',
  'inference.interface.evaluations': 'Evaluations',
  'inference.interface.unattributed': '(unattributed)',
  'inference.interface.tier': 'Tier',
  'inference.interface.prompt_key': 'Prompt key',
  'inference.interface.template': 'Template',
  'inference.interface.set': 'set',
  'inference.interface.not_set': 'not set',
  'inference.interface.provider_default': 'Provider default',
  'inference.interface.move_up': 'Move {candidate} up',
  'inference.interface.move_down': 'Move {candidate} down',
  'inference.interface.remove_candidate': 'Remove {candidate}',
  'inference.interface.fusion_json': '{name} JSON',
  'inference.interface.not_pruned': 'not pruned',
  'inference.interface.retention_one': '{count} day',
  'inference.interface.retention_other': '{count} days',
  'inference.interface.env_transcripts':
    'SMRT_INFERENCE_TRANSCRIPTS turns transcripts {state} over this setting.',
  'inference.interface.prompt_samples_one':
    'Config sets its own sample rate for {count} prompt key.',
  'inference.interface.prompt_samples_other':
    'Config sets its own sample rate for {count} prompt keys.',
  'inference.interface.transcripts_off':
    'Transcripts are off; turn them on with inference.transcripts.enabled (Advanced, Transcripts) or SMRT_INFERENCE_TRANSCRIPTS=1.',
  'inference.interface.uncosted': '({count} uncosted)',
  'inference.interface.level_tenant': 'Tenant override',
  'inference.interface.level_app': 'App override',
  'inference.interface.level_config': 'Config',
  'inference.interface.level_default': 'Default',
  'inference.interface.inherit': 'Inherit ({tier})',
  'inference.interface.tier_cheap': 'cheap',
  'inference.interface.tier_good': 'good',
  'inference.interface.tier_great': 'great',
  'inference.interface.tier_best': 'best',
  'inference.interface.target_default': 'Same as default (configured client)',
  'inference.interface.target_fusion': 'Fusion {name}',
  'inference.interface.target_alias': 'Alias {name}',
  'inference.interface.target_candidate_one': '{count} inline candidate',
  'inference.interface.target_candidate_other': '{count} inline candidates',
  'inference.interface.source_registry': 'Registry',
  'inference.interface.source_config': 'Config',
  'inference.interface.source_app': 'App',
  'inference.presentation.config_0': '{path} must be an object',
  'inference.presentation.config_1': '{path}.alias must be a non-empty string',
  'inference.presentation.config_2':
    '{path} references unknown alias "{alias}"',
  'inference.presentation.config_3':
    '{path} names an alias and "{extra}"; an alias candidate takes nothing else',
  'inference.presentation.config_4':
    '{path} names unknown preset "{value1}"; expected one of {value2}',
  'inference.presentation.config_5':
    '{path} names preset "{value1}" without a model',
  'inference.presentation.config_6':
    '{path} names both a preset and a provider',
  'inference.presentation.config_7':
    '{path} needs an alias, a preset, or a provider and model',
  'inference.presentation.config_8':
    "{path} brings its own key without a baseUrl; a key travels only with its own endpoint (name the provider's baseUrl, or drop apiKeyEnv to use the provider's own key variable)",
  'inference.presentation.config_9': '{path} has no candidates',
  'inference.presentation.config_10':
    '{path} has kind "alias" without an alias name',
  'inference.presentation.config_11': '{path} points at unknown alias "{name}"',
  'inference.presentation.config_12':
    '{path} has kind "fusion" without a fusion key',
  'inference.presentation.config_13':
    '{path} points at unknown fusion "{name}" (define it with defineFusion() or inference.fusions)',
  'inference.presentation.config_14':
    '{path} must be an object with mode and seats',
  'inference.presentation.config_15':
    '{path}.mode must be one of {value1}; got "{value2}"',
  'inference.presentation.config_16': '{path}.description must be a string',
  'inference.presentation.config_17': '{path}.seats must be an array of seats',
  'inference.presentation.config_18':
    '{path}.seats must hold exactly {expected} seat(s) for mode "{value1}"; got {value2}',
  'inference.presentation.config_19':
    '{at} must be an object with prompt and target',
  'inference.presentation.config_20':
    '{at}.prompt must name a registered prompt key',
  'inference.presentation.config_21': '{at}.name must be a non-empty string',
  'inference.presentation.config_22':
    '{at}.name "{value1}" is reserved for the decision gate\'s usage row',
  'inference.presentation.config_23':
    '{at} has the same name "{name}" as seats[{first}]; name each seat (the name defaults to the prompt key)',
  'inference.presentation.config_24': '{at}.temperature must be a number',
  'inference.presentation.config_25': '{at}.output must be "text" or "json"',
  'inference.presentation.config_26':
    '{at}.target "{target}" is not a tier (auto, {value1})',
  'inference.presentation.config_27':
    '{at}.target names another fusion; seats run a tier, an alias or a model, never a fusion',
  'inference.presentation.config_28':
    '{at}.target must be a tier name or a target ({ alias }, { candidates } or { provider, model })',
  'inference.presentation.config_29':
    '{path}.gate applies to pair and handoff only',
  'inference.presentation.config_30': '{path}.gate must be an object',
  'inference.presentation.config_31':
    '{path}.gate.criteria must be a non-empty string',
  'inference.presentation.config_32':
    '{path}.gate.sufficientWhen must be { choice, minConfidence }',
  'inference.presentation.config_33':
    '{path}.gate.sufficientWhen.choice must be a non-empty label other than "{value1}"',
  'inference.presentation.config_34':
    '{path}.gate.sufficientWhen.minConfidence must be a number in [0, 1]',
  'inference.presentation.config_35':
    '{at} names prompt "{prompt}", which no definePrompt() registered',
  'inference.presentation.config_36':
    '{path} must be an object with candidates',
  'inference.presentation.config_37':
    'inference.fusions must be an object of named fusions',
  'inference.presentation.config_38': 'inference.aliases has a cycle: {value1}',
  'inference.presentation.config_39':
    'inference.aliases has a cycle through "{name}"',
  'inference.presentation.config_40': 'unknown alias "{name}"',
  'inference.presentation.api_key': 'your API key',
  'inference.presentation.chatgpt_out': 'ChatGPT is not signed in.',
  'inference.presentation.missing':
    '{label} is not installed on this computer.',
  'inference.presentation.signed_out': '{label} is not signed in.',
  'inference.presentation.host_policy':
    '{label} cannot start the app tool host with this Codex version. Update Codex, then check again in AI settings.',
  'inference.presentation.directory':
    '{label} needs a writable temporary directory.',
  'inference.presentation.runtime':
    "{label} cannot start in this app's process environment. Check its executable and Node installation.",
  'inference.presentation.locked':
    '{label} does not accept the required locked-down invocation. Update the CLI, then retry.',
  'inference.presentation.usage_limit':
    'Your ChatGPT plan has reached its usage limit. Try again later, or check ChatGPT Settings, Usage.',
  'inference.presentation.session':
    'Your ChatGPT sign-in is no longer valid. Sign in again to keep using the assistant.',
  'inference.presentation.workspace':
    'This ChatGPT account or workspace is not allowed to be used here. Sign in with another account.',
  'inference.presentation.unavailable':
    'ChatGPT plan use is not available right now. You are still signed in. Try again in a moment.',
  'inference.presentation.unsupported':
    'The assistant sent something ChatGPT plan use does not allow, so nothing was done. This is a fault in the app, not your account.',
  'inference.presentation.sign_in': 'Sign in again',
  'inference.presentation.declined': 'Sign-in was declined in the browser.',
  'inference.presentation.permission':
    'ChatGPT did not allow plan use for this account. Check the account and try again.',
  'inference.presentation.busy':
    'Another sign-in is in progress. Try again in a moment.',
  'inference.presentation.timed_out':
    'The sign-in was not finished in time. Try again.',
  'inference.presentation.failed': 'Sign-in did not finish. Try again.',
  'inference.presentation.account': 'ChatGPT account',
  'inference.presentation.sign_first': 'Sign in with ChatGPT first.',
  'inference.presentation.probe_preset':
    'not probed: unknown preset "{preset}"',
  'inference.presentation.probe_key':
    'not probed: a candidate key needs its own baseUrl (it is never sent to a provider default endpoint)',
  'inference.presentation.probe_none':
    'no cheap probe for provider "{provider}"',
  'inference.presentation.probe_redirect':
    '{where} redirected (not followed: the key stays with its own endpoint)',
  'inference.presentation.probe_ok': '{where} answered {status}',
  'inference.presentation.probe_credential':
    '{where} answered {status} (credential rejected)',
  'inference.presentation.probe_quota':
    '{where} answered {status} (quota or rate limit)',
  'inference.presentation.probe_error':
    '{where} answered {status} (endpoint error)',
  'inference.presentation.probe_timeout':
    '{where} did not answer within {timeoutMs} ms',
  'inference.presentation.probe_unreachable': '{where} unreachable ({error})',
  'inference.presentation.probe_origin':
    'the stored key is bound to {origin} and is never sent to {where}; save a key for this endpoint',
  'inference.presentation.no_model':
    'The connected engine has no available model.',
  'inference.presentation.binding_reason_0': 'a tier target is an object',
  'inference.presentation.binding_reason_1':
    '"{keyMember}" looks like a credential; keys are stored only through smrt-secrets',
  'inference.presentation.binding_reason_2':
    'unsupported member(s) {value1} (endpoints and inline candidates belong in an alias)',
  'inference.presentation.binding_reason_3':
    'a tier target is exactly one of { model, provider? }, { alias } or { kind: "fusion", fusion }',
  'inference.presentation.binding_reason_4': 'fusion kind mismatch',
  'inference.presentation.binding_reason_5': 'invalid fusion name',
  'inference.presentation.binding_reason_6': 'alias kind mismatch',
  'inference.presentation.binding_reason_7': 'invalid alias name',
  'inference.presentation.binding_reason_8': 'model kind mismatch',
  'inference.presentation.binding_reason_9':
    'an alias is { candidates: [...], description? }',
  'inference.presentation.binding_reason_10': 'an alias needs candidates',
  'inference.presentation.binding_reason_11':
    'candidates[{index}] must be an object',
  'inference.presentation.binding_reason_12':
    'candidates[{index}] has unsupported member(s) {value1}',
  'inference.presentation.binding_reason_13':
    'candidates[{index}].params must be an object',
  'inference.presentation.binding_reason_14': 'a fusion is a JSON object',
  'inference.presentation.binding_reason_15':
    'the default tier must be one of {value1}',
  'inference.presentation.binding_reason_16':
    'the transcript setting must be an object',
  'inference.presentation.binding_reason_17':
    'the transcript setting carries enabled, sample and maxBytes only (got {value1})',
  'inference.presentation.binding_reason_18':
    'an allow-list is an array of references',
  'inference.presentation.binding_reason_19':
    'invalid allow-list entry {value1}',
  'inference.presentation.binding_reason_20': 'the base URL is not a URL',
  'inference.presentation.binding_reason_21':
    'the base URL carries credentials',
  'inference.presentation.binding_reason_22':
    'a key travels only over https (plain http is allowed for loopback servers)',
  'inference.presentation.binding_reason_23': 'no provider',
  'inference.presentation.binding_reason_24': 'the key is empty',
  'inference.presentation.binding_reason_25':
    'no endpoint is known for "{provider}"; enter its base URL first',
  'inference.presentation.binding_reason_26': 'a preset key needs a model',
  'inference.presentation.binding_reason_27':
    'no endpoint on {value1} is known for preset "{preset}"',
  'inference.presentation.binding_reason_28':
    'no endpoint on {value1} is known for "{value2}"; enter its base URL',
  'inference.presentation.binding_reason_29': 'unknown binding id',
  'inference.presentation.binding_reason_30':
    'aliases and fusions are defined at the app scope only',
  'inference.presentation.binding_reason_31':
    'the transcript setting is app scope only',
  'inference.presentation.binding_reason_32':
    'only tier and default-tier bindings carry a tenant allow-list',
  'inference.presentation.binding_reason_33': 'unknown tier',
  'inference.presentation.binding_reason_34':
    'a tested candidate never carries a literal key',
  'inference.presentation.invalid_binding':
    'Invalid inference binding "{binding}": {reason}',
  'inference.presentation.key_refused': 'Cannot bind the key: {reason}',
  'inference.presentation.binding_refused':
    'Inference binding refused: {issues}',
  'inference.presentation.in_use':
    '{binding} is still referenced by {references}',
  'inference.presentation.tenant_references': '{count} tenant binding(s)',
  'inference.presentation.not_allowed':
    'You are not allowed to change this setting.',
  'inference.presentation.saved': 'Saved.',
  'inference.presentation.changed_elsewhere':
    'These settings changed elsewhere. Reload and try again.',
  'inference.presentation.choices_refused': 'These choices were refused.',
  'inference.presentation.change_refused': 'The change was refused.',
  'inference.presentation.tenant_target':
    'Tenants may not bind {binding} to {ref}: not on the tenant allow-list',
  'inference.presentation.unreadable':
    'app row fusion:{name} cannot be read (not a JSON object, or a credential-shaped member); fix or remove it',
  'inference.interface.target_default_model': '{provider}/default model',
  'inference.presentation.cancel_unavailable':
    'This auth SDK cannot cancel a pending sign-in',
  'inference.presentation.sign_address':
    'The sign-in address was not on OpenAI.',
  'inference.presentation.open_signin':
    'Only the ChatGPT sign-in page can be opened.',
});
