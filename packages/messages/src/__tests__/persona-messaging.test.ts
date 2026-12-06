import { getTestDatabase } from '@happyvertical/smrt-core/testing';
import { withTenant } from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountCollection } from '../collections/AccountCollection.js';
import { MessageCollection } from '../collections/MessageCollection.js';
import { MailDraftError, MailDraftService } from '../mail-drafts.js';
import { EmailAccount } from '../models/EmailAccount.js';
import { MessagingEndpoint } from '../models/MessagingEndpoint.js';
import { PersonaMessageRoute } from '../models/PersonaMessageRoute.js';
import { TelegramAccount } from '../models/TelegramAccount.js';
import {
  MANAGE_MESSAGE_CREDENTIALS_PERMISSION,
  MANAGE_MESSAGE_ROUTES_PERMISSION,
  messagingPrincipalFromPermissions,
  SEND_MESSAGES_PERMISSION,
} from '../permissions.js';
import {
  getMessagingProvider,
  listMessagingProviders,
  registerMessagingProvider,
} from '../providers.js';
import { MessagingSettingsService } from '../services/MessagingSettingsService.js';
import { PersonaMessagingService } from '../services/PersonaMessagingService.js';
import { messagingFeedbackPresentation } from '../svelte/feedback-provenance.js';

describe('messaging provider contract', () => {
  it('publishes setup fields without credential values and reserves SMS', () => {
    const telegram = getMessagingProvider('telegram');
    expect(telegram?.credentialFields).toEqual([
      expect.objectContaining({ id: 'botToken', type: 'password' }),
    ]);
    expect(telegram).not.toHaveProperty('credentials');
    expect(
      listMessagingProviders().map((provider) => provider.id),
    ).not.toContain('sms');
    expect(getMessagingProvider('sms')).toMatchObject({
      channel: 'sms',
      available: false,
    });
  });

  it('accepts a concrete SMS provider without changing route models', () => {
    const unregister = registerMessagingProvider({
      id: 'test-sms',
      label: 'Test SMS',
      channel: 'sms',
      available: true,
      configurationFields: [],
      credentialFields: [
        { id: 'token', label: 'Token', type: 'password', required: true },
      ],
      endpointFields: [
        {
          id: 'phoneNumber',
          label: 'Phone number',
          type: 'string',
          required: true,
        },
      ],
      createSender: async () => ({
        providerType: 'test-sms',
        isReady: () => true,
        send: async () => ({ success: true, sentAt: new Date() }),
      }),
    });
    try {
      expect(getMessagingProvider('test-sms')).toMatchObject({
        channel: 'sms',
        available: true,
      });
    } finally {
      unregister();
    }
  });

  it('masks the provider-defined Zulip destination', () => {
    const endpoint = new MessagingEndpoint({
      channel: 'zulip',
      address: JSON.stringify({ type: 'stream', to: 'engineering' }),
    });

    expect(endpoint.getMaskedAddress()).toBe('••••ring');
  });
});

