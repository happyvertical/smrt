/**
 * Email model - Email message extending the Message STI base
 *
 * Retains all email-specific fields (RFC 822 compliance, folders, etc.)
 * while inheriting common message fields from Message.
 */

// Register the package manifest before this module's @smrt() decorator
// runs, whichever chunk the library build places it in (#3098).
import '../__smrt-register__.js';
import { field, ObjectRegistry, smrt } from '@happyvertical/smrt-core';
import { htmlToText } from '../html-to-text.js';
import type { MailTriageAction, MailTriageResult } from '../mail-triage.js';
import type {
  EmailOptions,
  MessageSendResult,
  SendEmailOptions,
} from '../types';
import type { EmailAccount } from './EmailAccount';
import { Message } from './Message';

@smrt({
  tableStrategy: 'sti',
  // Opt-in semantic mail search (MailSearchService mode 'semantic'). No
  // automatic generation: sync must not call an embedding model per message.
  embeddings: {
    fields: ['subject', 'textBody'],
    provider: 'auto',
    autoGenerate: false,
  },
  api: { include: ['list', 'get', 'create', 'update', 'delete'] },
  mcp: { include: ['list', 'get'] },
  cli: { skipApiCheck: true },
  // Message is read-only over REST; this provider type is writable there.
  widenParentExposure: { api: ['create', 'update', 'delete'] },
})
export class Email extends Message {
  // RFC 822 fields
  @field({
    description:
      'The email reference assigned by the sender for tracking replies.',
    descriptionKey: 'messages.fields.Email.messageId.description',
  })
  messageId = ''; // RFC 822 Message-ID header
  @field({
    description: 'The sender-assigned reference of the email being replied to.',
    descriptionKey: 'messages.fields.Email.inReplyTo.description',
  })
  inReplyTo = '';
  @field({
    description:
      "The mail server's own id for this email, used to keep mailbox sync from storing it twice.",
    descriptionKey: 'messages.fields.Email.providerMessageId.description',
  })
  providerMessageId = '';

  // Additional recipients
  @field({
    description: 'Recipients receiving a visible copy of this email.',
    descriptionKey: 'messages.fields.Email.ccAddresses.description',
  })
  ccAddresses = '';
  @field({
    description:
      'Recipients receiving a copy without appearing in the visible recipient list.',
    descriptionKey: 'messages.fields.Email.bccAddresses.description',
  })
  bccAddresses = '';
  @field({
    description: 'The address replies should be sent to.',
    descriptionKey: 'messages.fields.Email.replyToAddress.description',
  })
  replyToAddress = '';
  @field({
    description: 'The name associated with the reply address.',
    descriptionKey: 'messages.fields.Email.replyToName.description',
  })
  replyToName = '';

  // Email-specific content
  @field({
    description: 'The plain-text version of the email.',
    descriptionKey: 'messages.fields.Email.textBody.description',
  })
  textBody = '';
  @field({
    description: 'The formatted version of the email.',
    descriptionKey: 'messages.fields.Email.htmlBody.description',
  })
  htmlBody = '';

  // Location
  @field({
    description:
      'The mailbox folder reference supplied by the email connection.',
    descriptionKey: 'messages.fields.Email.folderId.description',
  })
  folderId = '';
  @field({
    description: 'The location of this email within the mailbox folders.',
    descriptionKey: 'messages.fields.Email.folderPath.description',
  })
  folderPath = '';
  @field({
    description: 'Labels applied to this email by the mailbox provider.',
    descriptionKey: 'messages.fields.Email.labels.description',
  })
  labels = ''; // JSON array (Gmail)
  @field({
    description: 'Mailbox markers such as read, answered, or flagged.',
    descriptionKey: 'messages.fields.Email.flags.description',
  })
  flags = ''; // JSON array (IMAP)

  // Email-specific status flags
  @field({
    description: 'Whether this email has been replied to.',
    descriptionKey: 'messages.fields.Email.isAnswered.description',
  })
  isAnswered = false;
  @field({
    description: 'Whether this email is saved as an unfinished draft.',
    descriptionKey: 'messages.fields.Email.isDraft.description',
  })
  isDraft = false;

