import { defineMessages } from '@happyvertical/smrt-ui/i18n';

/** The backup and phone access panels. */
export const M = defineMessages({
  'ui.backup.where_title': 'Where and when',
  'ui.backup.target': 'Back up to',
  'ui.backup.target_none': 'Nowhere',
  'ui.backup.target_folder': 'A folder',
  'ui.backup.target_vault': 'Vault',
  'ui.backup.folder': 'Folder',
  'ui.backup.folder_help':
    'The full path of a folder on another drive, or one that a sync program such as Google Drive keeps in the cloud. Backups are encrypted before they are written.',
  'ui.backup.schedule': 'How often',
  'ui.backup.schedule_daily': 'Every day',
  'ui.backup.schedule_weekly': 'Every week',
  'ui.backup.schedule_off': 'Only when I ask',
  'ui.backup.save': 'Save',
  'ui.backup.saved': 'Saved.',
  'ui.backup.code_title': 'Recovery code',
  'ui.backup.code_why':
    'The recovery code opens your backups on another computer. Without it nobody can open them there, and it cannot be shown again. Keep it on paper or in a password manager, not on this computer.',
  'ui.backup.code_create': 'Create a recovery code',
  'ui.backup.code_new': 'Create another code',
  'ui.backup.code_shown':
    'Your recovery code. This is the only time it is shown:',
  'ui.backup.code_type': 'Type the code to confirm that you kept it',
  'ui.backup.code_enter_why':
    'This vault already has backups. Enter its recovery code to use them on this computer.',
  'ui.backup.code_enter': 'Recovery code',
  'ui.backup.code_confirm': 'Confirm',
  'ui.backup.code_kept': 'The recovery code is confirmed.',
  'ui.backup.status_title': 'Status',
  'ui.backup.last': 'Last backup',
  'ui.backup.last_value': '{when}, {size} in total',
  'ui.backup.never': 'Never',
  'ui.backup.next': 'Next backup',
  'ui.backup.next_none': 'Not scheduled',
  'ui.backup.next_soon': 'Shortly',
  'ui.backup.running': 'Backing up…',
  'ui.backup.run': 'Back up now',
  'ui.backup.failed_at': 'The last backup did not run ({when}).',
  'ui.backup.retries': 'It is tried again by itself.',
  'ui.backup.chain_unfollowed':
    'Nothing has been backed up to the vault from this computer yet.',
  'ui.backup.chain_unreadable':
    'This computer’s record of the vault’s history could not be read. Restore from the vault to repair it.',
  'ui.backup.fingerprint': 'Fingerprint of the latest backup',
  'ui.backup.fingerprint_help':
    'Another device with the same fingerprint here has the same history.',
  'ui.backup.pending': 'There are changes that are not in the vault yet.',
  'ui.backup.read_only':
    'Another device has newer data in the vault, so changes made on this computer cannot be backed up.',
  'ui.backup.action_restore':
    'Restore the latest backup below to continue here.',
  'ui.backup.action_leave':
    'To stop using the vault on this computer, choose another place, or nowhere, under “Where and when” and save. Your data stays as it is.',
  'ui.backup.issue_lapsed':
    'The plan no longer includes the vault. The app works as usual and changes stay on this computer. Renew the plan, or choose a folder.',
  'ui.backup.issue_unavailable':
    'The vault cannot be reached right now. The app works as usual and backs up when it answers again. Check the internet connection if this lasts.',
  'ui.backup.issue_position':
    'This computer’s place in the vault’s history could not be read. Restore from the vault to repair it.',
  'ui.backup.restore_title': 'Restore',
  'ui.backup.restore_help':
    'Replace everything in the app on this computer with a backup. What is replaced is kept beside it.',
  'ui.backup.restore_from': 'Restore from',
  'ui.backup.find': 'Find backups',
  'ui.backup.which': 'Backup',
  'ui.backup.expect': 'Fingerprint shown on your other device (optional)',
  'ui.backup.retired':
    'The computer that made this backup is no longer used with this app',
  'ui.backup.accept':
    'Restore it even though it cannot be proven to be the latest',
  'ui.backup.restore': 'Restore…',
  'ui.backup.restore_confirm': 'Replace everything with this backup?',
  'ui.backup.restore_confirm_body':
    'Changes made after the backup are not in it. The replaced data is kept on this computer.',
  'ui.backup.restore_do': 'Restore',
  'ui.backup.restarting': 'The backup is ready. The app is starting again…',
  'ui.backup.reopen':
    'The backup is ready. Close the app and open it again to finish.',
  'ui.backup.cancel': 'Do not restore',
  'ui.backup.restored': 'Restored ({when}).',
  'ui.backup.previous':
    'The replaced data is in {path}. Delete it when you no longer need it.',
  'ui.backup.not_restored':
    'The restore did not happen ({when}), and nothing was changed.',
  'ui.backup.refused': 'That did not work. Try again.',
  'ui.backup.p_settings':
    'The saved backup settings could not be read, so nothing is backed up. Choose again and save.',
  'ui.backup.p_folder':
    'This folder cannot be used. Check that the drive is connected, that the folder is yours alone to write to, and that it is not the app’s own.',
  'ui.backup.p_sign_in':
    'Nobody is signed in to the vault account. Sign in, then try again.',
  'ui.backup.p_busy':
    'A backup or a restore is running. Try again when it is done.',
  'ui.backup.p_vault_busy':
    'Another device is using the vault. Try again shortly.',
  'ui.backup.p_refused':
    'The vault’s answer could not be trusted, so nothing was changed. If this lasts, contact support.',
  'ui.backup.p_not_offered': 'The vault is not available.',
  'ui.backup.p_code_needed': 'These backups need their recovery code.',
  'ui.backup.p_code_wrong':
    'This recovery code does not match. Check it and try again.',
  'ui.backup.p_code_not_kept': 'Create a recovery code and confirm it first.',
  'ui.backup.p_code_exists': 'The recovery code was already confirmed.',
  'ui.backup.p_no_target': 'Choose where to back up first.',
  'ui.backup.p_damaged':
    'This backup is damaged or incomplete. Choose another one.',
  'ui.backup.p_none': 'No backup of this app was found there.',
  'ui.backup.p_other':
    'This backup is from another computer. If that one is no longer used with this app, say so below and restore again.',
  'ui.backup.p_other_kind':
    'This backup was made by another kind of app, so it cannot be opened here. Nothing was changed.',
  'ui.backup.p_newer':
    'A newer backup existed and is missing. Compare the fingerprint with another device, or accept this one below.',
  'ui.backup.p_unverified':
    'This backup cannot be proven to be the latest. Compare the fingerprint with another device, or accept it below.',
  'ui.backup.p_mismatch':
    'The vault’s latest backup has another fingerprint, so it was not restored.',
  'ui.backup.p_rolled_back':
    'The vault offers an older backup than this computer has already seen, so it was not used. Contact support.',
  'ui.backup.p_forked':
    'The vault’s history is not the one this computer followed, so it was not used. Contact support.',
  'ui.backup.p_path':
    'This backup holds file names that are too long for the app’s folder on this computer. Nothing was changed. Use a user account with a shorter name, then restore there.',
  'ui.backup.account_title': 'Backup service',
  'ui.backup.account_why':
    'With a plan, this app can also back up to the vault, an encrypted store on the internet. Enter the one-time code you were given. Until then nothing is sent.',
  'ui.backup.account_code': 'One-time code',
  'ui.backup.account_connect': 'Connect',
  'ui.backup.account_cut_off':
    'Connecting was cut off. Try again; you need no new code.',
  'ui.backup.account_retry': 'Try again',
  'ui.backup.account_connected': 'This computer is connected.',
  'ui.backup.account_not_included':
    'This computer is connected, but the plan does not include backup.',
  'ui.backup.account_unreachable':
    'This computer is connected, but the service does not answer. The app asks again by itself.',
  'ui.backup.account_refused':
    'The service no longer knows this computer. Disconnect, then connect with a new code.',
  'ui.backup.account_unreadable':
    'The key for this connection could not be read. Close the app and open it again.',
  'ui.backup.account_check': 'Check again',
  'ui.backup.account_disconnect': 'Disconnect…',
  'ui.backup.account_disconnect_confirm': 'Disconnect this computer?',
  'ui.backup.account_disconnect_body':
    'This computer stops backing up to the vault. To connect again you need a new code. Your data, the backups in the vault and your plan stay as they are.',
  'ui.backup.account_disconnect_do': 'Disconnect',
  'ui.backup.account_code_lost':
    'Lost the recovery code? It cannot be replaced, and without it no other computer can open the backups made so far. To start over, ask your provider for a new backup account. Then disconnect here and connect with the new one-time code.',
  'ui.backup.p_joined_elsewhere':
    'Another computer set up this vault first. Enter the recovery code from that computer. The code shown here does not count.',
  'ui.backup.p_connect_code':
    'This code was not accepted. Check it, or ask for a new one.',
  'ui.backup.p_service':
    'The service did not answer. Check the internet connection and try again.',
  'ui.phone_access.switch': 'Let paired phones connect to this computer',
  'ui.phone_access.unavailable': 'This server cannot serve phones.',
  'ui.phone_access.now_on': 'Phone access is on.',
  'ui.phone_access.now_off': 'Phone access is off.',
  'ui.phone_access.saved': 'Saved.',
  'ui.phone_access.save': 'Save address',
  'ui.phone_access.retry': 'Try again',
  'ui.phone_access.refused': 'That did not work. Try again.',
  'ui.phone_access.problem_settings':
    'The saved phone access settings could not be read, so phone access is off. Turn it on to choose again.',
  'ui.phone_access.problem_phones':
    'The list of paired phones could not be read, so no phone can connect. The rest of the app works as usual.',
  'ui.phone_access.problem_identity':
    'This computer’s phone access key could not be read, so no phone can connect. The rest of the app works as usual.',
  'ui.phone_access.problem_port':
    'Another program is using the port your paired phones connect to. Close it, then try again.',
  'ui.phone_access.problem_start': 'Phone access is not running.',
  'ui.phone_access.pair_title': 'Pair a phone',
  'ui.phone_access.pair_help':
    'Scan this code with the app on your phone. Each code pairs one phone, and a new one appears by itself. Show it only to someone who may use this app.',
  'ui.phone_access.qr_label': 'Pairing code for your phone',
  'ui.phone_access.no_address':
    'This computer is not on a network a phone can reach. Connect it to your network, then try again.',
  'ui.phone_access.ways_title': 'How phones connect',
  'ui.phone_access.home_title': 'Home network',
  'ui.phone_access.home_none':
    'This computer has no address on a home network now.',
  'ui.phone_access.tailnet_title': 'Your tailnet',
  'ui.phone_access.tailnet_none': 'No tailnet address was found.',
  'ui.phone_access.tailnet_label': 'This computer’s tailnet name or address',
  'ui.phone_access.tailnet_help':
    'Optional. Only needed to use a name, or when the address is not found. Phones already paired must be paired again to learn it.',
  'ui.phone_access.tailnet_link': 'How to set up a tailnet',
  'ui.phone_access.tailnet_invalid':
    'Enter only a name or address, such as my-mac or 100.64.0.7.',
  'ui.phone_access.relay_title': 'Away from home',
  'ui.phone_access.relay_help':
    'A relay passes the encrypted connection between your phone and this computer. It cannot read it.',
  'ui.phone_access.relay_switch': 'Connect through the relay',
  'ui.backup.account_may_be_held':
    'The service did not confirm that it released this computer. It may still hold it for the old account. If another account cannot use this computer for phone access, ask your provider to release it.',
  'ui.phone_access.p_desktop_elsewhere':
    'Another account still holds this computer, so phones cannot reach it away from home. Ask your provider to release it. To pair a phone at home now, turn off the relay.',
  'ui.phone_access.p_too_many_desktops':
    'Your account has no room for another computer. Ask your provider. To pair a phone at home now, turn off the relay.',
  'ui.phone_access.p_not_registered':
    'The service did not answer, so phones cannot reach this computer away from home yet. Try again. To pair a phone at home now, turn off the relay.',
  'ui.phone_pages.title': 'Do this on your computer',
  'ui.phone_pages.body':
    'This part of the app does not open on a phone. Open the app on your computer to use it.',
  'ui.phone_pages.setup':
    'This app is not set up yet. Finish the first steps on your computer, then open it here again.',
  'ui.phone_access.relay_not_offered':
    'The relay is not available for your account.',
  'ui.phone_access.relay_off': 'The relay is not in use.',
  'ui.phone_access.relay_connecting': 'Connecting to the relay…',
  'ui.phone_access.relay_connected': 'Connected to the relay.',
  'ui.phone_access.relay_waiting':
    'The relay cannot be reached. It is tried again by itself.',
  'ui.phone_access.relay_failed': 'The relay could not be set up.',
  'ui.phone_access.relay_refused_entitlement':
    'The relay says your account does not include it.',
  'ui.phone_access.relay_refused_limit':
    'The relay has reached its limit for your account.',
  'ui.phone_access.relay_refused_replaced':
    'Another copy of this app took over the relay connection.',
  'ui.phone_access.relay_refused_unauthorized':
    'The relay did not accept this computer.',
  'ui.phone_access.phones_title': 'Paired phones',
  'ui.phone_access.phones_none': 'No phones are paired yet.',
  'ui.phone_access.phone': 'Phone',
  'ui.phone_access.paired': 'Paired',
  'ui.phone_access.last_seen': 'Last seen',
  'ui.phone_access.never': 'Never',
  'ui.phone_access.actions': 'Actions',
  'ui.phone_access.revoke': 'Revoke',
  'ui.phone_access.revoke_named': 'Revoke {name}',
  'ui.phone_access.revoke_title': 'Revoke {name}?',
  'ui.phone_access.revoke_body':
    'It is disconnected at once and must be paired again to connect.',
  'ui.phone_access.revoked': '{name} was revoked.',
  'ui.phone_access.phone_gone': 'This phone is no longer paired.',
  'ui.local_services.now': 'just now',
});
