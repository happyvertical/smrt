/**
 * EmailAccount model - Email account extending the Account STI base
 *
 * Retains email-specific fields and sync capability.
 */

// Register the package manifest before this module's @smrt() decorator
// runs, whichever chunk the library build places it in (#3098).
import '../__smrt-register__.js';
import type { FetchOptions, GetEmailClientOptions } from '@happyvertical/email';
import { field, ObjectRegistry, smrt } from '@happyvertical/smrt-core';
import { runWithMailSystemAccess } from '../access.js';
import {
  applyServerMessage,
  type MailSyncOptions,
  type MailSyncResult,
} from '../mail-sync.js';
import {
  type MailTriageAction,
  type MailTriageResult,
  triageMailMessages,
} from '../mail-triage.js';
import type {
  AgentSendPolicy,
  EmailAccountOptions,
  MessageSenderInterface,
  ProviderType,
  SyncOptions,
  SyncResult,
} from '../types';
import { Account } from './Account';

/** Whether an error means the server refused the account's sign-in. */
export function isMailAuthFailure(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  if (code === 'EAUTH' || code === 'AUTHENTICATIONFAILED') return true;
  const message = error instanceof Error ? error.message : String(error);
  return /\b(auth(entication|orization)?\s*(failed|failure|error)|invalid credentials|login failed|unauthori[sz]ed|401|invalid_grant)\b/i.test(
    message,
  );
}

@smrt({
  tableStrategy: 'sti',
  api: { include: ['list', 'get'] },
  mcp: { include: ['list', 'get'] },
  cli: { include: ['list', 'get'] },
})
export class EmailAccount extends Account {
  /** Methods a persisted job row may invoke (mail sync). Subclasses inherit. */
  static backgroundEligibleMethods: ReadonlyArray<string> = ['syncChanges'];

  @field({
    description: 'The email address associated with this mailbox.',
    descriptionKey: 'messages.fields.EmailAccount.email.description',
  })
  email = '';
  @field({
    description: 'The time in minutes between scheduled mailbox checks.',
    descriptionKey:
      'messages.fields.EmailAccount.syncIntervalMinutes.description',
  })
  syncIntervalMinutes = 60;
  /**
   * Opaque resume point of the mail server's change feed. Written only after
   * the batch it came from has been applied; null means the next sync starts
   * with a full pass. Internal state: never exposed over generated surfaces.
   */
  @field({
    sensitive: true,
    readonly: true,
    description: 'Where the next mailbox check resumes.',
  })
  syncCursor: string | null = null;
  /**
   * Backfill horizon. When set, sync stores no message dated before this
   * moment unless it is already stored (mail with no date is always kept).
   * Null (the default) means the whole mailbox. Applied while syncing: the
   * change feed itself cannot filter by date, so the server still sends the
   * older mail and it is dropped before storage.
   */
  @field({
    description:
      'Mail older than this date is not stored. Empty means the whole mailbox.',
    descriptionKey: 'messages.fields.EmailAccount.backfillSince.description',
  })
  backfillSince: Date | null = null;
  /**
   * The backfill horizon `syncCursor` was built under (null: unbounded, also
   * every cursor saved before horizons existed). A run whose horizon reaches
   * further back, or is cleared, discards the cursor and runs a full pass so
   * the older mail is fetched. Internal state.
   */
  @field({
    readonly: true,
    description:
      'The backfill date the saved mailbox position was built under.',
    descriptionKey: 'messages.fields.EmailAccount.cursorHorizon.description',
  })
  cursorHorizon: Date | null = null;
  /**
   * Why the last sync run failed, in plain words. Written on any failed run
   * (including sign-in refusals, which also set `needs_reconnect`) and cleared
   * by the next successful run. A transient failure never changes
   * `connectionStatus`.
   */
  @field({
    description: 'Why the last mailbox check failed, if it did.',
    descriptionKey: 'messages.fields.EmailAccount.lastSyncError.description',
  })
  lastSyncError: string | null = null;
  /** True when the last successful run stopped with more changes waiting. */
  @field({
    description: 'Whether more mail was still waiting after the last check.',
    descriptionKey: 'messages.fields.EmailAccount.backlog.description',
  })
  backlog = false;
  /**
   * What happens when an agent sends from this mailbox. Null (the default)
   * and `require_approval` hold the draft for a person's approval;
   * `auto_send` is the owner's explicit opt-in. Person sends are unaffected.
   * Change it through `MailAccessService.setAgentSendPolicy()` (owner only).
   */
  @field({
    readonly: true,
    description:
      'Whether an assistant may send from this mailbox on its own, or needs a person to approve each message first.',
    descriptionKey: 'messages.fields.EmailAccount.agentSendPolicy.description',
  })
  agentSendPolicy: AgentSendPolicy | null = null;