  // Raw data
  @field({
    description: 'The original email content as received from the mail server.',
    descriptionKey: 'messages.fields.Email.rawMessage.description',
  })
  rawMessage = '';
  @field({
    description: 'Delivery and routing details included with the email.',
    descriptionKey: 'messages.fields.Email.headers.description',
  })
  headers = ''; // JSON object

  constructor(options: EmailOptions = {}) {
    super(options);

    if (options.messageId !== undefined) this.messageId = options.messageId;
    if (options.inReplyTo !== undefined) this.inReplyTo = options.inReplyTo;
    if (options.providerMessageId !== undefined)
      this.providerMessageId = options.providerMessageId;
    if (options.ccAddresses !== undefined)
      this.ccAddresses = options.ccAddresses;
    if (options.bccAddresses !== undefined)
      this.bccAddresses = options.bccAddresses;
    if (options.replyToAddress !== undefined)
      this.replyToAddress = options.replyToAddress;
    if (options.replyToName !== undefined)
      this.replyToName = options.replyToName;
    if (options.textBody !== undefined) this.textBody = options.textBody;
    if (options.htmlBody !== undefined) this.htmlBody = options.htmlBody;
    if (options.folderId !== undefined) this.folderId = options.folderId;
    if (options.folderPath !== undefined) this.folderPath = options.folderPath;
    if (options.labels !== undefined) this.labels = options.labels;
    if (options.flags !== undefined) this.flags = options.flags;
    if (options.isAnswered !== undefined) this.isAnswered = options.isAnswered;
    if (options.isDraft !== undefined) this.isDraft = options.isDraft;
    if (options.rawMessage !== undefined) this.rawMessage = options.rawMessage;
    if (options.headers !== undefined) this.headers = options.headers;

    // Populate base body from textBody for unified access
    if (options.textBody && !options.body) {
      this.body = options.textBody;
    }
  }

  /**
   * Triage this message on the mail server and locally (see
   * `EmailAccount.triage`). The stored row is updated when the server accepts
   * the change (re-read it to see the new state; this instance is not
   * mutated). Throws when the server refuses it.
   */
  async triage(action: MailTriageAction): Promise<MailTriageResult> {
    if (!this.id) throw new Error('Email.triage requires a persisted email');
    const account = (await this.getAccount()) as EmailAccount | null;
    if (!account || typeof account.triage !== 'function') {
      throw new Error('Email.triage requires an email account');
    }
    const result = await account.triage(action, [this.id]);
    const failure = result.failed.find((f) => f.id === this.id);
    if (failure) {
      throw new Error(
        `Triage '${action.kind}' refused: ${failure.code}${failure.message ? ` (${failure.message})` : ''}`,
      );
    }
    return result;
  }

  /**
   * Get CC addresses as parsed array
   */
  getCcAddresses(): Array<{ address: string; name?: string }> {
    if (!this.ccAddresses) return [];
    try {
      return JSON.parse(this.ccAddresses);
    } catch {
      return [];
    }
  }

  /**
   * Get BCC addresses as parsed array
   */
  getBccAddresses(): Array<{ address: string; name?: string }> {
    if (!this.bccAddresses) return [];
    try {
      return JSON.parse(this.bccAddresses);
    } catch {
      return [];
    }
  }

  /**
   * Get labels as parsed array
   */
  getLabels(): string[] {
    if (!this.labels) return [];
    try {
      return JSON.parse(this.labels);
    } catch {
      return [];
    }
  }

  /**
   * Set labels from array
   */
  setLabels(labels: string[]): void {
    this.labels = JSON.stringify(labels);
  }

  /**
   * Get flags as parsed array
   */
  getFlags(): string[] {
    if (!this.flags) return [];
    try {
      return JSON.parse(this.flags);
    } catch {
      return [];
    }
  }