describe('PersonaMessagingService', () => {
  let db: DatabaseInterface;

  beforeEach(async () => {
    db = await getTestDatabase({ type: 'sqlite', url: ':memory:' });
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    await db.close?.();
  });

  it('persists and sends through the persona default Telegram route', async () => {
    const request = vi.fn(
      async () =>
        new Response(JSON.stringify({ ok: true, result: { message_id: 42 } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    );
    vi.stubGlobal('fetch', request);

    const tenantId = crypto.randomUUID();
    const personaId = crypto.randomUUID();
    await withTenant({ tenantId }, async () => {
      const account = new TelegramAccount({
        db,
        tenantId,
        name: 'My bot',
        // Deprecated plaintext fallback is used only to keep this transport
        // integration test independent from the smrt-secrets key fixture.
        settings: JSON.stringify({ botToken: '12345:test_token' }),
      });
      await account.initialize();
      await account.save();

      const endpoint = new MessagingEndpoint({
        db,
        tenantId,
        label: 'Me',
        channel: 'telegram',
        address: JSON.stringify({ chatId: '987', threadId: '12' }),
      });
      await endpoint.initialize();
      await endpoint.save();
      if (!account.id || !endpoint.id) throw new Error('Test setup failed');

      const route = new PersonaMessageRoute({
        db,
        tenantId,
        personaId,
        accountId: account.id,
        endpointId: endpoint.id,
        purpose: 'default',
        priority: 10,
      });
      await route.initialize();
      await route.save();

      const service = new PersonaMessagingService({
        db,
        tenantId,
        principal: messagingPrincipalFromPermissions(
          [SEND_MESSAGES_PERMISSION],
          { tenantId },
        ),
      });
      const result = await service.send({
        personaId,
        body: 'Build finished.',
      });

      expect(result.delivery).toMatchObject({
        success: true,
        providerMessageId: '42',
      });
      expect(request).toHaveBeenCalledOnce();
      const [url, init] = request.mock.calls[0];
      expect(String(url)).toContain('/sendMessage');
      expect(JSON.parse(String(init?.body))).toEqual({
        chat_id: '987',
        text: 'Build finished.',
        message_thread_id: 12,
      });

      const messages = await MessageCollection.create({ db });
      const persisted = await messages.get({ id: result.messageId });
      expect(persisted).toMatchObject({
        personaId,
        endpointId: endpoint.id,
        sendStatus: 'sent',
      });
    });
  });

  it('rejects a principal without messages.send', async () => {
    const tenantId = crypto.randomUUID();
    const service = new PersonaMessagingService({
      db,
      tenantId,
      principal: messagingPrincipalFromPermissions([], { tenantId }),
    });
    await expect(
      service.send({ personaId: crypto.randomUUID(), body: 'Nope' }),
    ).rejects.toThrow("Missing required permission 'messages.send'");
  });

  it('requires proof that a routed persona belongs to the tenant', async () => {
    const tenantId = crypto.randomUUID();
    const personaId = crypto.randomUUID();
    await withTenant({ tenantId }, async () => {
      const account = new TelegramAccount({
        db,
        tenantId,
        name: 'Bot',
      });
      await account.initialize();
      await account.save();
      const endpoint = new MessagingEndpoint({
        db,
        tenantId,
        label: 'Owner',
        channel: 'telegram',
        address: JSON.stringify({ chatId: '123' }),
      });
      await endpoint.initialize();
      await endpoint.save();
      if (!account.id || !endpoint.id) throw new Error('Test setup failed');

      const denied = new MessagingSettingsService({
        db,
        tenantId,
        principal: messagingPrincipalFromPermissions(
          [MANAGE_MESSAGE_ROUTES_PERMISSION],
          { tenantId },
        ),
        resolvePersonaTenantId: async () => 'another-tenant',
      });
      await expect(
        denied.saveRoute({
          personaId,
          accountId: account.id,
          endpointId: endpoint.id,
        }),
      ).rejects.toThrow('Messaging persona was not found in this tenant');

      const allowed = new MessagingSettingsService({
        db,
        tenantId,
        principal: messagingPrincipalFromPermissions(
          [MANAGE_MESSAGE_ROUTES_PERMISSION],
          { tenantId },
        ),
        resolvePersonaTenantId: async () => tenantId,
      });
      const route = await allowed.saveRoute({
        personaId,
        accountId: account.id,
        endpointId: endpoint.id,
      });
      expect(route).toMatchObject({ personaId, tenantId, purpose: 'default' });

      const settings = await allowed.list(personaId);
      expect(settings.endpoints[0]).toMatchObject({
        maskedAddress: '••••',
      });
      expect(settings.endpoints[0]).not.toHaveProperty('address');
    });
  });

  it('rejects invalid provider field types before persistence', async () => {
    const unregister = registerMessagingProvider({
      id: 'typed-test',
      label: 'Typed test provider',
      channel: 'sms',
      available: true,
      configurationFields: [],
      credentialFields: [],
      endpointFields: [
        {
          id: 'count',
          label: 'Count',
          type: 'number',
          required: true,
        },
        {
          id: 'enabled',
          label: 'Enabled',
          type: 'boolean',
          required: true,
        },
        {
          id: 'mode',
          label: 'Mode',
          type: 'select',
          required: true,
          options: [{ value: 'direct', label: 'Direct' }],
        },
      ],
    });
    const tenantId = crypto.randomUUID();
    const settings = new MessagingSettingsService({
      db,
      tenantId,
      principal: messagingPrincipalFromPermissions(
        [MANAGE_MESSAGE_ROUTES_PERMISSION],
        { tenantId },
      ),
      resolvePersonaTenantId: async () => tenantId,
    });

    try {
      await expect(
        settings.saveEndpoint({
          label: 'Bad number',
          providerId: 'typed-test',
          address: { count: Number.NaN, enabled: true, mode: 'direct' },
        }),
      ).rejects.toThrow('Count must be a finite number in endpoint');
      await expect(
        settings.saveEndpoint({
          label: 'Bad boolean',
          providerId: 'typed-test',
          address: { count: 1, enabled: 'true', mode: 'direct' },
        }),
      ).rejects.toThrow('Enabled must be a boolean in endpoint');
      await expect(
        settings.saveEndpoint({
          label: 'Bad option',
          providerId: 'typed-test',
          address: { count: 1, enabled: true, mode: 'broadcast' },
        }),
      ).rejects.toThrow('Mode has an invalid option in endpoint');
    } finally {
      unregister();
    }
  });

  it('attaches presentation to authorized account refusals without changing stored accounts', async () => {
    const tenantId = crypto.randomUUID();
    const providerId = 'refusal-proof';
    const unregister = registerMessagingProvider({
      id: providerId,
      label: 'Refusal fixture',
      channel: 'sms',
      available: true,
      configurationFields: [],
      credentialFields: [
        {
          id: 'credential',
          label: 'Credential',
          required: true,
          type: 'password',
        },
      ],
      endpointFields: [],
    });
    try {
      await withTenant({ tenantId }, async () => {
        const account = new EmailAccount({
          db,
          tenantId,
          name: 'Original',
          providerType: 'imap',
        });
        await account.initialize();
        await account.save();
        const collection = await AccountCollection.create({ db });
        const before = (await collection.list({ where: { tenantId } })).map(
          (row) => row.toJSON(),
        );
        const settings = new MessagingSettingsService({
          db,
          tenantId,
          principal: messagingPrincipalFromPermissions(
            [MANAGE_MESSAGE_CREDENTIALS_PERMISSION],
            { tenantId },
          ),
          resolvePersonaTenantId: async () => tenantId,
        });
        const input = { name: 'Rejected edit', configuration: {} };
        const cases = [
          [
            { ...input, id: account.id, providerId: 'imap' },
            "Provider 'imap' is not available.",
            'messages.feedback.provider_unavailable',
          ],
          [
            { ...input, providerId: 'unregistered-r34' },
            "Unknown messaging provider 'unregistered-r34'.",
            'messages.feedback.unknown_provider',
          ],
          [
            { ...input, providerId },
            'Credentials are required for new Refusal fixture accounts.',
            'messages.feedback.new_account_credentials_required',
          ],
        ] as const;
        for (const [payload, message, key] of cases) {
          const cause = await settings
            .saveAccount(payload)
            .catch((error: unknown) => error);
          expect(cause).toBeInstanceOf(Error);
          if (!(cause instanceof Error))
            throw new Error('Expected service refusal');
          expect(cause.message).toBe(message);
          expect(cause.name).toBe('Error');
          expect(messagingFeedbackPresentation(cause)).toMatchObject({
            kind: 'template',
            key,
          });
          expect(JSON.stringify(cause)).toBe('{}');
        }
        const cause = await settings
          .saveAccount({
            ...input,
            providerId,
            configuration: { unknown: 'fixture-value' },
          })
          .catch((error: unknown) => error);
        if (!(cause instanceof Error))
          throw new Error('Expected service refusal');
        expect(cause.message).toBe("Unknown configuration field 'unknown'.");
        expect(messagingFeedbackPresentation(cause)).toEqual({
          kind: 'unknown-field',
          group: 'configuration',
          fieldId: 'unknown',
        });
        expect(
          (await collection.list({ where: { tenantId } })).map((row) =>
            row.toJSON(),
          ),
        ).toEqual(before);
      });
    } finally {
      unregister();
    }
  });

  it('preserves owned draft error status and leaves a caller-created lookalike literal', async () => {
    const result = await new MailDraftService({ db })
      .submit(crypto.randomUUID())
      .catch((cause: unknown) => cause);
    expect(result).toBeInstanceOf(MailDraftError);
    if (!(result instanceof MailDraftError))
      throw new Error('Expected a draft error');
    expect(result).toMatchObject({
      name: 'MailDraftError',
      message: 'Draft not found.',
      status: 404,
    });
    expect(messagingFeedbackPresentation(result)).toMatchObject({
      kind: 'template',
      key: 'messages.feedback.draft_not_found',
    });
    expect(JSON.parse(JSON.stringify(result))).toEqual({
      name: 'MailDraftError',
      status: 404,
    });
    expect(
      messagingFeedbackPresentation(
        new MailDraftError(result.message, result.status),
      ),
    ).toBeUndefined();
  });

  it('rejects receive-only accounts when saving an outbound route', async () => {
    const tenantId = crypto.randomUUID();
    const personaId = crypto.randomUUID();

    await withTenant({ tenantId }, async () => {
      const account = new EmailAccount({
        db,
        tenantId,
        name: 'Inbound mailbox',
        providerType: 'imap',
      });
      await account.initialize();
      await account.save();
      const endpoint = new MessagingEndpoint({
        db,
        tenantId,
        label: 'Owner',
        channel: 'email',
        address: JSON.stringify({ email: 'owner@example.com' }),
      });
      await endpoint.initialize();
      await endpoint.save();
      if (!account.id || !endpoint.id) throw new Error('Test setup failed');

      const settings = new MessagingSettingsService({
        db,
        tenantId,
        principal: messagingPrincipalFromPermissions(
          [MANAGE_MESSAGE_ROUTES_PERMISSION],
          { tenantId },
        ),
        resolvePersonaTenantId: async () => tenantId,
      });

      await expect(
        settings.saveRoute({
          personaId,
          accountId: account.id,
          endpointId: endpoint.id,
        }),
      ).rejects.toThrow(
        'Messaging account provider is not available for outbound delivery.',
      );
    });
  });
});