  constructor(options: EmailAccountOptions = {}) {
    super(options);
    if (options.agentSendPolicy !== undefined)
      this.agentSendPolicy = options.agentSendPolicy;

    if (options.email !== undefined) this.email = options.email;
    if (options.providerType !== undefined)
      this.providerType = options.providerType;
    if (options.syncIntervalMinutes !== undefined)
      this.syncIntervalMinutes = options.syncIntervalMinutes;
    if (options.syncCursor !== undefined)
      this.syncCursor = options.syncCursor || null;
    if (options.backfillSince !== undefined)
      this.backfillSince = options.backfillSince || null;
    if (options.cursorHorizon !== undefined)
      this.cursorHorizon = options.cursorHorizon || null;
    if (options.lastSyncError !== undefined)
      this.lastSyncError = options.lastSyncError || null;
    if (options.backlog !== undefined) this.backlog = options.backlog;
    this.channelType = 'email';
  }

  /**
   * Options for child rows (folders/emails) created during sync: carries the DB
   * connection + tenant context from this account, but strips this account's own
   * identity fields. When this account was hydrated from the DB, `this.options`
   * holds the account row's `id`/`slug`/`_skipLoad`; spreading those into a new
   * child would make every synced row inherit the account's primary key and
   * upsert over each other. Internal: the mail sync engine reuses it.
   */
  childOptions(): Record<string, unknown> {
    const rest = { ...(this.options as Record<string, unknown>) };
    delete rest.id;
    delete rest.slug;
    delete rest._skipLoad;
    return rest;
  }

  /**
   * Create a sender for this email account
   */
  override async createSender(): Promise<MessageSenderInterface> {
    const client = await this.createClient();
    await client.connect();
    const { EmailSender } = await import('../senders/EmailSender');
    return new EmailSender(client, this);
  }

  /**
   * Create an EmailClient from stored settings
   * Retrieves credentials from smrt-secrets if credentialSecretId is set
   *
   * The client factory comes from the messaging provider registry rather than
   * a direct `@happyvertical/email` import so the email SDK
   * (googleapis/nodemailer) never becomes reachable from provider-neutral
   * consumer bundles (#1979). Server code that uses email accounts must
   * import '@happyvertical/smrt-messages/providers/email' (or
   * '/providers/all') once during startup.
   */
  async createClient() {
    const { getMessagingProvider } = await import('../providers.js');
    const createEmailClient = getMessagingProvider(
      this.providerType,
    )?.createEmailClient;
    if (!createEmailClient) {
      throw new Error(
        `Email provider '${this.providerType}' has no client implementation registered. ` +
          "Import '@happyvertical/smrt-messages/providers/email' (or '/providers/all') " +
          'during server startup to enable outbound email and mailbox sync.',
      );
    }
    const settings: Record<string, unknown> = {
      ...this.getConfiguration(),
      ...((await this.getCredentials()) ?? {}),
    };
    delete settings.email;
    if (this.providerType === 'jmap') {
      // The stored sign-in is flat (token, or username + password); the JMAP
      // client wants one `auth` value.
      const { token, username, password } = settings;
      for (const key of ['token', 'username', 'password']) delete settings[key];
      if (settings.auth === undefined) {
        if (typeof token === 'string' && token) {
          settings.auth = { type: 'bearer', token };
        } else if (
          typeof username === 'string' &&
          typeof password === 'string'
        ) {
          settings.auth = { user: username, pass: password };
        }
      }
    }

    return await createEmailClient({
      type: this.providerType as ProviderType,
      ...settings,
    } as GetEmailClientOptions);
  }