  /**
   * Set flags from array
   */
  setFlags(flags: string[]): void {
    this.flags = JSON.stringify(flags);
  }

  /**
   * Get headers as parsed object
   */
  getHeaders(): Record<string, string | string[]> {
    if (!this.headers) return {};
    try {
      return JSON.parse(this.headers);
    } catch {
      return {};
    }
  }

  /**
   * Set headers from object
   */
  setHeaders(headers: Record<string, string | string[]>): void {
    this.headers = JSON.stringify(headers);
  }

  /**
   * Get the email account (typed as EmailAccount)
   */
  override async getAccount() {
    if (!this.accountId) return null;

    const { EmailAccountCollection } = await import(
      '../collections/EmailAccountCollection'
    );
    const collection = await EmailAccountCollection.create(this.options);

    return await collection.get({ id: this.accountId });
  }

  /**
   * Get the folder
   */
  async getFolder() {
    if (!this.folderId) return null;

    const { EmailFolderCollection } = await import(
      '../collections/EmailFolderCollection'
    );
    const collection = await EmailFolderCollection.create(this.options);

    return await collection.get({ id: this.folderId });
  }

  /**
   * Get emails in the same thread
   */
  async getThreadEmails(): Promise<Email[]> {
    if (!this.threadId) return [this];

    const { EmailCollection } = await import('../collections/EmailCollection');
    const collection = await EmailCollection.create(this.options);

    return await collection.getByThread(this.threadId);
  }

  /**
   * Get a short preview of the email body
   */
  override getPreview(maxLength = 200): string {
    const body = this.textBody || this.htmlBody?.replace(/<[^>]*>/g, '') || '';
    if (body.length <= maxLength) return body;
    return `${body.slice(0, maxLength)}...`;
  }

  /**
   * Get References header values as array
   */
  getReferences(): string[] {
    const headers = this.getHeaders();
    const refs = headers.references;
    if (!refs) return [];
    if (Array.isArray(refs)) return refs;
    return refs.split(/\s+/).filter(Boolean);
  }

  /**
   * Create a reply to this email with RFC 822 threading
   */
  override createReply(options?: { replyAll?: boolean }): Email {
    const reply = new (ObjectRegistry.resolveEffectiveConstructor(Email))({
      ...this.draftOptions(),
      id: undefined,
      accountId: this.accountId,
      threadId: this.threadId || this.id || undefined,
      subject: this.subject.startsWith('Re:')
        ? this.subject
        : `Re: ${this.subject}`,
      fromAddress: '',
      fromName: '',
      inReplyToMessageId: this.id || undefined,
      sendStatus: 'draft',
      isRead: true,
      isDraft: true,
      date: null,
      createdAt: undefined,
      updatedAt: undefined,

      // RFC 822 threading
      inReplyTo: this.messageId,

      // Nothing of the inbound message's own content or identity carries
      // over: the reply is plain text, with no hidden recipients, no copied
      // Message-ID, headers, attachments, or provider/server state.
      messageId: '',
      providerMessageId: '',
      htmlBody: '',
      bccAddresses: '[]',
      ccAddresses: '[]',
      headers: '',
      rawMessage: '',
      hasAttachments: false,

      // To: original sender
      toAddresses: JSON.stringify([
        { address: this.fromAddress, name: this.fromName },
      ]),
    });

    // RFC 822 References: original references + original Message-ID
    const refs = [...this.getReferences()];
    if (this.messageId && !refs.includes(this.messageId)) {
      refs.push(this.messageId);
    }
    reply.setHeaders({ references: refs.join(' ') });

    // Reply-All: add original To/CC as CC (excluding self)
    if (options?.replyAll) {
      const allRecipients = [
        ...this.getToAddresses(),
        ...this.getCcAddresses(),
      ];
      // Remove original sender (already in To:) and any duplicates
      const seen = new Set([this.fromAddress.toLowerCase()]);
      const ccAddresses = allRecipients.filter((r) => {
        const addr = r.address.toLowerCase();
        if (seen.has(addr)) return false;
        seen.add(addr);
        return true;
      });
      reply.ccAddresses = JSON.stringify(ccAddresses);
    }

    reply.body = this.buildQuotedBody();
    reply.textBody = reply.body;

    return reply;
  }

