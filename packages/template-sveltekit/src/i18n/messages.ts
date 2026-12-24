import { defineMessages } from '@happyvertical/smrt-ui/i18n';
export const M = defineMessages({
  'template_sveltekit.page.migration_guidance':
    'Run {command} after changing object fields.',
  'template_sveltekit.workflow.step.plan': 'Planning your changes',
  'template_sveltekit.workflow.step.check': 'Checking the proposed changes',
  'template_sveltekit.workflow.note.running':
    'I’m working through your request.',
  'template_sveltekit.workflow.note.checking':
    'I’m checking the proposed changes.',
  'template_sveltekit.workflow.note.waiting_approval':
    'Your changes are ready for your review.',
  'template_sveltekit.workflow.note.stopped': 'This work is paused.',
  'template_sveltekit.workflow.note.failed':
    'I couldn’t finish this request. Please try again.',
  'template_sveltekit.workflow.note.done': 'This work is complete.',
  'template_sveltekit.workflow.note.needs_information':
    'No changes were made. I need a little more information.',
  'template_sveltekit.brand.application_title': 's-m-r-t app',
  'template_sveltekit.layout.my_app': 'My app',
  'template_sveltekit.layout.could_not_save_your_layout_preferences':
    'Could not save your layout preferences.',
  'template_sveltekit.page.my_app': '· My app',
  'template_sveltekit.page.the_setting_could_not_be_saved_refresh_and_try_again':
    'The setting could not be saved. Refresh and try again.',
  'template_sveltekit.page.the_setting_could_not_be_saved':
    'The setting could not be saved.',
  'template_sveltekit.page.prebuilt_components': 'Pre-built components',
  'template_sveltekit.page.settings_my_app': 'Settings · {application}',
  'template_sveltekit.page.new_note': 'New note',
  'template_sveltekit.page.notes_will_show_up_here_once_someone_adds_them':
    'Notes will show up here once someone adds them.',
  'template_sveltekit.page.notes_you_add_show_up_here_for_everyone_in_this_workspace':
    'Notes you add show up here for everyone in this workspace.',
  'template_sveltekit.page.start_your_first_note': 'Start your first note',
  'template_sveltekit.page.add_note': 'Add note',
  'template_sveltekit.page.body': 'Body',
  'template_sveltekit.page.title': 'Title',
  'template_sveltekit.page.set_up_this_app': 'Set up this app',
  'template_sveltekit.page.after_changing_object_fields':
    'after changing object fields.',
  'template_sveltekit.page.run': 'Run',
  'template_sveltekit.page.notes': 'Notes',
  'template_sveltekit.cookbook_model_page.is_not_exposed_over_this_apps_api_so_there_are_no_record_screens_for_it':
    "is not exposed over this app's API, so there are no record screens for it.",
  'template_sveltekit.cookbook_model_page.model_not_exposed':
    "{className} is not exposed over this app's API, so there are no record screens for it.",
  'template_sveltekit.cookbook_model_page.not_in_app':
    'This page is not in your app.',
  'template_sveltekit.cookbook_model_page.not_enabled':
    'This page is not enabled.',
  'template_sveltekit.inference_settings_page.assistant': 'Assistant',
  'template_sveltekit.inference_settings_page.assistant_settings':
    'Assistant · Settings',
  'template_sveltekit.inference_settings_page.the_probe_failed':
    'The probe failed.',
  'template_sveltekit.inference_settings_page.the_change_was_refused':
    'The change was refused.',
  'template_sveltekit.inference_settings_page.saved': 'Saved.',
  'template_sveltekit.materialized_report_drilldown.this_report_returned_a_detail_that_this_application_cannot_display_safely':
    'This report returned a detail that this application cannot display safely.',
  'template_sveltekit.materialized_report_drilldown.report_drilldown_unavailable':
    'Report drilldown unavailable',
  'template_sveltekit.materialized_report_drilldown.this_report_cannot_establish_the_selected_amount_exactly':
    'This report cannot establish the selected amount exactly.',
  'template_sveltekit.materialized_report_drilldown.detail_is_incomplete':
    'Detail is incomplete',
  'template_sveltekit.materialized_report_drilldown.source_data_changed':
    'Source data changed',
  'template_sveltekit.materialized_report_drilldown.needs_attention':
    'Needs attention',
  'template_sveltekit.materialized_report_drilldown.complete': 'Complete',
  'template_sveltekit.materialized_report_drilldown.selected_measure':
    'Selected measure',
  'template_sveltekit.materialized_report_drilldown.report_drilldown':
    'Report drilldown',
  'template_sveltekit.materialized_report_drilldown.tax': 'Tax',
  'template_sveltekit.materialized_report_drilldown.taxable': 'Taxable',
  'template_sveltekit.materialized_report_drilldown.party': 'Party',
  'template_sveltekit.materialized_report_drilldown.date': 'Date',
  'template_sveltekit.materialized_report_drilldown.document_or_source':
    'Document or source',
  'template_sveltekit.materialized_report_drilldown.source': 'Source',
  'template_sveltekit.page.report_drilldown_unavailable':
    'Report drilldown unavailable',
  'template_sveltekit.page.loading_the_contributors_for_the_selected_amount':
    'Loading the contributors for the selected amount.',
  'template_sveltekit.page.loading_report_details': 'Loading report details',
  'template_sveltekit.page.settings_smrt_app': 'Settings · s-m-r-t app',
  'template_sveltekit.page.prompts': 'Prompts',
  'template_sveltekit.page.prompts_settings_smrt_app':
    'Prompts · Settings · s-m-r-t app',
  'template_sveltekit.page.set_up_your_local_application':
    'Set up your local application',
  'cookbook.fresh.title': 'What would you like to build?',
  'cookbook.fresh.description':
    'Tell your assistant about your work to add your first lists, or choose a template in Settings.',
  'cookbook.fresh.workbook_description':
    'Tell your assistant about your work to add your first lists, or review app setup from a workbook in Settings.',
  'cookbook.onboarding.title': 'Welcome',
  'cookbook.onboarding.description':
    'Your own app for the work and people that matter to you.',
  'cookbook.settings.template': 'Review app setup again',
  'cookbook.settings.title': 'Settings',
  'cookbook.settings.subtitle':
    'Set up your app and choose the AI that helps you.',
  'cookbook.settings.app': 'App',
  'cookbook.settings.app_line': 'What your app can do and how it is set up.',
  'cookbook.help.title': 'Help',
  'cookbook.help.chapters': 'Chapters',
  'cookbook.help.search': 'Search Help',
  'cookbook.help.search_action': 'Search',
  'cookbook.help.results': 'Found in Help',
  'cookbook.help.no_results': 'Nothing in Help matches that. Try other words.',
  'cookbook.settings.operations_help':
    'Record sales, purchases and deliveries.',
  'cookbook.settings.workbook_help':
    'Add lists and records from an Excel file.',
  'cookbook.backup.title': 'Backup',
  'cookbook.backup.description':
    'Keep a copy of everything in the app, and restore it.',
  'cookbook.backup.intro':
    'Keep an encrypted copy of everything in the app somewhere else. Backups run by themselves while the app is open.',
  'cookbook.backup.from_backup': 'Restore from a backup',
  'cookbook.phone_access.title': 'Phone access',
  'cookbook.phone_access.description':
    'Use the app from your phone, at home or away.',
  'cookbook.phone_access.intro':
    'Let your phone reach the app on this computer. A phone you pair stays paired until you revoke it.',
  'cookbook.settings.template_help':
    'Go through the setup steps again. Your records are kept.',
  'cookbook.settings.prebuilt_help':
    'Ready-made lists and features your app can use.',
  'cookbook.settings.saving': 'Saving…',
  'cookbook.settings.ai': 'Artificial intelligence',
  'cookbook.settings.ai_line':
    'Choose the AI that answers your questions, or use none.',
  'cookbook.settings.language': 'Language',
  'cookbook.settings.language_line': 'The language this app is shown in.',
  'cookbook.settings.approvals_line':
    'Changes the assistant wants to make that need your OK first.',
  'cookbook.settings.ai_subtitle':
    'See which AI is in use and change how it works.',
  'cookbook.settings.ai_now': 'In use now',
  'cookbook.settings.ai_checking': 'Checking which AI is in use…',
  'cookbook.settings.ai_unknown':
    'Could not check which AI is in use. Nothing was changed.',
  'cookbook.settings.ai_none': 'No AI is in use',
  'cookbook.settings.ai_none_line':
    'The assistant is off until you choose one.',
  'cookbook.settings.ai_ready': 'Ready',
  'cookbook.settings.ai_not_ready': 'Not answering',
  'cookbook.settings.ai_not_ready_line':
    'This is the AI you chose, but it cannot answer right now.',
  'cookbook.settings.ai_server': 'A model server you set up',
  'cookbook.settings.ai_model': 'Model: {model}',
  'cookbook.settings.ai_online':
    'An online service. What you ask, your conversation so far and the app data needed to answer leave this computer.',
  'cookbook.settings.ai_more': 'More AI settings',
  'cookbook.settings.ai_unselected':
    'Nothing is selected under “How to connect” because the AI in use was not set up there. Leave it empty unless you want to set up another one.',
  'cookbook.settings.ai_choose_first':
    'Choose how to connect first. Nothing was saved.',
  'cookbook.settings.ai_connect': 'How to connect',
  'cookbook.settings.ai_own_key': 'An online service, with your own key',
  'cookbook.settings.ai_local_server': 'A model server on this computer',
  'cookbook.settings.ai_service': 'Service',
  'cookbook.settings.ai_quality': 'Answer quality',
  'cookbook.settings.ai_quality_cheap': 'Quick and simple',
  'cookbook.settings.ai_quality_good': 'Balanced',
  'cookbook.settings.ai_quality_great': 'More thorough',
  'cookbook.settings.ai_quality_best': 'Most thorough',
  'cookbook.onboarding.return': 'Back to setup',
  'template_sveltekit.materialized_report_drilldown.selected_measure_with_colon':
    'Selected measure:',
  'template_sveltekit.onboarding.app_name': 'My app',
  'template_sveltekit.drilldown.caption': 'Report contributors',
  'template_sveltekit.prompts.workspace': 'This workspace',
  'template_sveltekit.prompts.all_workspaces': 'All workspaces',
  'cookbook.attention.nav': 'Attention',
  'cookbook.attention.nav_count': '{count} waiting for you',
  'cookbook.attention.title': 'Needs your attention',
  'cookbook.attention.summary':
    'Everything waiting for you. Answer questions here; open anything else to deal with it.',
  'cookbook.attention.empty': 'You’re all caught up',
  'cookbook.attention.empty_hint':
    'Questions, approvals, documents and workbook imports show up here when they need you.',
  'cookbook.attention.unavailable':
    'Some items could not be loaded, so this list may be incomplete. Try again in a moment.',
  'cookbook.attention.list_label': 'Waiting for you',
  'cookbook.attention.answered_title': 'Answered ({count})',
  'cookbook.attention.answered_more': 'Show older',
  'cookbook.waiting.urgency_urgent': 'Urgent',
  'cookbook.waiting.urgency_high': 'High',
  'cookbook.waiting.urgency_normal': 'Normal',
  'cookbook.waiting.urgency_low': 'Low',
  'cookbook.waiting.raised_by_assistant': 'Raised by the assistant',
  'cookbook.waiting.raised_by_task':
    'Raised by the assistant · task named by the requester: {task}',
  'cookbook.waiting.raised_by_client': 'Raised by {name}',
  'cookbook.waiting.raised_by_earlier': 'Raised in an earlier conversation',
  'cookbook.waiting.more':
    'Showing {shown} of {total} waiting decisions. Decide some to see the rest.',
  'cookbook.waiting.raised_on': '{date}',
  'cookbook.waiting.recommendation': 'Recommendation',
  'cookbook.waiting.spend': 'Spend',
  'cookbook.waiting.spend_one_time': '{amount} one time',
  'cookbook.waiting.spend_recurring': '{amount} recurring',
  'cookbook.waiting.unblocks': 'Unblocks',
  'cookbook.waiting.open_link': 'Open the related record',
  'cookbook.waiting.link_host': '({host})',
  'cookbook.waiting.choose': 'Your answer',
  'cookbook.waiting.recommended': 'Recommended',
  'cookbook.waiting.write': 'Write your answer',
  'cookbook.waiting.write_other': 'Or write your own answer',
  'cookbook.waiting.answer': 'Answer',
  'cookbook.waiting.dismiss': 'Dismiss',
  'cookbook.waiting.reopen': 'Reopen',
  'cookbook.waiting.working': 'Saving…',
  'cookbook.waiting.done_answered':
    'Answered. The assistant can carry on from your answer.',
  'cookbook.waiting.done_dismissed': 'Dismissed.',
  'cookbook.waiting.done_reopened': 'Reopened. It is waiting on you again.',
  'cookbook.waiting.stale':
    'This changed or was already decided. Reload the page to review it again.',
  'cookbook.waiting.invalid': 'Choose an option or write an answer first.',
  'cookbook.waiting.failed': 'That did not go through. Try again in a moment.',
  'cookbook.waiting.status_dismissed': 'Dismissed',
  'cookbook.waiting.your_answer': 'Your answer: {answer}',
  'cookbook.attention.kind_question': 'Waiting for your decision',
  'cookbook.attention.kind_approval': 'Waiting for your approval',
  'cookbook.attention.kind_change': 'Workbook import waiting to apply',
  'cookbook.attention.kind_document': 'Document waiting for your review',
  'cookbook.attention.document_title': 'A document needs your review',
  'cookbook.intake.nav': 'Documents',
  'cookbook.intake.title': 'Documents',
  'cookbook.intake.intro':
    'Add a PDF and read what is in it. Each document waits here until you close it.',
  'cookbook.intake.privacy':
    'The file stays on this computer. An AI on this computer can read its text; an online AI only when you allow it on the document’s page.',
  'cookbook.intake.not_shared':
    'Online AI cannot read this document. If you allow it, its text is sent to that AI when it answers you.',
  'cookbook.intake.shared':
    'Online AI can read this document. Its text is sent to that AI when it answers you.',
  'cookbook.intake.share': 'Let online AI read it',
  'cookbook.intake.stop_sharing': 'Stop online AI reading it',
  'cookbook.intake.limits':
    'PDF files only, up to {size} MB. Scanned pages are read on Apple silicon Macs with macOS 13 or later.',
  'cookbook.intake.refuse_too_large': 'That file is larger than {size} MB.',
  'cookbook.intake.refuse_unsupported': 'Choose a PDF file.',
  'cookbook.intake.refuse_invalid': 'Choose one PDF file.',
  'cookbook.intake.processing': 'Reading the text on this computer…',
  'cookbook.intake.reason_no_text':
    'Needs attention: no text could be read from this PDF. Scanned pages are read only on Apple silicon Macs with macOS 13 or later.',
  'cookbook.intake.reason_cut_short':
    'This document is very long, so part of it was not read. Split it into smaller files to add the rest.',
  'cookbook.intake.reason_some_pages':
    'Some pages have no text that could be read. Scanned pages are read only on Apple silicon Macs with macOS 13 or later.',
  'cookbook.intake.reason_failed':
    'Needs attention: this document could not be read.',
  'cookbook.intake.back': 'All documents',
  'cookbook.intake.document': 'Document',
  'cookbook.intake.pick_help': 'Choose a PDF file from this computer.',
  'cookbook.intake.add': 'Add document',
  'cookbook.intake.drop_help': 'Or drop it here.',
  'cookbook.intake.adding': 'Adding your document…',
  'cookbook.intake.add_failed':
    'Your document may not have been added. Check the list below, then try again.',
  'cookbook.intake.search': 'Search by file name',
  'cookbook.intake.search_none': 'No document has “{query}” in its name.',
  'cookbook.intake.search_partial':
    'Only the documents shown so far are searched. Show more to search older ones.',
  'cookbook.intake.list': 'Your documents',
  'cookbook.intake.loading': 'Loading your documents…',
  'cookbook.intake.load_failed': 'Your documents could not be loaded.',
  'cookbook.intake.retry': 'Try again',
  'cookbook.intake.empty': 'No documents yet',
  'cookbook.intake.empty_help':
    'Add a PDF, such as a bill or a letter, and its text appears here.',
  'cookbook.intake.more': 'Show more',
  'cookbook.intake.open': 'Open',
  'cookbook.intake.unnamed': 'Document {id}',
  'cookbook.intake.state_unresolved': 'Ready to read',
  'cookbook.intake.state_failed': 'Needs attention',
  'cookbook.intake.state_closed': 'Closed',
  'cookbook.intake.close': 'Close this document',
  'cookbook.intake.close_note': 'Note (optional)',
  'cookbook.intake.original': 'Your file',
  'cookbook.intake.text': 'Text in this document',
  'cookbook.approvals.title': 'Actions to approve',
  'cookbook.approvals.intro':
    'Changes the assistant or a connected tool wants to make. Nothing here happens until you approve it.',
  'cookbook.approvals.list_label': 'Waiting for your approval',
  'cookbook.approvals.empty': 'Nothing to approve',
  'cookbook.approvals.empty_hint':
    'When the assistant or a connected tool asks to make a change that needs your OK, it waits here.',
  'cookbook.approvals.unavailable':
    'Approvals could not be loaded. Try again in a moment.',
  'cookbook.approvals.asked_by': 'Asked by',
  'cookbook.approvals.requester_assistant': 'Your assistant',
  'cookbook.approvals.requester_client': '{name} (connected AI)',
  'cookbook.approvals.requester_tool': 'A connected tool',
  'cookbook.approvals.action': 'Action',
  'cookbook.approvals.details': 'Details',
  'cookbook.approvals.no_details': 'No further details.',
  'cookbook.approvals.if_approved': 'If you approve, this runs once, as you.',
  'cookbook.approvals.risky': 'It can remove or turn off parts of your app.',
  'cookbook.approvals.if_rejected':
    'If you reject, it is cancelled and nothing changes.',
  'cookbook.approvals.approve': 'Approve',
  'cookbook.approvals.reject': 'Reject',
  'cookbook.approvals.working': 'Working…',
  'cookbook.approvals.approved_done': 'Approved and done.',
  'cookbook.approvals.approved_failed':
    'Approved, but it could not be completed. Check your app.',
  'cookbook.approvals.rejected_done': 'Rejected. Nothing changed.',
  'cookbook.approvals.stale':
    'This request changed or was already decided. The list is up to date now.',
  'cookbook.approvals.send_failed':
    'Your decision could not be sent. Nothing was changed. Try again.',
});