  /**
   * Read an immutable body/attachment-byte snapshot for an authorized intake host.
   * Does not sync, acknowledge, mark read or advance mailbox checkpoints.
   * Metadata-only providers fail explicitly; provider paths are never dereferenced.
   */
  async readIntakeMessage(
    locator: string,
    maxBytes: number,
    imapIdentity?: { folder: string; uidValidity: number; uid: string },
  ) {
    if (!this.id || !this.isActive || !locator) {
      throw new Error('Email intake account unavailable');
    }
    const client = await this.createClient();
    try {
      await client.connect();
      if (this.providerType === 'imap') {
        if (
          !imapIdentity?.folder ||
          !imapIdentity.uid ||
          !Number.isSafeInteger(imapIdentity.uidValidity)
        ) {
          throw new Error(
            'IMAP intake requires folder and immutable UID identity',
          );
        }
        const folder = await client.selectFolder(imapIdentity.folder);
        if (folder.uidValidity !== imapIdentity.uidValidity) {
          throw new Error('IMAP intake identity changed');
        }
      }
      const message = await client.getMessage(locator);
      if (this.providerType === 'imap' && message.id !== imapIdentity?.uid) {
        throw new Error('IMAP intake identity changed');
      }
      const { snapshotEmailForIntake } = await import('../intake-snapshot.js');
      return snapshotEmailForIntake(this.id, message, maxBytes);
    } finally {
      await client.disconnect();
    }
  }

  /**
   * Sync emails from the email server to the database
   */
  async syncFrom(options: SyncOptions = {}): Promise<SyncResult> {
    // Sync is trusted server work: it must read the rows it dedupes against
    // whatever account policy the host enforces for people and agents.
    return runWithMailSystemAccess(() => this.syncFromScoped(options));
  }

