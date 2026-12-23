/** Localizes only system feedback, never message bodies or source-owned choice labels. */
import { AssistantTurnStreamError } from '../assistant-turn-events.js';
import { stockHttpFailureStatus } from './components/assistant/assistant-http-client.js';
import { L } from './strings.js';

type Translate = (
  key: string,
  variables?: Record<string, string | number>,
) => string;
export type OwnedFeedback =
  | string
  | { key: string; variables?: Record<string, string | number> };

export function stockHttpFailureFeedback(
  error: unknown,
): OwnedFeedback | undefined {
  const status = stockHttpFailureStatus(error);
  if (status !== undefined) {
    return {
      key: L['chat.route_feedback.request_failed_status'],
      variables: { status },
    };
  }
}

export function failureFeedback(
  error: unknown,
  fallbackKey: string,
): OwnedFeedback {
  return error instanceof Error ? error.message : { key: fallbackKey };
}

export function ownedFeedbackText(
  feedback: OwnedFeedback,
  t: Translate,
): string {
  return typeof feedback === 'string'
    ? feedback
    : t(feedback.key, feedback.variables);
}

const feedbackKeys: Record<string, string> = {
  'Sending…': 'chat.feedback.sending',
  Done: 'chat.feedback.done',
  Stopped: 'chat.feedback.stopped',
  Paused: 'chat.feedback.paused',
  'Waiting for your OK…': 'chat.feedback.waiting_for_your_ok',
  'Working on it…': 'chat.feedback.working_on_it',
  'Making the change…': 'chat.feedback.making_the_change',
  'Getting a change ready…': 'chat.feedback.getting_a_change_ready',
  'Pick one of the options': 'chat.feedback.pick_one_of_the_options',
  'Checked the app structure': 'chat.feedback.checked_the_app_structure',
  'Checked app history': 'chat.feedback.checked_app_history',
  'Checked pending approvals': 'chat.feedback.checked_pending_approvals',
  'Checked records': 'chat.feedback.checked_records',
  'Completed this action': 'chat.feedback.completed_this_action',
  'Could not complete this action':
    'chat.feedback.could_not_complete_this_action',
  'Nothing came back. Try again.': 'chat.feedback.nothing_came_back_try_again',
  'This is no longer on the page.':
    'chat.feedback.this_is_no_longer_on_the_page',
  'Making options…': 'chat.feedback.making_options',
  'Pick one': 'chat.feedback.pick_one',
  'Use this': 'chat.feedback.use_this',
  Cancel: 'chat.feedback.cancel',
  Conversation: 'chat.feedback.conversation',
  'New conversation': 'chat.feedback.new_conversation',
  'Thinking\u2026': L['chat.feedback.thinking_2'],
  'Working on this action': L['chat.feedback.working_on_this_action'],
  'Looked for useful lists': L['chat.feedback.looked_for_useful_lists'],
  'Checked how a list works': L['chat.feedback.checked_how_a_list_works'],
  'The assistant session is no longer active.':
    L['chat.route_feedback.the_assistant_session_is_no_longer_active'],
  'The assistant ran into a problem. Please try again.':
    L['chat.route_feedback.the_assistant_ran_into_a_problem_please_try_again'],
  'The assistant is unavailable: AI usage tracking is turned off.':
    L[
      'chat.route_feedback.the_assistant_is_unavailable_ai_usage_tracking_is_turned_off'
    ],
  'This step expired or was already answered. Ask again to continue.':
    L[
      'chat.route_feedback.this_step_expired_or_was_already_answered_ask_again_to_continue'
    ],
  'This step could not be resumed right now. Try again in a minute.':
    L[
      'chat.route_feedback.this_step_could_not_be_resumed_right_now_try_again_in_a_minute'
    ],
  'Owner approval is unavailable.':
    L['chat.route_feedback.owner_approval_is_unavailable'],
  'This change needs a workflow run, and chat cannot start one here. Turn on handing changes to a workflow run in the assistant settings, then ask again.':
    L[
      'chat.route_feedback.this_change_needs_a_workflow_run_and_chat_cannot_start_one_here_turn_on_han'
    ],
  'The assistant request failed.':
    L['chat.route_feedback.the_assistant_request_failed'],
  'Your account has no profile, so it cannot use the assistant.':
    L[
      'chat.route_feedback.your_account_has_no_profile_so_it_cannot_use_the_assistant'
    ],
  'Select an organization to use the assistant.':
    L['chat.route_feedback.select_an_organization_to_use_the_assistant'],
  'Conversation not found.': L['chat.route_feedback.conversation_not_found'],
  'The request is too large.':
    L['chat.route_feedback.the_request_is_too_large'],
  'That message is too long for the AI on this computer. Send a shorter one, or choose another AI in Settings.':
    L['chat.route_feedback.local_ai_message_too_long'],
  'This conversation is now too long for the AI on this computer. Start a new conversation, or choose another AI in Settings.':
    L['chat.route_feedback.local_ai_conversation_too_long'],
  "The AI on this computer isn't answering. Open the app that runs it, such as Ollama, and try again, or choose another AI in Settings.":
    L['chat.route_feedback.local_ai_not_answering'],
  'This version of Ollama is too old to use here. Update Ollama to 0.40.22 or newer, then try again.':
    L['chat.route_feedback.local_ollama_outdated'],
  "This Mac's built-in AI can't make changes in the app for you. Choose another AI in Settings to do that.":
    L['chat.route_feedback.built_in_ai_no_changes'],
  "This Mac's built-in AI is turned off. Turn on Apple Intelligence in System Settings, or choose another AI in Settings.":
    L['chat.route_feedback.built_in_ai_off'],
  'This Mac is still getting its built-in AI ready. Try again later, or choose another AI in Settings.':
    L['chat.route_feedback.built_in_ai_preparing'],
  "This Mac's built-in AI isn't available right now. Try again, or choose another AI in Settings.":
    L['chat.route_feedback.built_in_ai_unavailable'],
  "That message is too long for this Mac's built-in AI. Send a shorter one, or choose another AI in Settings.":
    L['chat.route_feedback.built_in_ai_message_too_long'],
  "This conversation is now too long for this Mac's built-in AI. Start a new conversation, or choose another AI in Settings.":
    L['chat.route_feedback.built_in_ai_conversation_too_long'],
  "This Mac's built-in AI can't answer that. Ask another way, or choose another AI in Settings.":
    L['chat.route_feedback.built_in_ai_refused'],
  "This Mac's built-in AI didn't finish its answer. Try again in a moment.":
    L['chat.route_feedback.built_in_ai_busy'],
  'The model is invalid.': L['chat.route_feedback.the_model_is_invalid'],
  'That model is not available.':
    L['chat.route_feedback.that_model_is_not_available'],
  'The assistant is unavailable right now. Please try again later.':
    L[
      'chat.route_feedback.the_assistant_is_unavailable_right_now_please_try_again_later'
    ],
  'Working on your request': L['chat.route_feedback.working_on_your_request'],
  'Could not complete this request':
    L['chat.route_feedback.could_not_complete_this_request'],
  'Could not complete this request.':
    L['chat.route_feedback.could_not_complete_this_request'],
  'The assistant could not answer this message. Send it again.':
    L[
      'chat.route_feedback.the_assistant_could_not_answer_this_message_send_it_again'
    ],
  'The message is empty.': L['chat.route_feedback.the_message_is_empty'],
  'This assistant does not accept attachments.':
    L['chat.route_feedback.this_assistant_does_not_accept_attachments'],
  'The pass input is empty.': L['chat.route_feedback.the_pass_input_is_empty'],
  'An attachment could not be found.':
    L['chat.route_feedback.an_attachment_could_not_be_found'],
  'The upload could not be read.':
    L['chat.route_feedback.the_upload_could_not_be_read'],
  'The file is too large.': L['chat.route_feedback.the_file_is_too_large'],
  'This assistant has no actions.':
    L['chat.route_feedback.this_assistant_has_no_actions'],
  'The change may or may not have been applied. Check again.':
    L[
      'chat.route_feedback.the_change_may_or_may_not_have_been_applied_check_again'
    ],
  'Choose approve or deny.': L['chat.route_feedback.choose_approve_or_deny'],
  'The owner denied this tool call. It did not run.':
    L['chat.route_feedback.the_owner_denied_this_tool_call_it_did_not_run'],
  'The approved tool is no longer offered.':
    L['chat.route_feedback.the_approved_tool_is_no_longer_offered'],
  'The approved tool could not run.':
    L['chat.route_feedback.the_approved_tool_could_not_run'],
  'Not found.': L['chat.route_feedback.not_found'],
  'Method not allowed.': L['chat.route_feedback.method_not_allowed'],
  'Invalid request origin.': L['chat.route_feedback.invalid_request_origin'],
  'Sign in to use the assistant.':
    L['chat.route_feedback.sign_in_to_use_the_assistant'],
  'Your session cannot use the assistant.':
    L['chat.route_feedback.your_session_cannot_use_the_assistant'],
  'Saved helper is unavailable.':
    L['chat.route_feedback.saved_helper_is_unavailable'],
  'Happy does not accept an asset payload.': L['chat.helper.bad_happy_payload'],
  'Happy requires a trusted GSAP runtime.': L['chat.helper.bad_happy_runtime'],
  'Photographic helper requires a validated rig and image.':
    L['chat.helper.bad_photo_payload'],
};
export function feedbackText(
  text: string | AssistantTurnStreamError | null | undefined,
  t: Translate,
): string {
  if (text instanceof AssistantTurnStreamError)
    return text.messageKey ? t(text.messageKey) : text.message;
  if (!text) return '';
  const request = /^The assistant request failed \((\d+)\)\.$/.exec(text);
  if (request)
    return t(L['chat.route_feedback.request_failed_status'], {
      status: request[1],
    });
  const key = feedbackKeys[text];
  if (key) return t(key);
  const step = /^Thinking this through · (.*?) \((\d+)\/(\d+)\)(.*)$/.exec(
    text,
  );
  if (step)
    return t(L['chat.feedback.thinking'], {
      name: step[1],
      index: step[2],
      count: step[3],
      note: step[4],
    });
  if (text.startsWith('AssistantDock:'))
    return t(L['chat.feedback.action_error']);

  const operation =
    /^(Adding|Updating|Deleting|Looking up|Working on|Added|Updated|Deleted|Looked up|Completed) (.+)$/.exec(
      text,
    );
  if (operation) {
    const operations: Record<string, string> = {
      Adding: 'chat.feedback.adding',
      Updating: 'chat.feedback.updating',
      Deleting: 'chat.feedback.deleting',
      'Looking up': 'chat.feedback.looking_up',
      'Working on': 'chat.feedback.working_on',
      Added: 'chat.feedback.added',
      Updated: 'chat.feedback.updated',
      Deleted: 'chat.feedback.deleted',
      'Looked up': 'chat.feedback.looked_up',
      Completed: 'chat.feedback.completed',
    };
    return t(operations[operation[1]], { name: operation[2] });
  }
  return text;
}
