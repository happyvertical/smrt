import { defineMessages } from '@happyvertical/smrt-ui/i18n';

export const M = defineMessages({
  'ui.connect_ai.simple_chatgpt': 'Continue with ChatGPT',
  'ui.connect_ai.managed_title': 'Download a local model',
  'ui.connect_ai.managed_checking': 'Checking local model availability…',
  'ui.connect_ai.managed_desktop_required':
    'Open the desktop app to download a model.',
  'ui.connect_ai.managed_qualification_required':
    'Not available on this computer yet.',
  'ui.connect_ai.managed_unavailable':
    'No model can be downloaded on this computer right now. You can choose another AI.',
  'ui.connect_ai.managed_planned':
    '{model} ({size}) is planned and is not available to download yet.',
  'ui.connect_ai.managed_license': 'License for the model: {license}.',
  'ui.connect_ai.managed_accept': 'I accept the model license',
  'ui.connect_ai.managed_download': 'Download model',
  'ui.connect_ai.managed_retry': 'Retry download',
  'ui.connect_ai.managed_downloading':
    'Downloading model files. The app verifies them before the model is ready.',
  'ui.connect_ai.managed_progress': 'Model download progress',
  'ui.connect_ai.managed_bytes': '{downloaded} of {total} downloaded',
  'ui.connect_ai.managed_cancel': 'Cancel download',
  'ui.connect_ai.managed_cancelled': 'Download cancelled.',
  'ui.connect_ai.managed_failed':
    'The download or verification failed. You can retry the download.',
  'ui.connect_ai.managed_disk':
    'There is not enough disk space for this model. Free space, then check again.',
  'ui.connect_ai.managed_ready':
    'Download verified. The model is ready to use.',
  'ui.connect_ai.managed_use': 'Use this local model',
  'ui.connect_ai.managed_connected': 'Local model connected.',
  'ui.connect_ai.managed_read_failed':
    'Could not check the local model. Try again.',
  'ui.connect_ai.managed_action_failed':
    'Could not complete the local model action. Check its current status and try again.',
  'ui.connect_ai.chatgpt_card_note':
    'Uses your own ChatGPT plan. What you ask, and the app data needed to answer, leaves this computer and goes to OpenAI.',
  'ui.connect_ai.key_card_note':
    'Use a key from an AI company you pay yourself. What you ask, and the app data needed to answer, leaves this computer and goes to that company.',
  'ui.connect_ai.local_server_note': 'Running at {address}.',
  'ui.connect_ai.managed_stays_local':
    'Runs on this computer. Your data stays here.',
  'ui.connect_ai.managed_download_size': 'Download: {download}.',
  'ui.connect_ai.managed_space': 'Download: {download}. You have {free} free.',
  'ui.connect_ai.managed_space_unpacked':
    'Download: {download}. Needs {disk} of free space; you have {free}.',
  'ui.connect_ai.managed_smaller': 'Smaller model',
  'ui.connect_ai.managed_larger': 'Larger model',
  'ui.connect_ai.managed_contents': 'This downloads the model files.',
  'ui.connect_ai.managed_contents_runtime':
    'This downloads the model and the program that runs it, {runtime} ({size}). The download size includes both.',
  'ui.connect_ai.managed_read_license': 'Read the {license} license',
  'ui.connect_ai.managed_read_page': 'Open the page that states the license',
  'ui.connect_ai.managed_models': 'Models',
  'ui.connect_ai.managed_fits':
    'Runs on this computer: needs {memory} of memory; it has {total}.',
  'ui.connect_ai.managed_reason_memory':
    'Too large for this computer: needs about {memory} of memory; it has {total}.',
  'ui.connect_ai.managed_fit_comfortable':
    'Fits comfortably: needs about {memory} of memory; this computer has {total}.',
  'ui.connect_ai.managed_fit_tight':
    'Will be tight: needs about {memory} of memory; this computer has {total}. Other apps may slow down while it runs.',
  'ui.connect_ai.managed_grade_strong':
    'Graded Strong: makes changes like an online AI.',
  'ui.connect_ai.managed_grade_good':
    'Graded Good: adds and edits records itself, and asks before anything bigger.',
  'ui.connect_ai.managed_grade_basic':
    'Graded Basic: can do everything, and asks before each change.',
  'ui.connect_ai.managed_grade_none':
    'Not graded yet: can do everything, and asks before each change.',
  'ui.connect_ai.managed_fit_verified': 'Tested on this kind of computer.',
  'ui.connect_ai.managed_runtime_license': 'License for {runtime}: {license}.',
  'ui.connect_ai.managed_accept_both': 'I accept both licenses',
  'ui.connect_ai.managed_runtime_downloading':
    'Downloading the software that runs the model first.',
  'ui.connect_ai.managed_reason_platform':
    "This computer's hardware or system is not supported.",
  'ui.connect_ai.managed_reason_unavailable':
    'Not available on this computer right now.',
  'ui.connect_ai.managed_reason_memory_busy':
    'Not enough free memory right now. Close some apps, then check again.',
  'ui.connect_ai.managed_reason_memory_unreadable':
    "Could not check this computer's free memory. Check again in a moment.",
  'ui.connect_ai.managed_reason_runtime':
    'The software that runs the model is missing or could not be verified.',
  'ui.connect_ai.managed_none_fit': 'No model fits this computer right now.',
  'ui.connect_ai.managed_none_usable':
    'No local model can run on this computer right now.',
  'ui.connect_ai.managed_verifying':
    'Checking the downloaded files. This can take a minute.',
  'ui.connect_ai.managed_verify_progress': 'Model verification progress',
  'ui.connect_ai.managed_interrupted':
    'The download was interrupted. Resume to continue where it stopped.',
  'ui.connect_ai.managed_resume': 'Resume download',
  'ui.connect_ai.managed_busy':
    'Another model is already downloading. Wait for it to finish or cancel it, then try again.',
  'ui.connect_ai.managed_other_downloading':
    'Another model is downloading. Wait for it to finish or cancel it first.',
  'ui.connect_ai.managed_badge_unavailable': 'Not available',
  'ui.connect_ai.simple_use_key': 'Use an API key',
  'ui.connect_ai.simple_using': 'Using {server}.',
  'ui.connect_ai.simple_connected': 'Connected',
  'ui.connect_ai.simple_change': 'Change',
  'ui.connect_ai.compact_use': 'Use {tool}',
  'ui.connect_ai.compact_signed_in_as': 'Signed in as {account}.',
  'ui.connect_ai.compact_finish': 'Finish signing in in your browser.',
  'ui.connect_ai.compact_description':
    'Use your own ChatGPT plan. A preview for open source apps.',
  'ui.connect_ai.compact_install': 'How to install',
  'ui.connect_ai.tool_host_policy':
    'This version of Codex does not work with this app. Update Codex, then check again.',
  'ui.connect_ai.unusable': 'Installed, but not usable in this app.',
  'ui.connect_ai.cli_unavailable':
    '{tool} is unavailable in this app. Choose another AI to continue.',
  'ui.connect_ai.working_directory':
    'This tool needs a temporary folder it can write to. Check the app permissions, then check again.',
  'ui.connect_ai.runtime_unavailable':
    'This tool cannot start in this app. Check that it and Node are installed, then check again.',
  'ui.connect_ai.cli_invocation':
    'This version of the tool does not support the safety options this app needs. Update it, then check again.',
  'ui.connect_ai.back': 'Back',
  'ui.connect_ai.something_else': 'Or use something else:',
  'ui.connect_ai.choice_builtin': 'Use the AI built into this Mac',
  'ui.connect_ai.choice_builtin_line':
    'Good for short questions. What you ask stays on this Mac.',
  'ui.connect_ai.choice_chatgpt_line': 'Use the ChatGPT plan you already have.',
  'ui.connect_ai.choice_local': 'Run a model on this computer',
  'ui.connect_ai.choice_local_line':
    'Download one and keep what you ask on this computer.',
  'ui.connect_ai.choice_local_found':
    'Found {servers}. What you ask stays on this computer.',
  'ui.connect_ai.choice_local_downloading': 'A model is downloading.',
  'ui.connect_ai.choice_local_setup':
    'Use {server}, a separate free app. What you ask stays on this computer.',
  'ui.connect_ai.local_setup':
    'This app cannot download a model for this computer. It can use one that runs in {server}, a separate free app.',
  'ui.connect_ai.local_setup_steps':
    'Install {server}, download a model in it and keep it open. Then come back here and check again.',
  'ui.connect_ai.local_setup_get': 'Get {server}',
  'ui.connect_ai.choice_key': 'I have an API key',
  'ui.connect_ai.choice_key_line':
    'Use an account you pay for with an AI company.',
  'ui.connect_ai.choice_tools': 'Use {tools} instead',
  'ui.connect_ai.builtin_name': "This Mac's built-in AI",
  'ui.connect_ai.builtin_note':
    'It comes with macOS, so there is nothing to download. What you ask stays on this Mac.',
  'ui.connect_ai.key_service': 'Whose key is it?',
  'ui.connect_ai.key_choose': 'Choose a service',
  'ui.connect_ai.key_other': 'Other (OpenAI-compatible)',
  'ui.connect_ai.key_stored':
    'This app stores your key and sends it only to this service.',
  'ui.connect_ai.key_address': 'Service address (URL)',
  'ui.connect_ai.key_address_needed':
    'Open More options and enter the address of your service.',
  'ui.connect_ai.key_denied': 'You cannot change this setting.',
  'ui.connect_ai.key_service_needed': 'Choose whose key it is.',
  'ui.connect_ai.key_needed':
    'Enter an API key for this service. The one saved now belongs to another service.',
  'ui.connect_ai.key_address_invalid':
    'Check the service address. It looks like https://example.com/v1. Then enter your key again.',
  'ui.connect_ai.key_address_insecure':
    'The service address must start with https://, so nobody can read your key on the way. Correct it, then enter your key again.',
  'ui.connect_ai.key_model_needed':
    'This service needs a model. Enter its name, then enter your key again.',
  'ui.connect_ai.key_model_invalid':
    'Check the model name. It has no spaces. Then enter your key again.',
  'ui.connect_ai.key_model_unlisted':
    'This service did not list its models. Enter the name of one, then enter your key again.',
  'ui.connect_ai.key_refused':
    'This service did not accept your key, so nothing has changed. Check the key, then enter it again.',
  'ui.connect_ai.key_model_title': 'Choose a model',
  'ui.connect_ai.key_model_note':
    'These are the models this service offers. Your key is saved when you choose one. You can choose another later.',
  'ui.connect_ai.key_model_label': 'Which model should answer?',
  'ui.connect_ai.key_model_use': 'Use this model',
  'ui.connect_ai.key_model_back': 'Back to your key',
  'ui.connect_ai.key_not_saved':
    'Your key was not saved, and nothing has changed. Enter it again to try once more.',
  'ui.connect_ai.key_no_answer':
    'The app did not answer, so your key may not be saved. Check your connection, then enter it again.',
  'ui.connect_ai.key_not_ready':
    'Your key was saved, but this AI is not ready. Check the service, address and model.',
  'ui.connect_ai.builtin_limits':
    "It's good for short questions. It can't see or change anything in this app for you, and it can't work with long documents.",
  'ui.connect_ai.builtin_use': "Use this Mac's AI",
  'ui.connect_ai.builtin_off':
    "To use this Mac's built-in AI, turn on Apple Intelligence in System Settings.",
  'ui.connect_ai.builtin_preparing':
    "To use this Mac's built-in AI, wait for Apple Intelligence to finish getting ready in System Settings.",
  'ui.connect_ai.builtin_lost':
    "You chose this Mac's built-in AI, but it isn't available right now.",
  'ui.connect_ai.local_name': 'A model on this computer',
  'ui.connect_ai.key_name': 'Your API key',
  'ui.connect_ai.servers_title': 'Already running on this computer',
  'ui.connect_ai.tools_title': 'Use a tool you already have',
  'ui.connect_ai.tools_note':
    'Installed on this computer. What you ask, and the app data needed to answer, leaves this computer and goes to the company that makes the tool.',
  'ui.connect_ai.title': 'Connect AI',
  'ui.connect_ai.compact_loading':
    'Looking for the AI you can use on this computer…',
  'ui.connect_ai.model': 'Model',
  'ui.connect_ai.compact_legal_before':
    "You sign in on OpenAI's own page, so this app never sees your password. Signing in this way is a",
  'ui.connect_ai.compact_preview': 'preview for open source apps',
  'ui.connect_ai.compact_legal_after': ', on your own OpenAI account.',
  'ui.connect_ai.compact_advanced': 'All AI settings',
  'ui.connect_ai.compact_install_context': 'for {tool} (opens in a new tab)',
  'ui.connect_ai.options': 'Your AI',
  'ui.connect_ai.missing': 'Not installed on this computer.',
  'ui.connect_ai.signed_out': 'Installed, not signed in.',
  'ui.connect_ai.signed_in': 'Ready in this app.',
  'ui.connect_ai.ready_version': 'Ready in this app, version {version}.',
  'ui.connect_ai.unknown': 'Installed, but it did not answer.',
  'ui.connect_ai.use': 'Use my {tool}',
  'ui.connect_ai.sign_in': 'Sign in with {tool}',
  'ui.connect_ai.waiting': 'Waiting for sign-in…',
  'ui.connect_ai.in_use': 'In use',
  'ui.connect_ai.stop': 'Stop using this',
  'ui.connect_ai.stopped':
    'The assistant is off. Choose an AI to turn it back on.',
  'ui.connect_ai.stop_builtin':
    'Turns the assistant off until you choose an AI. Nothing is removed from your Mac.',
  'ui.connect_ai.stop_chatgpt':
    'Turns the assistant off until you choose an AI. You stay signed in to ChatGPT.',
  'ui.connect_ai.stop_local':
    'Turns the assistant off until you choose an AI. Downloaded models and other apps on this computer stay as they are.',
  'ui.connect_ai.stop_key':
    'Turns the assistant off until you choose an AI. Your saved key stays.',
  'ui.connect_ai.stop_tools':
    'Turns the assistant off until you choose an AI. The tool stays installed and signed in.',
  'ui.connect_ai.retry': 'Check again',
  'ui.connect_ai.api': 'API key',
  'ui.connect_ai.ollama_saved': 'Ollama is configured on this computer.',
  'ui.connect_ai.api_saved': 'An API key is configured.',
  'ui.connect_ai.save_key': 'Save an API key',
  'ui.connect_ai.use_key': 'Use my API key',
  'ui.connect_ai.recommended_model': 'Recommended model',
  'ui.connect_ai.chatgpt': 'ChatGPT',
  'ui.connect_ai.claude': 'Claude Code',
  'ui.connect_ai.codex': 'Codex',
  'ui.connect_ai.chatgpt_signed_in': 'Signed in.',
  'ui.connect_ai.sign_out': 'Sign out of ChatGPT',
  'ui.connect_ai.expiry': 'This sign-in link expires in ten minutes.',
  'ui.connect_ai.cancel_sign_in': 'Cancel sign-in',
  'ui.connect_ai.cancel_unavailable':
    'This version cannot cancel sign-in yet. Close the sign-in page and let the link expire, or finish signing in.',
  'ui.connect_ai.open_sign_in': 'Open the ChatGPT sign-in page',
  'ui.connect_ai.new_tab': '(opens in a new tab)',
  'ui.connect_ai.error':
    'Could not connect AI. Check your connection and try again.',
  'ui.connect_ai.sign_in_error': 'Sign-in did not finish. Try again.',
  'ui.connect_ai.ready': 'The assistant is ready.',
  'ui.connect_ai.legal':
    "You sign in the way the tool's maker requires, on your own account. This app never sees your password.",
});