  private async syncFromScoped(options: SyncOptions): Promise<SyncResult> {
    const startTime = Date.now();
    const result: SyncResult = {
      folders: [],
      messagesProcessed: 0,
      messagesDownloaded: 0,
      messagesSkipped: 0,
      errors: [],
      duration: 0,
    };

    try {
      // Create email client
      const client = await this.createClient();
      await client.connect();

      // Get folders to sync
      const foldersToSync = options.folders || ['INBOX'];
      result.folders = foldersToSync;

      // Import collections
      const { EmailCollection } = await import(
        '../collections/EmailCollection'
      );
      const { EmailFolderCollection } = await import(
        '../collections/EmailFolderCollection'
      );

      const emailCollection = await EmailCollection.create(this.options);
      const folderCollection = await EmailFolderCollection.create(this.options);

      if (!this.id) {
        throw new Error(
          'EmailAccount.syncFrom requires a persisted account (missing id)',
        );
      }
      const accountId = this.id;
      for (const folderName of foldersToSync) {
        try {
          // Ensure folder exists in database
          let folder = await folderCollection.getByPath(accountId, folderName);

          if (!folder) {
            // Create folder record
            const { EmailFolder } = await import('./EmailFolder');
            folder = new (ObjectRegistry.resolveEffectiveConstructor(
              EmailFolder,
            ))({
              ...this.childOptions(),
              accountId,
              name: folderName,
              path: folderName,
            });
            // initialize() binds the DB connection; without it save() throws
            // "Database accessed before initialization" and sync persists nothing.
            await folder.initialize();
            await folder.save();
          }

          // Fetch messages from server
          const fetchOptions: FetchOptions = {
            folder: folderName,
            limit: options.batchSize || 100,
          };

          if (options.since) {
            fetchOptions.since = options.since;
          }
          if (options.before) {
            fetchOptions.before = options.before;
          }

          const messages = await client.fetch(fetchOptions);

          for (const msg of messages) {
            result.messagesProcessed++;

            try {
              // Check if message already exists
              const existingEmail = await emailCollection.getByMessageId(
                accountId,
                msg.messageId || '',
              );

              if (existingEmail && !options.fullSync) {
                result.messagesSkipped++;
                continue;
              }

              // Create or update email record
              const { Email } = await import('./Email');
              let email = existingEmail;
              if (!email) {
                email = new (ObjectRegistry.resolveEffectiveConstructor(Email))(
                  {
                    ...this.childOptions(),
                    accountId,
                  },
                );
                // Bind the DB connection before save() (existingEmail is already
                // initialized via the query that loaded it).
                await email.initialize();
              }

              applyServerMessage(email, msg, {
                folderId: folder.id ?? '',
                folderPath: folderName,
              });

              await email.save();
              result.messagesDownloaded++;

              // Report progress
              if (options.onProgress) {
                options.onProgress({
                  folder: folderName,
                  processed: result.messagesProcessed,
                  total: messages.length,
                  downloaded: result.messagesDownloaded,
                  skipped: result.messagesSkipped,
                  errors: result.errors.length,
                });
              }
            } catch (error) {
              const err =
                error instanceof Error ? error : new Error(String(error));
              result.errors.push(err);
              if (options.onError) {
                options.onError(err, msg);
              }
            }
          }

          // Update folder counts
          const folderId = folder.id ?? '';
          folder.messageCount = await emailCollection.countByFolder(folderId);
          folder.unreadCount =
            await emailCollection.countUnreadByFolder(folderId);
          await folder.save();
        } catch (error) {
          const err = error instanceof Error ? error : new Error(String(error));
          result.errors.push(err);
          if (options.onError) {
            options.onError(err);
          }
        }
      }

      // Update last sync time
      this.lastSyncAt = new Date();
      if (!result.errors.length) {
        this.connectionStatus = 'connected';
        this.statusMessage = null;
      }
      this.updatedAt = new Date();
      await this.save();

      await client.disconnect();
    } catch (error) {
      const err = error instanceof Error ? error : new Error(String(error));
      result.errors.push(err);
      if (isMailAuthFailure(err)) {
        // The server refused the saved sign-in: surface it for reconnection
        // rather than failing every later sync the same silent way.
        try {
          await this.markNeedsReconnect(err.message);
        } catch {
          // The sync error is already recorded; do not mask it.
        }
      }
      if (options.onError) {
        options.onError(err);
      }
    }

    result.duration = Date.now() - startTime;
    return result;
  }

  /**
   * Sync new, changed and deleted mail since the last run, from the server's
   * change feed (JMAP). The feed cursor is saved on `syncCursor` only after
   * each batch has been applied; replaying a batch is harmless; a rejected
   * cursor restarts with a full pass. One run per account at a time.
   *
   * Closed accounts (inactive, or needing reconnection) are skipped. A server
   * that refuses the sign-in marks the account `needs_reconnect` and throws an
   * error flagged `retryable: false`. Every other failure throws and leaves the
   * cursor where it was, so the job can simply retry.
   *
   * This is the method the sync job runs (`enqueueMailSync`).
   */
  async syncChanges(options: MailSyncOptions = {}): Promise<MailSyncResult> {
    return runWithMailSystemAccess(async () => {
      const { syncMailChanges } = await import('../mail-sync.js');
      return syncMailChanges(this, options, {
        createClient: (account) => account.createClient(),
        childOptions: this.childOptions(),
        isAuthFailure: isMailAuthFailure,
      });
    });
  }

