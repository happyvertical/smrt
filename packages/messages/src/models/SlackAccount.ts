/**
 * SlackAccount model - Slack workspace account extending the Account STI base
 */

// Register the package manifest before this module's @smrt() decorator
// runs, whichever chunk the library build places it in (#3098).
import '../__smrt-register__.js';
import { field, smrt } from '@happyvertical/smrt-core';
import type { MessageSenderInterface, SlackAccountOptions } from '../types';
import { Account } from './Account';

@smrt({
  tableStrategy: 'sti',
  api: { include: ['list', 'get'] },
  mcp: { include: ['list', 'get'] },
  cli: { include: ['list', 'get'] },
})
export class SlackAccount extends Account {
  @field({
    description: 'The identifier of the connected workspace.',
    descriptionKey: 'messages.fields.SlackAccount.workspaceId.description',
  })
  workspaceId = '';
  @field({
    description: 'The name of the connected workspace.',
    descriptionKey: 'messages.fields.SlackAccount.workspaceName.description',
  })
  workspaceName = '';
  @field({
    description: 'The bot user your application posts as in this workspace.',
    descriptionKey: 'messages.fields.SlackAccount.botUserId.description',
  })
  botUserId = '';

  constructor(options: SlackAccountOptions = {}) {
    super(options);

    if (options.workspaceId !== undefined)
      this.workspaceId = options.workspaceId;
    if (options.workspaceName !== undefined)
      this.workspaceName = options.workspaceName;
    if (options.botUserId !== undefined) this.botUserId = options.botUserId;

    // Default provider type
    if (!this.providerType) this.providerType = 'slack';
    this.channelType = 'slack';
  }

  /**
   * Create a sender for this Slack account
   */
  override async createSender(): Promise<MessageSenderInterface> {
    const { SlackSender } = await import('../senders/SlackSender');
    return new SlackSender(this);
  }
}
