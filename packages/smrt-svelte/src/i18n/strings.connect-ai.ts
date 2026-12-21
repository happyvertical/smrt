import { defineMessages } from '@happyvertical/smrt-ui/i18n';

export const M = defineMessages({
  'ui.connect_ai.simple_chatgpt': 'Continue with ChatGPT',
  'ui.connect_ai.simple_account': 'Sign in',
  'ui.connect_ai.simple_local': 'On this computer',
  'ui.connect_ai.managed_title': 'Download a local model',
  'ui.connect_ai.managed_checking': 'Checking local model availability…',
  'ui.connect_ai.managed_desktop_required':
    'Managed downloads require the desktop app.',
  'ui.connect_ai.managed_qualification_required':
    'Not available on this computer yet.',
  'ui.connect_ai.managed_unavailable':
    'A managed model is unavailable on this device. You can choose another AI or skip this step.',
  'ui.connect_ai.managed_planned':
    '{model} ({size}) is planned and is not available to download yet.',
  'ui.connect_ai.managed_privacy':
    'The download retrieves model files. Workbook contents and prompts stay on this device when you use the local model.',
  'ui.connect_ai.managed_license': 'License: {license}.',
  'ui.connect_ai.managed_terms': 'Read license terms',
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
  'ui.connect_ai.group_key': 'Your own key',
  'ui.connect_ai.chatgpt_card_note':
    'Uses your own ChatGPT plan. Your requests are sent to OpenAI.',
  'ui.connect_ai.key_card_note':
    'Use a key from an AI provider you pay yourself. Your requests are sent to that provider.',
  'ui.connect_ai.local_server_note':
    'Running at {address}. Stays on this computer.',
  'ui.connect_ai.managed_stays_local':
    'Runs on this computer. Your data stays here.',
  'ui.connect_ai.managed_open': 'Set up local model',
  'ui.connect_ai.managed_models': 'Models',
  'ui.connect_ai.managed_pack_count': 'Choose from {count} models.',
  'ui.connect_ai.managed_fits':
    'Runs on this computer: needs {memory} of memory (you have {total}) and {disk} of disk space ({free} free).',
  'ui.connect_ai.managed_reason_memory':
    'Too large for this computer: needs about {memory} of memory; it has {total}.',
  'ui.connect_ai.managed_fit_comfortable':
    'Fits comfortably: needs about {memory} of memory (this computer has {total}) and {disk} of disk space ({free} free).',
  'ui.connect_ai.managed_fit_tight':
    'Will be tight: needs about {memory} of memory and this computer has {total}. Other apps may slow down while it runs.',
  'ui.connect_ai.managed_fit_verified': 'Tested on this kind of computer.',
  'ui.connect_ai.managed_runtime_license':
    'Also downloads {runtime} ({size}) to run it. License: {license}.',
  'ui.connect_ai.managed_runtime_terms': 'Read runtime license terms',
  'ui.connect_ai.managed_accept_both':
    'I accept the model and runtime licenses',
  'ui.connect_ai.managed_runtime_downloading':
    'Downloading the local model runtime first.',
  'ui.connect_ai.managed_reason_disk':
    'Needs {disk} of free disk space; {free} is free.',
  'ui.connect_ai.managed_reason_platform':
    "This computer's hardware or system is not supported.",
  'ui.connect_ai.managed_reason_unavailable':
    'Not available on this computer right now.',
  'ui.connect_ai.managed_reason_memory_busy':
    'Not enough free memory right now. Close some apps, then check again.',
  'ui.connect_ai.managed_reason_memory_unreadable':
    "Could not check this computer's free memory. Check again in a moment.",
  'ui.connect_ai.managed_reason_runtime':
    'The local model runtime is missing or could not be verified.',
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
  'ui.connect_ai.simple_connected_to': 'Connected to {tool}',
  'ui.connect_ai.simple_change': 'Change',
  'ui.connect_ai.compact_use': 'Use {tool}',
  'ui.connect_ai.compact_signed_in_as': 'Signed in as {account}.',
  'ui.connect_ai.compact_finish': 'Finish signing in in your browser.',
  'ui.connect_ai.compact_description':
    'Use your own ChatGPT plan. A preview for open source apps.',
  'ui.connect_ai.compact_install': 'How to install',
  'ui.connect_ai.tool_host_policy':
    'This Codex version cannot start the app tool host. Update Codex, then check again.',
  'ui.connect_ai.unusable': 'Installed, but not usable in this app.',
  'ui.connect_ai.cli_unavailable':
    '{tool} is unavailable in this app. Choose another AI to continue.',
  'ui.connect_ai.working_directory':
    'The local AI needs a writable temporary directory. Check the app permissions, then retry.',
  'ui.connect_ai.runtime_unavailable':
    'The local AI cannot start in this app. Check its executable and Node installation, then retry.',
  'ui.connect_ai.cli_invocation':
    'The local AI does not accept the required secure options. Update the CLI, then retry.',
  'ui.connect_ai.title': 'Connect AI',
  'ui.connect_ai.compact_loading':
    'Looking for the AI you can use on this computer…',
  'ui.connect_ai.model': 'Model',
  'ui.connect_ai.compact_sign_out': 'Sign out',
  'ui.connect_ai.compact_api_saved':
    "An API key (saved here, or found in this computer's settings).",
  'ui.connect_ai.compact_api_available': 'You also have an API key available.',
  'ui.connect_ai.compact_legal_before':
    "Claude Code runs the app you already have installed, signed in the way its maker requires. Sign in with ChatGPT uses OpenAI's own sign-in page, a",
  'ui.connect_ai.compact_preview': 'preview for open source apps',
  'ui.connect_ai.compact_legal_after':
    '. Either bills your own account, and this app never sees your password.',
  'ui.connect_ai.compact_advanced':
    'Advanced: use an API key or another provider',
  'ui.connect_ai.compact_install_context': 'for {tool} (opens in a new tab)',
  'ui.connect_ai.loading': 'Checking the AI available on this computer…',
  'ui.connect_ai.options': 'Your AI',
  'ui.connect_ai.missing': 'Not installed on this computer.',
  'ui.connect_ai.signed_out': 'Installed, not signed in.',
  'ui.connect_ai.signed_in': 'Ready in this app.',
  'ui.connect_ai.ready_version': 'Ready in this app, version {version}.',
  'ui.connect_ai.unknown': 'Installed, but it did not answer.',
  'ui.connect_ai.install': 'How to install {tool}',
  'ui.connect_ai.use': 'Use my {tool}',
  'ui.connect_ai.sign_in': 'Sign in with {tool}',
  'ui.connect_ai.waiting': 'Waiting for sign-in…',
  'ui.connect_ai.in_use': 'In use',
  'ui.connect_ai.retry': 'Check again',
  'ui.connect_ai.api': 'API key',
  'ui.connect_ai.ollama_saved': 'Ollama is configured on this computer.',
  'ui.connect_ai.use_ollama': 'Use Ollama',
  'ui.connect_ai.api_saved': 'An API key is configured.',
  'ui.connect_ai.api_missing': 'Save a key in AI settings.',
  'ui.connect_ai.save_key': 'Save an API key',
  'ui.connect_ai.use_key': 'Use my API key',
  'ui.connect_ai.recommended_model': 'Recommended model',
  'ui.connect_ai.chatgpt': 'ChatGPT',
  'ui.connect_ai.claude': 'Claude Code',
  'ui.connect_ai.codex': 'Codex',
  'ui.connect_ai.chatgpt_recommended':
    'Recommended for using your OpenAI plan: sign in with ChatGPT.',
  'ui.connect_ai.codex_description':
    'An alternative if you already use the Codex CLI.',
  'ui.connect_ai.chatgpt_description':
    'Use your own ChatGPT plan. A preview for local open source apps.',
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
  'ui.connect_ai.not_ready': 'Nothing connected yet.',
  'ui.connect_ai.legal':
    'Claude Code and Codex use your own installed CLI and its vendor sign-in, billed to your account. In-app Claude subscription login is not offered; this app does not collect or proxy CLI credentials.',
  'ui.connect_ai.preview':
    'Sign in with ChatGPT uses OpenAI’s own sign-in page. Preview limitations apply.',
});
