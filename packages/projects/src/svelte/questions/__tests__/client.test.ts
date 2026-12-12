import { randomUUID } from 'node:crypto';
import { getTestDatabase } from '@happyvertical/smrt-core';
import { disableTenancy, enableTenancy } from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PROJECT_QUESTION_OTHER_OPTION_ID } from '../../../project-governance-types.js';
import { PROJECT_QUESTION_OPERATIONS } from '../../../questions/operations.js';
import { ProjectQuestionsService } from '../../../questions/service.js';
import { createProjectQuestionSurface } from '../../../questions/surface.js';
import type { ProjectQuestionContext } from '../../../questions/types.js';
import { OTHER_OPTION_ID } from '../actions.js';
import {
  createProjectQuestionsRestClient,
  PROJECT_QUESTION_CLIENT_ROUTES,
} from '../client.js';

const alice: ProjectQuestionContext = {
  tenantId: '11111111-1111-4111-8111-111111111111',
  actor: { type: 'user', id: '33333333-3333-4333-8333-333333333333' },
};

describe('question screen client', () => {
  it('has exactly the registry operations and their routes', () => {
    expect(PROJECT_QUESTION_CLIENT_ROUTES).toEqual(
      Object.fromEntries(
        PROJECT_QUESTION_OPERATIONS.map(({ name, http }) => [
          name,
          [http.method, http.path],
        ]),
      ),
    );
    expect(
      Object.keys(createProjectQuestionsRestClient({ basePath: '' })).sort(),
    ).toEqual(PROJECT_QUESTION_OPERATIONS.map(({ name }) => name).sort());
    expect(OTHER_OPTION_ID).toBe(PROJECT_QUESTION_OTHER_OPTION_ID);
  });

  it('reports a lost connection and never resolves a dot segment', async () => {
    const client = createProjectQuestionsRestClient({
      basePath: '/api',
      fetch: async () => {
        throw new TypeError('offline');
      },
    });
    await expect(client.list()).rejects.toMatchObject({ code: 'network' });
    await expect(client.get({ questionId: '..' })).rejects.toMatchObject({
      code: 'invalid',
    });
  });

  describe('against the REST adapter', () => {
    let db: DatabaseInterface;
    beforeEach(async () => {
      enableTenancy();
      db = await getTestDatabase({ type: 'sqlite' });
    });
    afterEach(async () => {
      disableTenancy();
      await db.close?.();
    });

    async function connect(context: ProjectQuestionContext | null = alice) {
      let fail = true;
      const service = await ProjectQuestionsService.create(
        { db },
        {
          authorize: () => true,
          onAnswer: async () => {
            if (fail) {
              fail = false;
              throw new Error('not yet');
            }
          },
        },
      );
      const surface = createProjectQuestionSurface({
        service: () => service,
        permit: () => true,
      });
      return createProjectQuestionsRestClient({
        basePath: 'https://host.test/api/',
        fetch: async (input, init) => {
          const url = new URL(String(input));
          return surface.rest(new Request(url, init), {
            path: url.pathname.slice('/api'.length),
            context,
          });
        },
      });
    }

    it('drives every operation', async () => {
      const client = await connect();
      const target = { type: '@acme/app:Asset', id: randomUUID() };
      const { question } = await client.ask({
        target,
        prompt: 'Ship it?',
        waiting: { urgency: 'high', brief: 'Ready.', recommendation: 'Yes' },
      });
      expect((await client.count({ target })).waiting).toBe(1);
      const listed = await client.list({
        status: 'pending',
        waitingOnly: true,
        target,
        limit: 10,
        offset: 0,
      });
      expect(listed.items.map((item) => item.id)).toEqual([question.id]);

      const answered = await client.answer({
        questionId: question.id,
        expectedRevision: question.revision,
        selectedOptionId: 'recommended',
        requestKey: 'one',
      });
      expect(answered.question.effect?.status).toBe('failed');
      const retried = await client.retryEffect({ questionId: question.id });
      expect(retried.question.effect?.status).toBe('done');

      const reopened = await client.reopen({
        questionId: question.id,
        expectedRevision: answered.question.revision,
      });
      const assigned = await client.assign({
        questionId: question.id,
        expectedRevision: reopened.question.revision,
        owner: alice.actor,
      });
      const dismissed = await client.dismiss({
        questionId: question.id,
        expectedRevision: assigned.question.revision,
        note: 'No longer needed',
      });
      expect(dismissed.question.status).toBe('dismissed');
      expect(
        (await client.get({ questionId: question.id })).question.status,
      ).toBe('dismissed');
      const { entries } = await client.history({ questionId: question.id });
      expect(entries.map((entry) => entry.action)).toEqual([
        'created',
        'answered',
        'reopened',
        'assigned',
        'dismissed',
      ]);

      await expect(
        client.reopen({ questionId: question.id, expectedRevision: 1 }),
      ).rejects.toMatchObject({ code: 'conflict', status: 409 });
    });

    it('maps an anonymous caller to unauthenticated', async () => {
      const client = await connect(null);
      await expect(client.list()).rejects.toMatchObject({
        code: 'unauthenticated',
        status: 401,
      });
    });
  });
});
