/**
 * What the backup and phone access screens and the services behind them
 * exchange. The services are in `@happyvertical/smrt-cli/local-services`, the
 * screens in `@happyvertical/smrt-svelte/settings`.
 */

export type BackupTargetId = 'folder' | 'vault';
export type BackupSchedule = 'daily' | 'weekly' | 'off';

/** Every reason a backup or a restore did not happen, for the page to word. */
export type BackupProblem =
  | 'settings_damaged'
  | 'folder_unusable'
  | 'sign_in_needed'
  | 'lapsed'
  | 'restore_first'
  | 'vault_busy'
  | 'vault_unreachable'
  | 'vault_refused'
  | 'backup_damaged'
  | 'no_backups'
  | 'other_computer'
  | 'other_kind'
  | 'newer_missing'
  | 'head_unverified'
  | 'head_mismatch'
  | 'head_rolled_back'
  | 'head_forked'
  | 'path_too_long'
  | 'failed';

/** One finished restore, or why it did not happen. */
export interface RestoreResult {
  at: string;
  problem: BackupProblem | null;
  /** Where the replaced data was kept. */
  previous: string | null;
}

/** This computer's place at the product's hosted service. */
export interface ServiceAccountView {
  /**
   * `not_included`: connected, but the plan has no backup. `unreachable`: no
   * valid answer about the plan to go by. `refused`: the service does not know
   * this computer any more. `unreadable`: its key here cannot be read.
   */
  state:
    | 'not_connected'
    | 'connected'
    | 'not_included'
    | 'unreachable'
    | 'refused'
    | 'unreadable';
  /** Connecting was cut off; it can be finished without the code. */
  pending: boolean;
  /**
   * Set after a disconnect the service did not confirm: it may still hold this
   * computer for the old account, and then refuses it to another one until the
   * service's operator releases it.
   */
  mayBeHeld?: boolean;
}

export interface BackupState {
  /** Null unless the product has a hosted service. */
  account: ServiceAccountView | null;
  target: BackupTargetId | null;
  folder: string | null;
  schedule: BackupSchedule;
  /** Whether the vault may be chosen: a relay, an account and the plan. */
  vaultOffered: boolean;
  /**
   * What the recovery code still needs before backups run: `create` one,
   * `enter` the account's existing one, or nothing (`kept`).
   */
  code: 'create' | 'enter' | 'kept' | null;
  running: boolean;
  /** Null when nothing is scheduled. */
  nextRunAt: string | null;
  last: { at: string; byteSize: number; target: BackupTargetId } | null;
  problem: { code: BackupProblem; at: string | null } | null;
  /** Null unless the vault is the target or keeps this computer read-only. */
  vault: null | {
    chain: 'unfollowed' | 'followed' | 'unreadable';
    /** Compare with another device: equal codes mean the same history. */
    fingerprint: string | null;
    pending: boolean;
    writable: boolean;
    action: 'restore-first' | null;
    issue:
      | 'subscription-lapsed'
      | 'relay-unavailable'
      | 'position-unreadable'
      | null;
  };
  restore: {
    /** A restore waiting for the next start. */
    prepared: null | { snapshotAt: string | null; restarts: boolean };
    /** The last one that was tried. */
    result: RestoreResult | null;
    /**
     * Whether the vault can be restored from: where it is offered, and also
     * without the plan for a computer that belongs to the account, since the
     * relay keeps restores open for a while after a plan ends. `needsCode`:
     * this computer does not hold the account's key.
     */
    vault: null | { needsCode: boolean };
  };
}

export type BackupRefusalCode =
  | BackupProblem
  | 'invalid'
  | 'busy'
  | 'no_target'
  | 'vault_not_offered'
  | 'code_not_kept'
  | 'code_exists'
  | 'code_needed'
  | 'code_wrong'
  /** Another computer set the vault up first; its recovery code counts. */
  | 'joined_elsewhere'
  /** The service refused the one-time code. */
  | 'connect_code'
  | 'service_unreachable'
  | 'not_saved';

export interface FoundBackups {
  sets: {
    id: string;
    /** False when this computer already holds the key. */
    needsCode: boolean;
    /** Newest first. */
    snapshots: { id: string; at: string; byteSize: number }[];
  }[];
}

/** Why phone access is not running although the owner turned it on. */
export type PhoneAccessProblem =
  /** The saved choice cannot be read. Phone access is off until chosen again. */
  | 'settings_damaged'
  /** The list of paired phones cannot be read; it is left in place. */
  | 'phones_damaged'
  /** This computer's phone access key cannot be read; it is left in place. */
  | 'identity_damaged'
  | 'port_in_use'
  | 'start_failed';

/** The connection to the relay, as the desktop library reports it. */
export type PhoneAccessRelayStatus =
  | { readonly state: 'off' | 'connecting' | 'connected' | 'failed' }
  | { readonly state: 'waiting'; readonly retryAt: string }
  | {
      readonly state: 'refused';
      readonly reason: 'entitlement' | 'limit' | 'replaced' | 'unauthorized';
      readonly retryAt: string;
    };

export interface PhoneAccessState {
  /** False when this server cannot serve phones (`vite dev`). */
  available: boolean;
  /** The owner's choice. */
  enabled: boolean;
  running: boolean;
  problem: PhoneAccessProblem | null;
  port: number | null;
  /** Addresses on the home network now. */
  lan: string[];
  /** Addresses on a tailnet now. */
  tailnet: string[];
  tailnetHost: string | null;
  /** Null unless the product has a relay and the account includes it. */
  relay:
    | null
    | ({ enabled: boolean; desktopId: string | null } & PhoneAccessRelayStatus);
  phones: {
    id: string;
    name: string;
    pairedAt: string;
    lastSeenAt: string | null;
  }[];
}

export type PhoneAccessRefusalCode =
  | 'invalid'
  | 'unavailable'
  | 'phone_access_off'
  | 'no_endpoint'
  | 'tailnet_host_invalid'
  | 'relay_not_offered'
  /** The service holds this computer for another account. */
  | 'desktop_elsewhere'
  | 'too_many_desktops'
  /** The service did not register this computer, so its relay is of no use. */
  | 'not_registered'
  | 'phone_not_found'
  | 'not_saved';