  /**
   * Triage synced messages: mark read or unread, star, archive, spam, label or
   * move. `emailIds` are local `Email` row ids of this account.
   *
   * Needs the `read` and `triage` scopes on this account (`MailAccessError`
   * otherwise, nothing sent or changed). The change is written to the mail
   * server first; only messages the server accepted are updated locally, and
   * the rest come back in `failed` with the server's reason. A provider
   * without the matching write-back capability throws
   * `MailWriteBackUnsupportedError`. Repeating a call changes nothing.
   *
   * Local rows are stored as the server reports them after the change, so the
   * next sync agrees with them. See `mail-triage.ts`.
   */
  async triage(
    action: MailTriageAction,
    emailIds: readonly string[],
  ): Promise<MailTriageResult> {
    return triageMailMessages(this, action, emailIds, {
      createClient: (account) => account.createClient(),
      childOptions: this.childOptions(),
      isAuthFailure: isMailAuthFailure,
    });
  }

  /**
   * Every message in one server-side conversation, oldest first, read straight
   * from the mail server (providers with native threads, such as JMAP).
   * Returns null when the provider has no thread lookup.
   */
  async fetchThread(threadId: string) {
    const client = await this.createClient();
    try {
      await client.connect();
      if (typeof client.getThread !== 'function') return null;
      return await client.getThread(threadId);
    } finally {
      await client.disconnect().catch(() => undefined);
    }
  }

  /**
   * Get all folders for this account
   */
  async getFolders() {
    const { EmailFolderCollection } = await import(
      '../collections/EmailFolderCollection'
    );
    const collection = await EmailFolderCollection.create(this.options);

    return await collection.list({ where: { accountId: this.id } });
  }

  /**
   * Get all emails for this account
   */
  async getEmails(limit?: number) {
    const { EmailCollection } = await import('../collections/EmailCollection');
    const collection = await EmailCollection.create(this.options);

    const options: { where: Record<string, unknown>; limit?: number } = {
      where: { accountId: this.id },
    };
    if (limit) {
      options.limit = limit;
    }

    return await collection.list(options);
  }

  /**
   * Get unread email count
   */
  async getUnreadCount(): Promise<number> {
    const { EmailCollection } = await import('../collections/EmailCollection');
    const collection = await EmailCollection.create(this.options);

    return await collection.countUnreadByAccount(this.id ?? '');
  }

  /**
   * Store credentials securely using smrt-secrets (email-specific)
   */
  override async setCredentials(
    credentials: Record<string, unknown>,
    options: {
      description?: string;
      category?: string;
    } = {},
  ): Promise<void> {
    await super.setCredentials(credentials, {
      description: options.description || `Email credentials for ${this.name}`,
      category: options.category || 'email',
    });
  }

  /**
   * Sync all active email accounts (for job runner)
   *
   * NOTE: This is a class-wide operation, not per-instance. It syncs ALL active
   * accounts, ignoring `this` instance. It exists as an instance method because
   * the TaskRunner dispatches via `objectType: 'EmailAccount', method: 'syncAll'`
   * which requires an instance method signature.
   */
  async syncAll(
    args?: Record<string, unknown>,
  ): Promise<Map<string, { success: boolean; error?: Error }>> {
    const { EmailAccountCollection } = await import(
      '../collections/EmailAccountCollection'
    );
    const collection = await EmailAccountCollection.create({
      db: this.db,
    });
    return collection.syncAll(args as SyncOptions | undefined);
  }

  /**
   * Migrate from plain-text settings to secrets
   */
  async migrateToSecrets(): Promise<void> {
    if (this.credentialSecretId) {
      return;
    }

    const settings = this.getSettings();
    if (Object.keys(settings).length === 0) {
      return;
    }

    await this.setCredentials(settings, {
      description: `Migrated IMAP credentials for ${this.name}`,
    });
  }
}