  /**
   * Create a forward of this email
   */
  override createForward(): Email {
    const forwardBody = this.buildForwardBody();

    const forward = new (ObjectRegistry.resolveEffectiveConstructor(Email))({
      ...this.draftOptions(),
      id: undefined,
      accountId: this.accountId,
      threadId: '',
      subject: this.subject.startsWith('Fwd:')
        ? this.subject
        : `Fwd: ${this.subject}`,
      toAddresses: '[]',
      ccAddresses: '[]',
      bccAddresses: '[]',
      fromAddress: '',
      fromName: '',
      body: forwardBody,
      textBody: forwardBody,
      // Attachment rows are not copied, so the draft has none.
      hasAttachments: false,
      messageId: '',
      providerMessageId: '',
      htmlBody: '',
      headers: '',
      rawMessage: '',
      inReplyToMessageId: '',
      inReplyTo: '',
      sendStatus: 'draft',
      isDraft: true,
      isRead: true,
      date: null,
      createdAt: undefined,
      updatedAt: undefined,
    });

    return forward;
  }

  /**
   * Build email-specific quoted body for replies
   */
  protected override buildQuotedBody(): string {
    const dateStr = this.date ? this.date.toLocaleString() : 'unknown date';
    const from = this.fromName
      ? `${this.fromName} <${this.fromAddress}>`
      : this.fromAddress;

    const bodyText = this.plainBody();
    const quotedLines = bodyText
      .split('\n')
      .map((line) => `> ${line}`)
      .join('\n');

    return `\n\nOn ${dateStr}, ${from} wrote:\n${quotedLines}`;
  }

  /**
   * Plain text of this email for quoting. HTML-only mail (no text alternative)
   * is converted, because the HTML itself is never carried into a draft.
   */
  private plainBody(): string {
    const text = this.textBody || this.body;
    if (text) return text;
    return htmlToText(this.htmlBody || '');
  }

  /**
   * Build forwarded message body
   */
  private buildForwardBody(): string {
    const dateStr = this.date ? this.date.toLocaleString() : 'unknown date';
    const from = this.fromName
      ? `${this.fromName} <${this.fromAddress}>`
      : this.fromAddress;

    const toStr = this.getToAddresses()
      .map((r) => (r.name ? `${r.name} <${r.address}>` : r.address))
      .join(', ');

    const bodyText = this.plainBody();

    return [
      '',
      '',
      '---------- Forwarded message ----------',
      `From: ${from}`,
      `Date: ${dateStr}`,
      `Subject: ${this.subject}`,
      `To: ${toStr}`,
      '',
      bodyText,
    ].join('\n');
  }

  /**
   * Send this email. Accepts {@link SendEmailOptions}, including send-time
   * `attachments`, which `EmailSender` merges with the stored rows (#3808).
   */
  override async send(options?: SendEmailOptions): Promise<MessageSendResult> {
    const result = await super.send(options);
    await this.markHasAttachments(options, result);
    return result;
  }

  /** Retry a failed send; takes the same options as {@link Email.send}. */
  override async retrySend(
    options?: SendEmailOptions,
  ): Promise<MessageSendResult> {
    const result = await super.retrySend(options);
    await this.markHasAttachments(options, result);
    return result;
  }

  /**
   * Record `hasAttachments` once send-time bytes were actually delivered, so a
   * rejected or failed send never claims attachments that did not go out.
   */
  private async markHasAttachments(
    options: SendEmailOptions | undefined,
    result: MessageSendResult,
  ): Promise<void> {
    if (!result.success || !options?.attachments?.length) return;
    if (this.hasAttachments) return;
    this.hasAttachments = true;
    if (this.isPersisted) await this.save();
  }
}
