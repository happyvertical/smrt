/** Package-owned complete interface messages. */
import { defineMessages } from '@happyvertical/smrt-ui/i18n';
export const L = defineMessages({
  'chat.file_upload.type_audio': 'aud',
  'chat.file_upload.type_image': 'img',
  'chat.file_upload.type_other': 'file',
  'chat.file_upload.type_pdf': 'pdf',
  'chat.file_upload.type_video': 'vid',
  'chat.preview.caption_guest_attribution': 'Guest said',
  'chat.preview.listening_assistant_launcher': 'Open listening assistant',
  'chat.preview.order_instruction':
    'Type {command} and confirm the proposed action to see the orders table below update.',
  'chat.workbench.agent_message_placeholder': 'Message the dev assistant',
  'chat.workbench.pinned_backend_fallback':
    '{backend} / {status} (pinned "{requested}" unavailable; skipped: {skipped})',
  'chat.workbench.room_message_placeholder': 'Message this room',
  'chat.workbench.voice_message_placeholder': 'Send a typed voice turn',
  'chat.workbench.voice_token_server_only':
    'Voice gateway token is not exposed to the local browser dev route.',
  'chat.workflow.thinking_step':
    'Thinking this through · {step} ({index}/{count})',
  'chat.workflow.thinking_step_note':
    'Thinking this through · {step} ({index}/{count}) · {note}',
  'chat.page.chat_dev': 'Chat Dev',
  'chat.page.development_workbenches': 'Development workbenches',
  'chat.page.happyvertical_smrt_chat': '@happyvertical/smrt-chat',
  'chat.page.chat_dev_navigation': 'Chat dev navigation',
  'chat.page.input_mode': 'Input mode',
  'chat.page.text': 'Text',
  'chat.page.voice': 'Voice',
  'chat.page.previews': 'Previews',
  'chat.page.reset': 'Reset',
  'chat.page.chat_workbench': 'Chat workbench',
  'chat.page.assistant_is_replying': 'Assistant is replying...',
  'chat.page.dev_chat_status': 'Dev chat status',
  'chat.page.input': 'Input',
  'chat.page.mode': 'Mode',
  'chat.page.backend': 'Backend',
  'chat.page.status': 'Status',
  'chat.page.messages': 'Messages',
  'chat.page.inference_backend_controls': 'Inference backend controls',
  'chat.page.inference': 'Inference',
  'chat.page.auto': 'Auto',
  'chat.page.bonsai_1_7b_bitgpu': 'Bonsai 1.7B (bitgpu)',
  'chat.page.on_device_model': 'On-device model',
  'chat.page.server_route': 'Server route',
  'chat.page.bonsai_1_7b_bitgpu_2': 'Bonsai 1.7B — bitgpu',
  'chat.page.on_device_model_webllm': 'On-device model — WebLLM',
  'chat.page.agent_addressable_draft_form': 'Agent-addressable draft form',
  'chat.page.draft_form_agent_addressable': 'Draft form — agent addressable',
  'chat.page.draft_subject': 'Draft subject',
  'chat.page.nothing_staged_yet': 'Nothing staged yet',
  'chat.page.voice_conversation_controls': 'Voice conversation controls',
  'chat.page.voice_target': 'Voice target',
  'chat.page.stop': 'Stop',
  'chat.page.start': 'Start',
  'chat.page.reload': 'Reload',
  'chat.page.session': 'Session',
  'chat.page.transcript': 'Transcript',
  'chat.page.chat_previews': 'Chat Previews',
  'chat.page.assistantdock_demo': 'AssistantDock Demo',
  'chat.page.assistantdock_demo_2': 'AssistantDock demo',
  'chat.page.type': 'Type',
  'chat.page.mark_order_2_shipped': 'mark order 2 shipped',
  'chat.page.and_confirm_the_proposed_action_to_see_the_orders_table_below_update':
    'and confirm the proposed action to see the orders table below update.',
  'chat.page.demo_orders_surface_revision':
    'Demo orders surface (revision {revision})',
  'chat.page.order': 'Order',
  'chat.page.customer': 'Customer',
  'chat.page.no_data_surfaces_mounted': 'No data surfaces mounted.',
  'chat.page.attachments': 'Attachments',
  'chat.page.loading': 'Loading…',
  'chat.page.assistantdock_width_fixture': 'AssistantDock width fixture',
  'chat.page.caption_overlay_layout_fixture': 'Caption overlay layout fixture',
  'chat.page.heard_enabled': 'Heard enabled',
  'chat.page.spoken_enabled': 'Spoken enabled',
  'chat.page.third_caption': 'Third caption',
  'chat.page.overlay_mounted': 'Overlay mounted',
  'chat.page.short_captions': 'Short captions',
  'chat.page.grow_captions': 'Grow captions',
  'chat.page.tall_captions': 'Tall captions',
  'chat.page.standalone_caption_containment': 'Standalone caption containment',
  'chat.page.caption_mounted': 'Caption mounted',
  'chat.page.short_caption': 'Short caption',
  'chat.page.floating_assistant_preview': 'Floating assistant preview',
  'chat.page.floating_assistant': 'Floating assistant',
  'chat.page.this_mock_transport_uses_the_same_permanently_mounted_dock_as_production_co':
    'This mock transport uses the same permanently mounted dock as production; collapse and reopen it while keeping the conversation state alive.',
  'chat.page.open_preview_conversation': 'Open preview conversation',
  'chat.page.hide_assistant': 'Hide assistant',
  'chat.page.show_assistant': 'Show assistant',
  'chat.page.request_tool': 'Request tool',
  'chat.page.preview_action': 'Preview action',
  'chat.page.host_closes_panel': 'Host closes panel',
  'chat.page.offer_choices': 'Offer choices',
  'chat.page.start_work': 'Start work',
  'chat.page.show_error': 'Show error',
  'chat.page.inspect_decisions': 'Inspect decisions',
  'chat.page.decision_evidence': 'Decision evidence',
  'chat.page.controller_mounts': 'Controller mounts',
  'chat.page.listening_mode_fixture': 'Listening mode fixture',
  'chat.page.watch_the_app_talk_to_your_assistant':
    'Watch the app, talk to your assistant',
  'chat.page.starts_with_synthetic_voice_and_playback_events_to_talk_to_the_app_choose_r':
    'Starts with synthetic voice and playback events. To talk to the app, choose Real microphone before starting and say “Mark the project ready.” Browser speech support is required.',
  'chat.page.observed_application': 'Observed application',
  'chat.page.project_status': 'Project status',
  'chat.page.project_name': 'Project name',
  'chat.page.application_revision': 'Application revision:',
  'chat.page.caption_controls': 'Caption controls',
  'chat.page.show_what_i_said': 'Show what I said',
  'chat.page.show_assistant_speech': 'Show assistant speech',
  'chat.page.hide_conversation_history': 'Hide conversation history',
  'chat.page.real_microphone_and_browser_speech_opt_in':
    'Real microphone and browser speech (opt in)',
  'chat.page.voice_controls': 'Voice controls',
  'chat.page.start_listening': 'Start listening',
  'chat.page.synthetic_interim': 'Synthetic interim',
  'chat.page.synthetic_final': 'Synthetic final',
  'chat.page.playback_started': 'Playback started',
  'chat.page.playback_boundary': 'Playback boundary',
  'chat.page.playback_ended': 'Playback ended',
  'chat.page.stop_playback': 'Stop playback',
  'chat.page.sent_turns': 'Sent turns:',
  'chat.agentchat.diff': 'Diff',
  'chat.agentchat.apply': 'Apply',
  'chat.agentselector.unavailable': 'Unavailable',
  'chat.agentsessionpanel.sessions': 'Sessions',
  'chat.toolcalldisplay.arguments': 'Arguments',
  'chat.toolcalldisplay.result': 'Result',
  'chat.toolcalldisplay.error': 'Error',
  'chat.toolcalldisplay.executing': 'Executing...',
  'chat.assistantdock.pause': 'Pause',
  'chat.assistantdock.continue': 'Continue',
  'chat.roomcreatedialog.description': 'Description',
  'chat.roomcreatedialog.cancel': 'Cancel',
  'chat.memberlist.members': 'Members',
  'chat.memberlist.online': 'Online',
  'chat.memberlist.away': 'Away',
  'chat.memberlist.offline': 'Offline',
  'chat.roomlist.channels': 'Channels',
  'chat.roomlist.agents': 'Agents',
  'chat.messageitem.ms': '{duration}ms',
  'chat.messageitem.edited': '(edited)',
  'chat.threadpanel.resolved': 'Resolved',
  'chat.fileupload.clear': 'Clear',
  'chat.page.start_voice_conversation_before_sending_a_voice_turn':
    'Start voice conversation before sending a voice turn.',
  'chat.page.this_browser_does_not_support_audioworklet_capture':
    'This browser does not support AudioWorklet capture.',
  'chat.page.this_browser_does_not_support_microphone_capture':
    'This browser does not support microphone capture.',
  'chat.page.inference_returned_an_empty_reply':
    'Inference returned an empty reply.',
  'chat.page.character_speech_is_unavailable':
    'Character speech is unavailable.',
  'chat.page.voice_gateway_is_not_configured':
    'Voice gateway is not configured.',
  'chat.page.voice_gateway_sent_invalid_json':
    'Voice gateway sent invalid JSON.',
  'chat.page.voice_socket_connection_failed': 'Voice socket connection failed.',
  'chat.page.voice_token_is_server_side_only':
    'Voice token is server-side only',
  'chat.page.voice_audio_playback_failed': 'Voice audio playback failed.',
  'chat.page.voice_gateway_not_configured': 'Voice gateway not configured',
  'chat.page.voice_config_request_failed': 'Voice config request failed.',
  'chat.page.assistant_response_received': 'Assistant response received',
  'chat.page.local_agent_chat_workbench': 'Local agent chat workbench',
  'chat.page.voice_conversation_failed': 'Voice conversation failed.',
  'chat.page.inference_request_failed': 'Inference request failed.',
  'chat.page.no_assistant_in_this_room': 'No assistant in this room',
  'chat.page.voice_gateway_not_loaded': 'Voice gateway not loaded',
  'chat.page.no_voice_transcript_yet': 'No voice transcript yet',
  'chat.page.voice_response_received': 'Voice response received',
  'chat.page.voice_token_unavailable': 'Voice token unavailable',
  'chat.page.microphone_unavailable': 'Microphone unavailable',
  'chat.page.character_conversation': 'Character conversation',
  'chat.page.voice_is_not_connected': 'Voice is not connected',
  'chat.page.loading_voice_gateway': 'Loading voice gateway',
  'chat.page.waiting_for_response': 'Waiting for response',
  'chat.page.voice_gateway_error': 'Voice gateway error.',
  'chat.page.voice_text_turn_sent': 'Voice text turn sent',
  'chat.page.transcript_received': 'Transcript received',
  'chat.page.voice_gateway_ready': 'Voice gateway ready',
  'chat.page.voice_socket_failed': 'Voice socket failed',
  'chat.page.voice_config_failed': 'Voice config failed',
  'chat.page.no_ai_response_yet': 'No AI response yet',
  'chat.page.opening_microphone': 'Opening microphone',
  'chat.page.synthesizing_audio': 'Synthesizing audio',
  'chat.page.assistant_replying': 'Assistant replying',
  'chat.page.voice_disconnected': 'Voice disconnected',
  'chat.page.voice_start_failed': 'Voice start failed',
  'chat.page.voice_socket_ready': 'Voice socket ready',
  'chat.page.response_received': 'Response received',
  'chat.page.character_setup': 'Character setup',
  'chat.page.request_failed': 'Request failed',
  'chat.page.voice_stopped': 'Voice stopped',
  'chat.page.playing_audio': 'Playing audio',
  'chat.page.transcribing': 'Transcribing',
  'chat.page.not_started': 'Not started',
  'chat.page.voice_error': 'Voice error',
  'chat.page.listening': 'Listening',
  'chat.page.chat_dev_2': 'Chat dev',
  'chat.page.error': 'Error',
  'chat.page.idle': 'Idle',
  'chat.characterconversation.open_the_assistant_before_speaking':
    'Open the assistant before speaking.',
  'chat.characterconversation.talk_to_your_assistant': 'Talk to your assistant',
  'chat.characterconversation.character_assistant': 'Character assistant',
  'chat.characterconversationvoice.your_message_could_not_be_sent_try_typing_it_again':
    'Your message could not be sent. Try typing it again.',
  'chat.characterconversationvoice.stop_listening': 'Stop listening',
  'chat.page.review_the_pending_action_or_finish_the_existing_draft_before_another_voice':
    'Review the pending action or finish the existing draft before another voice turn.',
  'chat.page.stop_listening': 'Stop listening',
  'chat.agentsessionpanel.active': 'Active',
  'chat.toolcalldisplay.awaiting_confirmation': 'Awaiting confirmation',
  'chat.toolcalldisplay.completed': 'Completed',
  'chat.toolcalldisplay.pending': 'Pending',
  'chat.toolcalldisplay.running': 'Running',
  'chat.toolcalldisplay.applied': 'Applied',
  'chat.toolcalldisplay.failed': 'Failed',
  'chat.assistantcomposer.ask_the_assistant': 'Ask the assistant…',
  'chat.assistantcomposer.speech_input_is_not_available':
    'Speech input is not available.',
  'chat.floatingassistant.assistant': 'Assistant',
  'chat.floatingassistant.open_assistant': 'Open assistant',
  'chat.captionoverlay.captions': 'Captions',
  'chat.heardcaptions.you_said': 'You said',
  'chat.spokencaptions.assistant_is_speaking': 'Assistant is speaking',
  'chat.memberlist.do_not_disturb': 'Do not disturb',
  'chat.memberlist.owner': 'Owner',
  'chat.memberlist.admin': 'Admin',
  'chat.roomheader.agent_conversation': 'Agent conversation',
  'chat.roomheader.private_channel': 'Private channel',
  'chat.roomheader.public_channel': 'Public channel',
  'chat.roomheader.direct_message': 'Direct message',
  'chat.roomheader.channel': 'Channel',
  'chat.messageinput.type_a_message': 'Type a message...',
  'chat.threadpanel.thread': 'Thread',
  'chat.userpresence.do_not_disturb': 'Do not disturb',
  'chat.userpresence.offline': 'Offline',
  'chat.userpresence.online': 'Online',
  'chat.userpresence.away': 'Away',
  'chat.room_choices.public_channel': 'Public Channel',
  'chat.room_choices.private_channel': 'Private Channel',
  'chat.room_choices.direct_message': 'Direct Message',
  'chat.room_choices.agent': 'Agent',
  'chat.room_choices.anyone_can_join_and_view_messages':
    'Anyone can join and view messages',
  'chat.room_choices.invite_only_hidden_from_non_members':
    'Invite-only, hidden from non-members',
  'chat.room_choices.private_conversation_between_users':
    'Private conversation between users',
  'chat.room_choices.conversation_with_an_ai_agent':
    'Conversation with an AI agent',
  'chat.agent_chat.updated_fields_one': '✓ Updated {count} field',
  'chat.agent_chat.updated_fields_other': '✓ Updated {count} fields',
  'chat.search_messages.results_one': '{count} result found',
  'chat.search_messages.results_other': '{count} results found',
  'chat.file_upload.upload_one': 'Upload {count} file',
  'chat.file_upload.upload_other': 'Upload {count} files',
  'chat.thread_panel.replies_one': '{count} reply',
  'chat.thread_panel.replies_other': '{count} replies',
  'chat.thread_panel.participants_one': '· {count} participant',
  'chat.thread_panel.participants_other': '· {count} participants',
  'chat.agent_session_panel.messages_one': '{count} message',
  'chat.agent_session_panel.messages_other': '{count} messages',
  'chat.tool_call.unknown_status': 'Unknown status',
  'chat.page.agent_lab': 'Agent Lab',
  'chat.page.credential_backed_chat_when_ai_environment_variables_are_present':
    'Credential-backed chat when AI environment variables are present',
  'chat.page.chat_package_behavior_and_ui_states':
    'Chat package behavior and UI states',
  'chat.page.local_endpoint_ready': 'Local endpoint ready',
  'chat.page.helper_settings': 'Helper settings',
  'chat.page.message_appended': 'Message appended',
  'chat.page.playing_voice_response': 'Playing voice response',
  'chat.page.barge_in_detected': 'Barge-in detected',
  'chat.page.starting_voice_session': 'Starting voice session',
  'chat.characterconversation.character_conversation_controls':
    'Character conversation controls',
  'chat.characterconversation.navigate_workbench': 'Navigate workbench',
  'chat.characterconversation.open_a_known_local_workbench_section':
    'Open a known local workbench section.',
  'chat.characterconversation.stage_draft_subject': 'Stage draft subject',
  'chat.characterconversation.stage_a_draft_subject_for_review':
    'Stage a draft subject for review.',
  'chat.characterconversation.apply_navigation_proposal':
    'Apply navigation proposal',
  'chat.characterconversation.apply_draft_proposal': 'Apply draft proposal',
  'chat.characterconversation.draft_subject': 'Draft subject',
  'chat.characterconversation.workbench_section': 'Workbench section',
  'chat.characterconversation.save_a_character_in_character_setup_to_bring_it_into_this_conversation':
    'Save a character in Character setup to bring it into this conversation.',
  'chat.devphotohelpersetup.saved_photo_helper_is_unavailable':
    'Saved photo helper is unavailable.',
  'chat.devphotohelpersetup.saved_photo_helper': 'Saved photo helper',
  'chat.page.orders': 'Orders',
  'chat.page.set_status': 'Set status',
  'chat.page.order_support': 'Order support',
  'chat.page.start_listening_to_use_the_synthetic_speech_controls':
    'Start listening to use the synthetic speech controls.',
  'chat.page.mark_project_ready': 'Mark project ready',
  'chat.page.try_saying_mark_the_project_ready':
    'Try saying: mark the project ready.',
  'chat.page.listening_workbench_closed': 'Listening workbench closed',
  'chat.page.listening_demo': 'Listening demo',
  'chat.page.the_project_stays_unchanged_until_you_confirm_speech_cannot_approve_it':
    'The project stays unchanged until you confirm. Speech cannot approve it.',
  'chat.agentsessionpanel.closed': 'Closed',
  'chat.agentsessionpanel.expired': 'Expired',
  'chat.assistantdock.new_conversation': 'New conversation',
  'chat.page.saved_helper_is_unavailable': 'Saved helper is unavailable.',
  'chat.page.text_chat': 'Text chat',
  'chat.page.local': 'Local',
  'chat.characterconversation.leave_listening_mode': 'Leave listening mode',
  'chat.characterconversation.listening_mode': 'Listening mode',
  'chat.characterconversation.disable_spoken_replies': 'Disable spoken replies',
  'chat.characterconversation.enable_spoken_replies': 'Enable spoken replies',
  'chat.page.new_conversation': 'New conversation',
  'chat.page.preview_failure_remains_visible':
    'Preview failure remains visible',
  'chat.toolcalldisplay.proposed_change': 'Proposed change',
  'chat.toolcalldisplay.applied_change': 'Applied change',
  'chat.toolcalldisplay.action_failed': 'Action failed',
  'chat.presence.unknown': 'Unknown presence',
  'chat.session.unknown': 'Unknown session status',
  'chat.session.closed': 'Closed',
  'chat.session.expired': 'Expired',
  'chat.file_upload.the_selected_files_exceed_the_limit':
    'The selected files exceed the {limit} limit: {names}',
  'chat.feedback.sending': 'Sending…',
  'chat.feedback.done': 'Done',
  'chat.feedback.stopped': 'Stopped',
  'chat.feedback.paused': 'Paused',
  'chat.feedback.waiting_for_your_ok': 'Waiting for your OK…',
  'chat.feedback.working_on_it': 'Working on it…',
  'chat.feedback.making_the_change': 'Making the change…',
  'chat.feedback.getting_a_change_ready': 'Getting a change ready…',
  'chat.feedback.pick_one_of_the_options': 'Pick one of the options',
  'chat.feedback.checked_the_app_structure': 'Checked the app structure',
  'chat.feedback.checked_app_history': 'Checked app history',
  'chat.feedback.checked_pending_approvals': 'Checked pending approvals',
  'chat.feedback.checked_records': 'Checked records',
  'chat.feedback.completed_this_action': 'Completed this action',
  'chat.feedback.could_not_complete_this_action':
    'Could not complete this action',
  'chat.feedback.nothing_came_back_try_again': 'Nothing came back. Try again.',
  'chat.feedback.this_is_no_longer_on_the_page':
    'This is no longer on the page.',
  'chat.feedback.making_options': 'Making options…',
  'chat.feedback.pick_one': 'Pick one',
  'chat.feedback.use_this': 'Use this',
  'chat.feedback.cancel': 'Cancel',
  'chat.feedback.conversation': 'Conversation',
  'chat.feedback.new_conversation': 'New conversation',
  'chat.feedback.thinking':
    'Thinking this through · {name} ({index}/{count}){note}',
  'chat.feedback.action_error': 'Could not complete this action. Try again.',
  'chat.feedback.waiting': 'Waiting for your response',
  'chat.metadata.chat_layout': 'Chat Layout',
  'chat.metadata.discord_slack_style_chat_layout_with_sidebar':
    'Discord/Slack-style chat layout with sidebar',
  'chat.metadata.room_list': 'Room List',
  'chat.metadata.sidebar_room_navigation_with_unread_badges':
    'Sidebar room navigation with unread badges',
  'chat.metadata.message_list': 'Message List',
  'chat.metadata.scrollable_chat_message_feed': 'Scrollable chat message feed',
  'chat.metadata.message_input': 'Message Input',
  'chat.metadata.chat_message_input_with_attachments':
    'Chat message input with attachments',
  'chat.metadata.chat_tabs': 'Chat Tabs',
  'chat.metadata.facebook_style_expandable_chat_tabs':
    'Facebook-style expandable chat tabs',
  'chat.metadata.agent_chat': 'Agent Chat',
  'chat.metadata.full_agent_conversation_interface':
    'Full agent conversation interface',
  'chat.metadata.thread_panel': 'Thread Panel',
  'chat.metadata.threaded_conversation_side_panel':
    'Threaded conversation side panel',
  'chat.metadata.chat': 'Chat',
  'chat.metadata.real_time_chat_rooms_dms_threads_and_agent_conversations':
    'Real-time chat rooms, DMs, threads, and agent conversations',
  'chat.metadata.sidebar_navigation_for_rooms_dms_and_agent_conversations_with_unread_state':
    'Sidebar navigation for rooms, DMs, and agent conversations with unread state.',
  'chat.metadata.static_mock_fixture': 'Static mock fixture',
  'chat.metadata.static_room_data_only_no_live_chat_service_is_connected':
    'Static room data only; no live chat service is connected.',
  'chat.metadata.grouped_chat_transcript_with_replies_and_reactions_for_a_conversation_threa':
    'Grouped chat transcript with replies and reactions for a conversation thread.',
  'chat.metadata.static_transcript_data_only_no_live_chat_service_is_connected':
    'Static transcript data only; no live chat service is connected.',
  'chat.metadata.chat_composer_with_reply_context_and_keyboard_send_affordance':
    'Chat composer with reply context and keyboard send affordance.',
  'chat.metadata.static_composer_state_only_no_live_chat_service_is_connected':
    'Static composer state only; no live chat service is connected.',
  'chat.localization.preview': 'Component localization preview',
  'chat.localization.switch': 'Switch language',
  'chat.workbench.voice_conversation': 'Voice conversation',
  'chat.workbench.transcribing': 'Transcribing ({reason})',
  'chat.workbench.voice_gateway': 'Voice gateway / {target}',
  'chat.workbench.playing_kb_audio': 'Playing {size} KB audio',
  'chat.previews.component_previews_for_happyvertical_smrt_chat':
    'Component previews for @happyvertical/smrt-chat.',
  'chat.listening.the_start_listening_button_requests_browser_speech_access_browser_speech_ma':
    'The Start listening button requests browser speech access. Browser speech may use its speech service. Reload to change voice source after starting.',
  'chat.listening.synthetic_mode_no_microphone_provider_or_audio_device_reload_to_change_voic':
    'Synthetic mode: no microphone, provider, or audio device. Reload to change voice source after starting.',
  'chat.listening.start_browser_speech_recognition':
    'Start browser speech recognition',
  'chat.listening.start_the_synthetic_speech_source':
    'Start the synthetic speech source',
  'chat.room_list.unread_one': '{count} unread message',
  'chat.room_list.unread_other': '{count} unread messages',
  'chat.message_tool_status.pending': 'Pending',
  'chat.message_tool_status.running': 'Running',
  'chat.message_tool_status.completed': 'Completed',
  'chat.message_tool_status.failed': 'Failed',
  'chat.recipe.assistant': 'Assistant',
  'chat.recipe.ask_an_ai_assistant_about_the_page_you_are_on_from_a_dock_in_the_app_shell':
    'Ask an AI assistant about the page you are on, from a dock in the app shell.',
  'chat.recipe.team_chat': 'Team Chat',
  'chat.recipe.organize_team_conversations_in_rooms_with_threads_and_reactions':
    'Organize team conversations in rooms with threads and reactions.',
  'chat.recipe.team_collaboration': 'Team collaboration',
  'chat.recipe.keep_conversations_and_shared_work_in_one_place':
    'Keep conversations and shared work in one place.',
  'chat.recipe.team': 'Team',
  'chat.recipe.people_and_the_conversations_that_keep_them_aligned':
    'People and the conversations that keep them aligned.',
  'chat.recipe.chat_rooms': 'Chat rooms',
  'chat.recipe.team_conversations_organized_by_topic_or_audience':
    'Team conversations organized by topic or audience.',
  'chat.recipe.chat_room': 'chat room',
  'chat.recipe.team_chat_2': 'Team chat',
  'chat.recipe.last_message': 'Last message',
  'chat.feedback.thinking_2': 'Thinking…',
  'chat.feedback.working_on_this_action': 'Working on this action',
  'chat.feedback.looked_for_useful_lists': 'Looked for useful lists',
  'chat.feedback.checked_how_a_list_works': 'Checked how a list works',
  'chat.feedback.adding': 'Adding {name}',
  'chat.feedback.updating': 'Updating {name}',
  'chat.feedback.deleting': 'Deleting {name}',
  'chat.feedback.looking_up': 'Looking up {name}',
  'chat.feedback.working_on': 'Working on {name}',
  'chat.feedback.added': 'Added {name}',
  'chat.feedback.updated': 'Updated {name}',
  'chat.feedback.deleted': 'Deleted {name}',
  'chat.feedback.looked_up': 'Looked up {name}',
  'chat.feedback.completed': 'Completed {name}',
  'chat.helper.photo_style': 'Canadian split-head photo',
  'chat.feedback.empty_answer':
    "I couldn't produce an answer to that. Please try again, or rephrase the question.",
  'chat.feedback.turn_budget':
    'I reached the limit for this turn before finishing. Ask again to continue.',
  'chat.feedback.workflow_handoff': 'Thinking this through',
  'chat.feedback.approval_waiting': 'Waiting for your approval.',
  'chat.route_feedback.the_assistant_sent_no_response':
    'The assistant sent no response.',
  'chat.route_feedback.the_assistant_failed': 'The assistant failed.',
  'chat.route_feedback.the_assistant_stopped_responding_before_finishing':
    'The assistant stopped responding before finishing.',
  'chat.route_feedback.the_assistant_session_is_no_longer_active':
    'The assistant session is no longer active.',
  'chat.route_feedback.the_assistant_ran_into_a_problem_please_try_again':
    'The assistant ran into a problem. Please try again.',
  'chat.route_feedback.the_assistant_is_unavailable_ai_usage_tracking_is_turned_off':
    'The assistant is unavailable: AI usage tracking is turned off.',
  'chat.route_feedback.this_step_expired_or_was_already_answered_ask_again_to_continue':
    'This step expired or was already answered. Ask again to continue.',
  'chat.route_feedback.this_step_could_not_be_resumed_right_now_try_again_in_a_minute':
    'This step could not be resumed right now. Try again in a minute.',
  'chat.route_feedback.owner_approval_is_unavailable':
    'Owner approval is unavailable.',
  'chat.route_feedback.this_change_needs_a_workflow_run_and_chat_cannot_start_one_here_turn_on_han':
    'This change needs a workflow run, and chat cannot start one here. Turn on handing changes to a workflow run in the assistant settings, then ask again.',
  'chat.route_feedback.your_account_has_no_profile_so_it_cannot_use_the_assistant':
    'Your account has no profile, so it cannot use the assistant.',
  'chat.route_feedback.select_an_organization_to_use_the_assistant':
    'Select an organization to use the assistant.',
  'chat.route_feedback.conversation_not_found': 'Conversation not found.',
  'chat.route_feedback.the_request_is_too_large': 'The request is too large.',
  'chat.route_feedback.local_ai_message_too_long':
    'That message is too long for the AI on this computer. Send a shorter one, or choose another AI in Settings.',
  'chat.route_feedback.local_ai_conversation_too_long':
    'This conversation is now too long for the AI on this computer. Start a new conversation, or choose another AI in Settings.',
  'chat.route_feedback.local_ai_not_answering':
    "The AI on this computer isn't answering. Open the app that runs it, such as Ollama, and try again, or choose another AI in Settings.",
  'chat.route_feedback.local_ollama_outdated':
    'This version of Ollama is too old to use here. Update Ollama to 0.40.22 or newer, then try again.',
  'chat.route_feedback.built_in_ai_no_changes':
    "This Mac's built-in AI can't make changes in the app for you. Choose another AI in Settings to do that.",
  'chat.route_feedback.built_in_ai_off':
    "This Mac's built-in AI is turned off. Turn on Apple Intelligence in System Settings, or choose another AI in Settings.",
  'chat.route_feedback.built_in_ai_preparing':
    'This Mac is still getting its built-in AI ready. Try again later, or choose another AI in Settings.',
  'chat.route_feedback.built_in_ai_unavailable':
    "This Mac's built-in AI isn't available right now. Try again, or choose another AI in Settings.",
  'chat.route_feedback.built_in_ai_message_too_long':
    "That message is too long for this Mac's built-in AI. Send a shorter one, or choose another AI in Settings.",
  'chat.route_feedback.built_in_ai_conversation_too_long':
    "This conversation is now too long for this Mac's built-in AI. Start a new conversation, or choose another AI in Settings.",
  'chat.route_feedback.built_in_ai_refused':
    "This Mac's built-in AI can't answer that. Ask another way, or choose another AI in Settings.",
  'chat.route_feedback.built_in_ai_busy':
    "This Mac's built-in AI didn't finish its answer. Try again in a moment.",
  'chat.route_feedback.the_model_is_invalid': 'The model is invalid.',
  'chat.route_feedback.that_model_is_not_available':
    'That model is not available.',
  'chat.route_feedback.the_assistant_is_unavailable_right_now_please_try_again_later':
    'The assistant is unavailable right now. Please try again later.',
  'chat.route_feedback.working_on_your_request': 'Working on your request',
  'chat.route_feedback.could_not_complete_this_request':
    'Could not complete this request.',
  'chat.route_feedback.the_assistant_could_not_answer_this_message_send_it_again':
    'The assistant could not answer this message. Send it again.',
  'chat.route_feedback.the_message_is_empty': 'The message is empty.',
  'chat.route_feedback.this_assistant_does_not_accept_attachments':
    'This assistant does not accept attachments.',
  'chat.route_feedback.the_pass_input_is_empty': 'The pass input is empty.',
  'chat.route_feedback.an_attachment_could_not_be_found':
    'An attachment could not be found.',
  'chat.route_feedback.the_upload_could_not_be_read':
    'The upload could not be read.',
  'chat.route_feedback.the_file_is_too_large': 'The file is too large.',
  'chat.route_feedback.this_assistant_has_no_actions':
    'This assistant has no actions.',
  'chat.route_feedback.the_change_may_or_may_not_have_been_applied_check_again':
    'The change may or may not have been applied. Check again.',
  'chat.route_feedback.choose_approve_or_deny': 'Choose approve or deny.',
  'chat.route_feedback.the_owner_denied_this_tool_call_it_did_not_run':
    'The owner denied this tool call. It did not run.',
  'chat.route_feedback.the_approved_tool_is_no_longer_offered':
    'The approved tool is no longer offered.',
  'chat.route_feedback.the_approved_tool_could_not_run':
    'The approved tool could not run.',
  'chat.route_feedback.not_found': 'Not found.',
  'chat.route_feedback.method_not_allowed': 'Method not allowed.',
  'chat.route_feedback.invalid_request_origin': 'Invalid request origin.',
  'chat.route_feedback.sign_in_to_use_the_assistant':
    'Sign in to use the assistant.',
  'chat.route_feedback.your_session_cannot_use_the_assistant':
    'Your session cannot use the assistant.',
  'chat.route_feedback.saved_helper_is_unavailable':
    'Saved helper is unavailable.',
  'chat.route_feedback.request_failed_status':
    'The assistant request failed ({status}).',
  'chat.route_feedback.the_assistant_request_failed':
    'The assistant request failed.',
  'chat.helper.saved_photo_named': '{name} ({date}, {count})',
  'chat.helper.saved_photo_number': 'Saved photo helper {count}',
  'chat.helper.bad_happy_payload': 'Happy does not accept an asset payload.',
  'chat.helper.bad_happy_runtime': 'Happy requires a trusted GSAP runtime.',
  'chat.helper.bad_photo_payload':
    'Photographic helper requires a validated rig and image.',
});
