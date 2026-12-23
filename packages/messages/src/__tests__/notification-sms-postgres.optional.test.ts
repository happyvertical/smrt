import {
  assertMigrationAccepted,
  type DatabaseInterface,
  migrateSmrtSchemas,
} from '@happyvertical/smrt-core/migrations';
import { getTestDatabase } from '@happyvertical/smrt-core/testing';
import { withTenant } from '@happyvertical/smrt-tenancy';
import { isPostgresAvailable } from '@happyvertical/smrt-vitest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  Account,
  EmailAccount,
  NotificationOptOutService,
  NotificationOutboxService,
} from '../index.js';
import priorOutboxDdl from './helpers/notification-outbox-0.80.0-postgres-ddl.json';
import { withScratchDatabase } from './helpers/postgres-scratch.js';

const describePostgres = isPostgresAvailable() ? describe : describe.skip;

describePostgres(
  'protected SMS additive PostgreSQL migration',
  { timeout: 120_000 },
  () => {
    const scratch = withScratchDatabase(beforeEach, afterEach);
    const migrate = (db: DatabaseInterface, tables: string[]) =>
      migrateSmrtSchemas({
        db,
        tables,
        packageName: 'notification-sms-fixture',
        name: `notification_sms_${crypto.randomUUID().replaceAll('-', '')}`,
        postgresSafe: true,
        requireComplete: true,
      });

    it('upgrades the exact 0.80.0 email schema, preserves rows and replays with zero DDL', async () => {
      const db = scratch.track(
        await getTestDatabase({
          type: 'postgres',
          url: scratch.url(),
          classes: [],
          includeSystemTables: false,
        }),
      );
      assertMigrationAccepted(await migrate(db, ['accounts', 'messages']));
      // Captured from getPendingSchemaStatements() against the public
      // @happyvertical/smrt-messages@0.80.0 dist entry, with both outbox tables
      // selected, on PostgreSQL. The fixture includes the old physical indexes.
      for (const sql of priorOutboxDdl) await db.query(sql);
      const tenantId = crypto.randomUUID();
      const recipientUserId = crypto.randomUUID();
      const accountIds = await withTenant({ tenantId }, async () => {
        const email = new EmailAccount({
          db,
          tenantId,
          name: 'Old sender',
          providerType: 'smtp',
        });
        const sms = new Account({
          db,
          tenantId,
          name: 'SMS sender',
          channelType: 'sms',
          providerType: 'capture',
        });
        for (const account of [email, sms]) {
          await account.initialize();
          await account.save();
        }
        return { email: email.id as string, sms: sms.id as string };
      });
      const deliveryId = crypto.randomUUID();
      const optedOutId = crypto.randomUUID();
      const before = new Date('2026-12-19T12:00:00Z');
      await db.query(
        `INSERT INTO notification_deliveries
      (id, slug, tenant_id, recipient_user_id, channel, source_ref, kind, account_id,
        recipient_address, subject, text_body, href, next_attempt_at, status,
        delivered_at, provider_message_id, attempts)
      VALUES (?, ?, ?, ?, 'email', 'quote:v0', 'quote.approved', ?, ?, ?, ?, ?, ?, 'sent', ?, ?, 1)`,
        deliveryId,
        deliveryId,
        tenantId,
        recipientUserId,
        accountIds.email,
        'user@example.test',
        'Legacy email',
        'Legacy text.',
        'https://fixture.example.test/quote',
        before.toISOString(),
        before,
        'smtp-id',
      );
      await db.query(
        `INSERT INTO notification_opt_outs
      (id, slug, tenant_id, recipient_user_id, channel, scope, opted_out_at, updated_by)
      VALUES (?, ?, ?, ?, 'email', '*', ?, 'system')`,
        optedOutId,
        optedOutId,
        tenantId,
        recipientUserId,
        before,
      );

      const oldDelivery = await db.get('notification_deliveries', {
        id: deliveryId,
      });
      const oldPreference = await db.get('notification_opt_outs', {
        id: optedOutId,
      });
      const tables = ['notification_deliveries', 'notification_opt_outs'];
      const upgraded = await migrate(db, tables);
      assertMigrationAccepted(upgraded);
      expect(upgraded.applied).toBe(true);
      expect(
        upgraded.statements.filter((sql) => /ADD COLUMN/iu.test(sql)),
      ).toHaveLength(3);
      expect(
        upgraded.statements.every((sql) => !/DROP|RENAME/iu.test(sql)),
      ).toBe(true);
      expect(
        await db.get('notification_deliveries', { id: deliveryId }),
      ).toEqual({
        ...oldDelivery,
        sms_accepted_at: null,
        sms_provider_message_id: null,
        sms_correlation_id: null,
      });
      expect(await db.get('notification_opt_outs', { id: optedOutId })).toEqual(
        oldPreference,
      );
      const replay = await migrate(db, tables);
      assertMigrationAccepted(replay);
      expect(replay.applied).toBe(false);
      expect(replay.statements).toEqual([]);

      const outbox = new NotificationOutboxService({
        db,
        linkBaseUrl: 'https://fixture.example.test',
        resolveRecipient: ({ channel }) => ({
          address: channel === 'sms' ? '+14165550123' : 'user@example.test',
        }),
        resolveSenderAccountId: () => accountIds.email,
        now: () => before,
        sms: {
          resolveSenderAccountId: () => accountIds.sms,
          dispatchPolicies: {
            fixture: {
              authorize: () => true,
              materialize: () => 'Stub message',
            },
          },
          transport: {
            send: async () => ({
              status: 'accepted',
              providerMessageId: 'sms-id',
            }),
          },
        },
      });
      expect(
        await new NotificationOptOutService({ db }).isOptedOut({
          tenantId,
          recipientUserId,
          channel: 'email',
          scope: '*',
        }),
      ).toBe(true);
      const old = await outbox.enqueueEmail({
        tenantId,
        recipientUserId,
        sourceRef: 'quote:v0',
        kind: 'quote.approved',
        subject: 'Ignored duplicate',
        text: 'Ignored duplicate',
        path: '/quote',
      });
      expect(old).toMatchObject({
        created: false,
        delivery: { id: deliveryId, status: 'sent', deliveredAt: before },
      });

      const { delivery } = await outbox.enqueueSms({
        tenantId,
        recipientUserId,
        sourceRef: 'quote:v0',
        requiredDispatchPolicy: 'fixture',
        authorizationRef: 'approval:v0',
      });
      expect(await outbox.dispatchDue({ tenantIds: [tenantId] })).toMatchObject(
        {
          leased: 1,
          outcomes: [{ deliveryId: delivery.id, outcome: 'accepted' }],
        },
      );
      const receipt = {
        tenantId,
        accountId: accountIds.sms,
        providerMessageId: 'sms-id',
        status: 'delivered' as const,
      };
      const results = await Promise.all([
        outbox.applySmsReceipt(receipt),
        outbox.applySmsReceipt(receipt),
      ]);
      expect(results.sort()).toEqual([false, true]);
      expect(
        await db.get('notification_deliveries', { id: delivery.id }),
      ).toMatchObject({
        status: 'delivered',
        sms_provider_message_id: 'sms-id',
      });
    });
  },
);
