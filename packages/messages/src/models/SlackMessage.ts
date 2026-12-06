/**
 * SlackMessage model - Slack message extending the Message STI base
 */

// Register the package manifest before this module's @smrt() decorator
// runs, whichever chunk the library build places it in (#3098).
import '../__smrt-register__.js';
import { field, smrt } from '@happyvertical/smrt-core';
import type { SlackMessageOptions } from '../types';
import { Message } from './Message';

@smrt({
  tableStrategy: 'sti',
  api: { include: ['list', 'get', 'create'] },
  mcp: { include: ['list', 'get'] },
  cli: { skipApiCheck: true },
  // Message is read-only over REST; this provider type is writable there.
  widenParentExposure: { api: ['create'] },
})
export class SlackMessage extends Message {
  @field({
    description: 'The identifier of the channel this message is in.',
    descriptionKey: 'messages.fields.SlackMessage.channelId.description',
  })
  channelId = '';
  @field({
    description: 'The name of the channel this message was posted in.',
    descriptionKey: 'messages.fields.SlackMessage.channelName.description',
  })
  channelName = '';
  @field({
    description: "The workspace's own reference for this message.",
    descriptionKey: 'messages.fields.SlackMessage.slackTs.description',
  })
  slackTs = ''; // Slack message timestamp (unique ID)
  @field({
    description:
      "The workspace's own reference for the thread this message belongs to.",
    descriptionKey: 'messages.fields.SlackMessage.slackThreadTs.description',
  })
  slackThreadTs = ''; // Thread parent timestamp
  @field({
    description: 'The reactions people added to this message.',
    descriptionKey: 'messages.fields.SlackMessage.reactions.description',
  })
  reactions = ''; // JSON array of {name, count, users[]}
  @field({
    description: 'Whether this message was edited after posting.',
    descriptionKey: 'messages.fields.SlackMessage.isEdited.description',
  })
  isEdited = false;
  @field({
    description: 'The kind of message, such as one from a person or a bot.',
    descriptionKey: 'messages.fields.SlackMessage.messageType.description',
  })
  messageType = ''; // 'message', 'bot_message', etc.
  @field({
    description: 'The rich layout of the message as the workspace stores it.',
    descriptionKey: 'messages.fields.SlackMessage.blocks.description',
  })
  blocks = ''; // JSON - Slack Block Kit blocks

  constructor(options: SlackMessageOptions = {}) {
    super(options);

    if (options.channelId !== undefined) this.channelId = options.channelId;
    if (options.channelName !== undefined)
      this.channelName = options.channelName;
    if (options.slackTs !== undefined) this.slackTs = options.slackTs;
    if (options.slackThreadTs !== undefined)
      this.slackThreadTs = options.slackThreadTs;
    if (options.reactions !== undefined) this.reactions = options.reactions;
    if (options.isEdited !== undefined) this.isEdited = options.isEdited;
    if (options.messageType !== undefined)
      this.messageType = options.messageType;
    if (options.blocks !== undefined) this.blocks = options.blocks;
  }

  /**
   * Reply in the same channel and thread. `channelId` is routing identity
   * (SlackSender posts to it), so it is restored after the base draft reset;
   * a reply to a top-level message starts that message's thread.
   */
  override createReply(options?: { replyAll?: boolean }): SlackMessage {
    const reply = super.createReply(options) as SlackMessage;
    reply.channelId = this.channelId;
    reply.channelName = this.channelName;
    reply.slackThreadTs = this.slackThreadTs || this.slackTs;
    return reply;
  }

  /** Forward into the same channel, outside the original's thread. */
  override createForward(): SlackMessage {
    const forward = super.createForward() as SlackMessage;
    forward.channelId = this.channelId;
    forward.channelName = this.channelName;
    return forward;
  }

  /**
   * Get reactions as parsed array
   */
  getReactions(): Array<{ name: string; count: number; users?: string[] }> {
    if (!this.reactions) return [];
    try {
      return JSON.parse(this.reactions);
    } catch {
      return [];
    }
  }

  /**
   * Get blocks as parsed array
   */
  getBlocks(): Record<string, unknown>[] {
    if (!this.blocks) return [];
    try {
      return JSON.parse(this.blocks);
    } catch {
      return [];
    }
  }

  /**
   * Check if message is in a thread
   */
  isInThread(): boolean {
    return !!this.slackThreadTs && this.slackThreadTs !== this.slackTs;
  }

  /**
   * Get total reaction count
   */
  getTotalReactions(): number {
    return this.getReactions().reduce((sum, r) => sum + r.count, 0);
  }
}
