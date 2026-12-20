import { randomUUID } from 'node:crypto';
import { getTestDatabase } from '@happyvertical/smrt-core';
import {
  disableTenancy,
  enableTenancy,
  withTenant,
} from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProjectQuestionAssetResolver } from '../questions/media.js';
import {
  ProjectQuestionsService,
  projectQuestionErrorCode,
} from '../questions/service.js';
import type {
  ProjectQuestionAnswerEffect,
  ProjectQuestionAuthorizer,
  ProjectQuestionContext,
  ProjectQuestionEffectRequest,
  ProjectQuestionsServiceOptions,
} from '../questions/types.js';
import {
  createProjectQuestionsAttentionSource,
  ProjectGovernanceEventCollection,
  ProjectQuestionCollection,
} from '../questions.js';
import { ProjectGovernanceService } from '../services/project-governance-service.js';

const tenantA = '11111111-1111-4111-8111-111111111111';
const tenantB = '99999999-9999-4999-8999-999999999999';
const owner: ProjectQuestionContext = {
  tenantId: tenantA,
  actor: { type: 'user', id: '33333333-3333-4333-8333-333333333333' },
};
const agent: ProjectQuestionContext = {
  tenantId: tenantA,
  actor: { type: 'agent', id: 'agent-1' },
};
const intruder: ProjectQuestionContext = {
  tenantId: tenantB,
  actor: { type: 'user', id: '44444444-4444-4444-8444-444444444444' },
};
const automation: ProjectQuestionContext = {
  tenantId: tenantA,
  actor: { type: 'system', id: 'pipeline-trigger' },
};
const externalProjectRef = {
  product: 'work',
  tenantId: tenantB,
  projectId: 'downstream-project',
  projectTypeKey: 'future-type',
};
const asset = { type: '@acme/app:Asset', id: randomUUID() };
const request = { type: '@acme/app:AccessRequest', id: randomUUID() };
const allow: ProjectQuestionAuthorizer = () => true;
const waiting = {
  urgency: 'urgent' as const,
  brief: 'Pick the hero image.',
  recommendation: 'Use the first one.',
};

const assets: Record<string, { tenantId: string; mimeType: string }> = {
  picture: { tenantId: tenantA, mimeType: 'image/png' },
  model: { tenantId: tenantA, mimeType: 'model/gltf-binary' },
  song: { tenantId: tenantA, mimeType: 'audio/mpeg' },
  foreign: { tenantId: tenantB, mimeType: 'image/png' },
};
const resolveAsset: ProjectQuestionAssetResolver = async ({ assetId }) =>
  assets[assetId]
    ? { ...assets[assetId], fileName: `${assetId}.bin`, revision: 'r1' }
    : null;

describe.each([
  'sqlite',
  'pglite',
] as const)('ProjectQuestionsService (%s)', (type) => {
  let db: DatabaseInterface;

  beforeEach(async () => {
    db = await getTestDatabase({ type, url: ':memory:' });
    enableTenancy();
  });

  afterEach(async () => {
    disableTenancy();
    await db.close?.();
  });

  const service = (options: ProjectQuestionsServiceOptions = {}) =>
    ProjectQuestionsService.create(
      { db },
      { authorize: allow, resolveAsset, ...options },
    );

  const choices = [
    {
      id: 'a',
      label: 'First',
      recommended: true,
      media: { assetId: 'picture' },
    },
    { id: 'b', label: 'Second', media: { assetId: 'model', label: '3D' } },
  ];

  it('refuses every operation without an authorizer or when not exactly true', async () => {
    const open = await service();
    const { question } = await open.ask(owner, {
      target: asset,
      prompt: 'Ship?',
    });
    const authorizers = [
      undefined,
      (() => false) as ProjectQuestionAuthorizer,
      (() => 'yes') as unknown as ProjectQuestionAuthorizer,
    ];
    for (const authorize of authorizers) {
      const closed = await service({ authorize });
      const id = { questionId: question.id, expectedRevision: 1 };
      for (const attempt of [
        () => closed.ask(owner, { target: asset, prompt: 'x' }),
        () => closed.get(owner, question.id),
        () => closed.list(owner),
        () => closed.count(owner),
        () => closed.answer(owner, { ...id, answer: 'y' }),
        () => closed.dismiss(owner, { ...id, note: 'n' }),
        () => closed.reopen(owner, id),
        () => closed.assign(owner, { ...id, owner: null }),
        () => closed.history(owner, question.id),
        () => closed.retryEffect(owner, { questionId: question.id }),
      ])
        await expect(attempt()).rejects.toThrow(/authoriz|cannot change/i);
    }
    expect((await open.get(owner, question.id)).revision).toBe(1);
  });

  it('denies another tenant every read and write', async () => {
    const onAnswer = vi.fn();
    const questions = await service({ onAnswer });
    const { question } = await questions.ask(agent, {
      target: asset,
      prompt: 'Pick one',
      options: choices,
      waiting,
      requestKey: 'k',
    });
    const id = { questionId: question.id, expectedRevision: 1 };
    for (const attempt of [
      () => questions.get(intruder, question.id),
      () => questions.answer(intruder, { ...id, selectedOptionId: 'a' }),
      () => questions.dismiss(intruder, { ...id, note: 'n' }),
      () => questions.reopen(intruder, id),
      () => questions.assign(intruder, { ...id, owner: null }),
      () => questions.history(intruder, question.id),
      () => questions.retryEffect(intruder, { questionId: question.id }),
    ])
      await expect(attempt()).rejects.toThrow(/not found/i);
    expect(await questions.list(intruder, { status: 'all' })).toEqual({
      items: [],
      total: 0,
    });
    expect(await questions.count(intruder)).toEqual({
      questions: 0,
      waiting: 0,
    });
    // An ambient tenant cannot be overridden by the supplied one.
    await expect(
      withTenant({ tenantId: tenantB }, () => questions.list(owner)),
    ).rejects.toThrow();
    // The same request key in another tenant is a different question.
    assets.picture.tenantId = tenantB;
    assets.model.tenantId = tenantB;
    const other = await questions.ask(intruder, {
      target: asset,
      prompt: 'Pick one',
      requestKey: 'k',
    });
    assets.picture.tenantId = tenantA;
    assets.model.tenantId = tenantA;
    expect(other.replay).toBe(false);
    expect(other.question.id).not.toBe(question.id);
    expect(onAnswer).not.toHaveBeenCalled();
  });

  it('preserves a stored question on duplicate explicit library creates', async () => {
    const collection = await ProjectQuestionCollection.create({ db });
    const questions = await service();
    const questionId = await withTenant({ tenantId: tenantA }, async () => {
      const key = { slug: 'original-question', context: 'review' };
      const original = {
        ...key,
        metaType: asset.type,
        metaId: asset.id,
        ownerType: 'user' as const,
        ownerId: owner.actor.id,
        prompt: 'Original question?',
        externalProjectRef: JSON.stringify(externalProjectRef),
      };
      const first = await collection.create(original);
      if (!first.id) throw new Error('Expected a saved question');
      const id = first.id;
      const load = () => collection.get(id, { cache: false });
      const rejection = await collection
        .create({
          ...key,
          metaType: request.type,
          metaId: request.id,
          ownerType: 'agent',
          ownerId: agent.actor.id,
          prompt: 'Replacement question?',
          externalProjectRef: JSON.stringify({
            ...externalProjectRef,
            projectId: 'other-project',
          }),
        })
        .then(
          () => null,
          (error: unknown) => error,
        );

      // Check the durable original by ID before checking the error response.
      const expected = { id, tenantId: tenantA, ...original };
      expect(await load()).toMatchObject(expected);
      expect(rejection).toMatchObject({ code: 'VALIDATION_UNIQUE_CONSTRAINT' });
      await expect(collection.create(original)).rejects.toMatchObject({
        code: 'VALIDATION_UNIQUE_CONSTRAINT',
      });
      expect(await load()).toMatchObject(expected);
      expect(await collection.list()).toHaveLength(1);
      return id;
    });

    const answer = await questions.answer(owner, {
      questionId,
      expectedRevision: 1,
      answer: 'Reviewed.',
    });
    expect(answer.question).toMatchObject({
      id: questionId,
      target: asset,
      owner: owner.actor,
      externalProjectRef,
    });
    const input = { target: asset, prompt: 'Review again?' };
    const first = await questions.ask(owner, input);
    const second = await questions.ask(owner, input);
    expect(second.question.id).not.toBe(first.question.id);
  });

  it('persists optional correlation and only replays an identical authorized ask', async () => {
    const authorize = vi.fn(allow);
    const questions = await service({ authorize });
    const input = {
      target: asset,
      prompt: 'Review this',
      requestKey: 'correlation',
    };
    const unlinked = await questions.ask(owner, input);
    expect(unlinked.question).not.toHaveProperty('externalProjectRef');
    expect(await questions.ask(owner, input)).toEqual({
      question: unlinked.question,
      replay: true,
    });
    await expect(
      questions.ask(owner, { ...input, externalProjectRef }),
    ).rejects.toThrow(/different question/);

    const linked = { ...input, requestKey: 'linked', externalProjectRef };
    const { question } = await questions.ask(owner, linked);
    expect(authorize).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'ask', externalProjectRef }),
    );
    const { id } = question;
    expect(await questions.get(owner, id)).toEqual(question);
    expect(await questions.ask(owner, linked)).toEqual({
      question,
      replay: true,
    });
    await expect(
      questions.ask(owner, {
        ...linked,
        externalProjectRef: { ...externalProjectRef, tenantId: tenantA },
      }),
    ).rejects.toThrow(/different question/);
    await expect(
      questions.ask(owner, { ...linked, externalProjectRef: undefined }),
    ).rejects.toThrow(/different question/);
    await expect(
      questions.ask(owner, {
        ...linked,
        requestKey: 'malformed',
        externalProjectRef: { ...externalProjectRef, projectId: '/wrong' },
      }),
    ).rejects.toThrow(/external project reference/i);
    await expect(questions.get(intruder, id)).rejects.toThrow(/not found/);
    authorize.mockImplementation((request) => request.action !== 'read');
    await expect(questions.ask(owner, linked)).rejects.toThrow(/cannot change/);
    authorize.mockImplementation(allow);

    const collection = await ProjectQuestionCollection.create({ db });
    await withTenant({ tenantId: tenantA }, async () => {
      const stored = await collection.get(id);
      expect(stored?.getExternalProjectRef()).toEqual(externalProjectRef);
      Object.assign(stored as object, { externalProjectRef: null });
      await expect(stored?.save()).rejects.toHaveProperty(
        'cause.message',
        'Project question correlation cannot change after ask.',
      );
    });
    expect((await questions.get(owner, id)).externalProjectRef).toEqual(
      externalProjectRef,
    );

    const [left, right] = await Promise.allSettled([
      questions.ask(owner, { ...linked, requestKey: 'race' }),
      questions.ask(owner, {
        ...linked,
        requestKey: 'race',
        externalProjectRef: { ...externalProjectRef, projectId: 'other' },
      }),
    ]);
    const [winner, loser] =
      left.status === 'fulfilled' ? [left, right] : [right, left];
    expect(loser).toMatchObject({
      status: 'rejected',
      reason: expect.objectContaining({
        name: 'ProjectGovernanceConflictError',
      }),
    });
    if (winner.status !== 'fulfilled') throw winner.reason;
    const winningQuestion = winner.value.question;
    expect(await questions.get(owner, winningQuestion.id)).toEqual(
      winningQuestion,
    );
    expect(await questions.history(owner, winningQuestion.id)).toHaveLength(1);
  });

  it('deduplicates automated attempts independently and supersedes by authorized revision', async () => {
    const authorize = vi.fn(allow);
    const questions = await service({ authorize });
    const input = {
      target: asset,
      prompt: 'Review attempt 1',
      cause: 'run-1:render',
      attempt: '1',
      waiting,
    };
    await expect(questions.askForAttempt(owner, input)).rejects.toThrow(
      /automation actor/i,
    );
    await expect(
      questions.askForAttempt(automation, { ...input, attempt: '' }),
    ).rejects.toThrow(/automation attempt/i);
    await expect(
      questions.askForAttempt(automation, {
        ...input,
        waiting: { ...waiting, brief: '' },
      }),
    ).rejects.toThrow(/brief/);
    const historyFailure = vi
      .spyOn(ProjectGovernanceEventCollection.prototype, 'create')
      .mockRejectedValueOnce(new Error('Fixture history failure'));
    try {
      await expect(questions.askForAttempt(automation, input)).rejects.toThrow(
        'Fixture history failure',
      );
    } finally {
      historyFailure.mockRestore();
    }
    expect((await questions.list(owner)).items).toEqual([]);
    const attempts = await Promise.all([
      questions.askForAttempt(automation, input),
      questions.askForAttempt(automation, input),
    ]);
    expect(attempts.map((entry) => entry.replay).sort()).toEqual([false, true]);
    const { question } = attempts[0];
    expect(attempts.every((entry) => entry.question.id === question.id)).toBe(
      true,
    );
    expect(await questions.askForAttempt(automation, input)).toEqual({
      question,
      replay: true,
    });
    const revision = {
      questionId: question.id,
      expectedRevision: question.revision,
    };
    await expect(questions.supersede(owner, revision)).rejects.toThrow(
      /automation actor/i,
    );
    await expect(
      questions.supersede({ ...automation, tenantId: tenantB }, revision),
    ).rejects.toThrow(/not found/);
    await expect(
      questions.supersede(automation, {
        ...revision,
        expectedRevision: question.revision + 1,
      }),
    ).rejects.toThrow(/changed/);
    authorize.mockImplementation((request) => request.action !== 'supersede');
    await expect(questions.supersede(automation, revision)).rejects.toThrow(
      /cannot change/,
    );
    expect((await questions.get(owner, question.id)).status).toBe('open');
    authorize.mockImplementation(allow);
    const supersedeFailure = vi
      .spyOn(ProjectGovernanceEventCollection.prototype, 'create')
      .mockRejectedValueOnce(new Error('Fixture history failure'));
    try {
      await expect(questions.supersede(automation, revision)).rejects.toThrow(
        'Fixture history failure',
      );
    } finally {
      supersedeFailure.mockRestore();
    }
    expect(await questions.get(owner, question.id)).toEqual(question);
    const [superseded, replay] = await Promise.all([
      questions.supersede(automation, revision),
      questions.supersede(automation, revision),
    ]);
    expect(replay).toEqual(superseded);
    expect(superseded).toMatchObject({ status: 'superseded', revision: 2 });
    expect(await questions.supersede(automation, revision)).toEqual(superseded);
    authorize.mockImplementation((request) => request.action !== 'supersede');
    await expect(questions.supersede(automation, revision)).rejects.toThrow(
      /cannot change/,
    );
    authorize.mockImplementation(allow);
    expect(await questions.history(owner, question.id)).toEqual([
      expect.objectContaining({ action: 'created', revision: 1 }),
      expect.objectContaining({
        action: 'superseded',
        actor: automation.actor,
        revision: 2,
      }),
    ]);
    await expect(
      questions.askForAttempt(automation, {
        ...input,
        prompt: 'Changed attempt 1',
      }),
    ).rejects.toThrow(/different question/);
    const next = await questions.askForAttempt(automation, {
      ...input,
      attempt: '2',
      prompt: 'Review attempt 2',
    });
    expect(next.replay).toBe(false);
    expect(next.question.id).not.toBe(question.id);
    expect((await questions.list(owner)).items.map((row) => row.id)).toEqual([
      next.question.id,
    ]);
  });

  it('publishes only currently authorized pending questions for the exact human recipient', async () => {
    const questions = await service();
    const subject = owner.actor.id;
    const input = {
      target: asset,
      prompt: 'Review',
      waiting,
      externalProjectRef,
    };
    const assigned = (context: ProjectQuestionContext) =>
      questions.ask(context, { ...input, owner: context.actor });
    const { question } = await assigned(owner);
    await assigned(intruder);
    await assigned({ ...owner, actor: { ...owner.actor, type: 'agent' } });
    await assigned({
      ...owner,
      actor: { ...owner.actor, id: intruder.actor.id },
    });
    await questions.ask(owner, input);
    const { question: answered } = await assigned(owner);
    await questions.answer(owner, {
      questionId: answered.id,
      expectedRevision: 1,
      answer: 'Done.',
    });

    const scope = {
      tenantId: tenantA,
      subject,
      permissions: ['question.read'],
    };
    const row = {
      id: `project-question-${question.id}`,
      subject,
      tenantId: tenantA,
      title: waiting.brief,
      kind: 'project-question',
      raisedAt: question.askedAt,
      urgency: 'critical',
      externalProjectRef,
    };
    const projectless = createProjectQuestionsAttentionSource({
      service: questions,
    });
    expect(await projectless.list(scope)).toEqual([row]);
    expect(
      await projectless.list({ ...scope, tenantId: '/forged' }),
    ).toBeNull();
    const localProject = {
      id: 'local-project',
      name: 'Producer project',
      tenantId: tenantA,
    };
    const resolveProject = vi.fn(
      (): typeof localProject | null => localProject,
    );
    const source = createProjectQuestionsAttentionSource({
      service: questions,
      resolveProject,
    });
    expect(await source.list(scope)).toEqual([
      { ...row, projectId: localProject.id, projectName: localProject.name },
    ]);
    expect(resolveProject).toHaveBeenCalledWith({ scope, target: asset });
    resolveProject.mockReturnValue({ ...localProject, tenantId: tenantB });
    expect(await source.list(scope)).toEqual([]);
    resolveProject.mockReturnValue(null);
    expect(await source.list(scope)).toEqual([]);
    resolveProject.mockImplementation(() => {
      throw new Error('ACL unavailable');
    });
    await expect(source.list(scope)).rejects.toThrow('ACL unavailable');

    let mayList = true;
    let mayRead = true;
    const guarded = await service({
      authorize: ({ action }) => (action === 'list' ? mayList : mayRead),
    });
    const revoked = createProjectQuestionsAttentionSource({
      service: guarded,
      resolveProject: () => {
        mayRead = false;
        return localProject;
      },
    });
    expect(await revoked.list(scope)).toEqual([]);
    mayList = false;
    expect(await revoked.list(scope)).toBeNull();
  });

  it('round-trips image and 3D media and refuses foreign or unsupported assets', async () => {
    const questions = await service();
    const { question } = await questions.ask(owner, {
      target: asset,
      prompt: 'Which render?',
      options: choices,
    });
    const stored = await questions.get(owner, question.id);
    expect(stored.options.map((option) => option.media?.kind)).toEqual([
      'image',
      'model',
      undefined,
    ]);
    const answered = await questions.answer(owner, {
      questionId: question.id,
      expectedRevision: 1,
      selectedOptionId: 'b',
    });
    expect(answered.question).toMatchObject({
      answer: 'Second',
      answerMedia: { assetId: 'model', kind: 'model', revision: 'r1' },
    });
    const [, event] = await questions.history(owner, question.id);
    expect(event.media?.assetId).toBe('model');

    for (const assetId of ['foreign', 'missing', 'song']) {
      await expect(
        questions.ask(owner, {
          target: asset,
          prompt: 'Bad media',
          options: [{ id: 'x', label: 'X', media: { assetId } }],
        }),
      ).rejects.toThrow(TypeError);
    }
    const second = await questions.ask(owner, {
      target: asset,
      prompt: 'Attach one',
    });
    const input = { questionId: second.question.id, expectedRevision: 1 };
    await expect(
      questions.answer(owner, { ...input, mediaAssetId: 'foreign' }),
    ).rejects.toThrow(/not found/);
    await expect(
      (await service({ resolveAsset: undefined })).answer(owner, {
        ...input,
        mediaAssetId: 'picture',
      }),
    ).rejects.toThrow(/does not support media/);
    // Upstream creation never stores media nobody verified.
    const governance = await ProjectGovernanceService.create({ db });
    const unverified = await governance.createQuestion({
      tenantId: tenantA,
      projectType: asset.type,
      projectId: asset.id,
      prompt: 'Unverified',
      options: [
        {
          id: 'x',
          label: 'X',
          media: { assetId: 'foreign', kind: 'image', mimeType: 'image/png' },
        },
      ],
      actor: { ...owner.actor, canManage: true },
    });
    expect(unverified.getOptions()[0].media).toBeUndefined();
  });

  it('lists and counts across targets, most urgent first, within the scope', async () => {
    const questions = await service();
    const plain = await questions.ask(owner, {
      target: asset,
      prompt: 'Plain',
    });
    const low = await questions.ask(agent, {
      target: asset,
      prompt: 'Low',
      waiting: { ...waiting, urgency: 'low' },
    });
    const spend = await questions.ask(agent, {
      target: request,
      prompt: 'Buy?',
      owner: { type: 'user', id: owner.actor.id },
      waiting: {
        ...waiting,
        spend: {
          amountMinor: 1999,
          currency: 'cad',
          recurring: false,
          unblocks: 'Rendering',
        },
      },
    });
    expect(spend.question.waiting?.spend).toEqual({
      amountMinor: 1999,
      currency: 'CAD',
      recurring: false,
      unblocks: 'Rendering',
    });
    expect(spend.question.askedBy).toEqual(agent.actor);
    expect(spend.question.options[0]).toMatchObject({
      id: 'recommended',
      recommended: true,
    });
    const all = await questions.list(owner);
    expect(all.items.map((item) => item.prompt)).toEqual([
      'Buy?',
      'Plain',
      'Low',
    ]);
    expect(all.total).toBe(3);
    expect(await questions.count(owner)).toEqual({
      questions: 3,
      waiting: 2,
    });
    expect(
      (await questions.list(owner, { waitingOnly: true, limit: 1 })).total,
    ).toBe(2);

    const scoped = await service({
      authorize: () => ({ targets: [asset] }),
    });
    expect((await scoped.list(owner)).items.map((item) => item.id)).toEqual([
      plain.question.id,
      low.question.id,
    ]);
    expect(await scoped.count(owner)).toEqual({ questions: 2, waiting: 1 });
    expect(await scoped.count(owner, { target: request })).toEqual({
      questions: 0,
      waiting: 0,
    });
    const mine = await service({
      authorize: ({ actor }) => ({ owner: actor }),
    });
    expect(await mine.count(owner)).toEqual({ questions: 1, waiting: 1 });
    // A scope object never authorizes a single record.
    await expect(mine.get(owner, spend.question.id)).rejects.toThrow();
    const nothing = await service({ authorize: () => ({}) });
    expect(await nothing.count(owner)).toEqual({ questions: 0, waiting: 0 });
  });

  it('dismisses with a note, reopens, assigns and keeps history', async () => {
    const seen: string[] = [];
    const questions = await service({
      authorize: ({ action }) => {
        seen.push(action);
        return true;
      },
    });
    const { question } = await questions.ask(agent, {
      target: asset,
      prompt: 'Still needed?',
      requestKey: 'once',
    });
    const again = await questions.ask(agent, {
      target: asset,
      prompt: 'Still needed?',
      requestKey: 'once',
    });
    expect(again).toMatchObject({ replay: true });
    expect(again.question.id).toBe(question.id);
    await expect(
      questions.ask(agent, {
        target: asset,
        prompt: 'Different',
        requestKey: 'once',
      }),
    ).rejects.toThrow(/already used/);

    await expect(
      questions.dismiss(owner, {
        questionId: question.id,
        expectedRevision: 1,
        note: ' ',
      }),
    ).rejects.toThrow(/note/);
    const dismissed = await questions.dismiss(owner, {
      questionId: question.id,
      expectedRevision: 1,
      note: 'Obsolete',
    });
    expect(dismissed.status).toBe('dismissed');
    expect((await questions.count(owner)).questions).toBe(0);
    await expect(
      questions.answer(owner, {
        questionId: question.id,
        expectedRevision: 2,
        answer: 'late',
      }),
    ).rejects.toThrow(/transition/);
    const open = await questions.reopen(owner, {
      questionId: question.id,
      expectedRevision: 2,
    });
    expect(open.status).toBe('open');
    const assigned = await questions.assign(owner, {
      questionId: question.id,
      expectedRevision: 3,
      owner: { type: 'user', id: owner.actor.id },
    });
    expect(assigned.owner?.id).toBe(owner.actor.id);
    await expect(
      questions.assign(owner, {
        questionId: question.id,
        expectedRevision: 3,
        owner: null,
      }),
    ).rejects.toThrow(/changed/);
    expect(
      (await questions.history(owner, question.id)).map((e) => e.action),
    ).toEqual(['created', 'dismissed', 'reopened', 'assigned']);
    expect(new Set(seen)).toEqual(
      new Set([
        'ask',
        'read',
        'dismiss',
        'list',
        'answer',
        'reopen',
        'assign',
        'history',
      ]),
    );
  });

  it('runs the effect once, reports a replay, and never re-runs it', async () => {
    const calls: ProjectQuestionEffectRequest[] = [];
    const onAnswer: ProjectQuestionAnswerEffect = async (call) => {
      calls.push(call);
    };
    const questions = await service({ onAnswer });
    const { question } = await questions.ask(owner, {
      target: request,
      prompt: 'Approve?',
      options: [{ id: 'approve', label: 'Approve' }],
    });
    const input = {
      questionId: question.id,
      expectedRevision: 1,
      selectedOptionId: 'approve',
      requestKey: 'answer-1',
    };
    const first = await questions.answer(owner, input);
    expect(first.replay).toBe(false);
    expect(first.question.effect).toMatchObject({
      status: 'done',
      attempts: 1,
      running: false,
    });
    const repeat = await questions.answer(owner, input);
    expect(repeat.replay).toBe(true);
    expect(repeat.question.effect?.id).toBe(first.question.effect?.id);
    await expect(
      questions.answer(owner, { ...input, requestKey: undefined }),
    ).rejects.toThrow(/changed/);
    await expect(
      questions.retryEffect(owner, { questionId: question.id }),
    ).rejects.toThrow(/no effect/);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      effectId: first.question.effect?.id,
      answeredBy: owner.actor,
      selectedOptionId: 'approve',
      previouslyApplied: false,
    });

    // Reopen and answer again: a new effect that knows about the first.
    await questions.reopen(owner, {
      questionId: question.id,
      expectedRevision: 2,
    });
    const second = await questions.answer(owner, {
      ...input,
      requestKey: 'answer-2',
      expectedRevision: 3,
    });
    expect(second.question.effect?.id).not.toBe(first.question.effect?.id);
    expect(calls[1]).toMatchObject({ previouslyApplied: true });
  });

  it('never creates an effect for free text or "other"', async () => {
    const onAnswer = vi.fn();
    const questions = await service({ onAnswer });
    for (const answer of [
      { answer: 'approve' },
      { selectedOptionId: 'other', answer: 'approve' },
    ]) {
      const { question } = await questions.ask(owner, {
        target: request,
        prompt: 'Approve?',
        options: [{ id: 'approve', label: 'Approve' }],
      });
      const done = await questions.answer(owner, {
        questionId: question.id,
        expectedRevision: 1,
        ...answer,
      });
      expect(done.question.effect).toBeNull();
    }
    expect(onAnswer).not.toHaveBeenCalled();
  });

  it('keeps a failed effect for an authorized retry, and cancels it on reopen', async () => {
    let fail = true;
    const onAnswer = vi.fn(async () => {
      if (fail) throw new Error('mail is down');
    });
    const questions = await service({ onAnswer });
    const ask = () =>
      questions.ask(owner, {
        target: request,
        prompt: 'Approve?',
        options: [{ id: 'approve', label: 'Approve' }],
      });
    const answer = (questionId: string) =>
      questions.answer(owner, {
        questionId,
        expectedRevision: 1,
        selectedOptionId: 'approve',
        requestKey: 'r',
      });
    const { question } = await ask();
    const failed = await answer(question.id);
    expect(failed.question.status).toBe('answered');
    expect(failed.question.effect).toMatchObject({
      status: 'failed',
      lastError: 'mail is down',
    });
    expect((await answer(question.id)).replay).toBe(true);
    expect(onAnswer).toHaveBeenCalledTimes(1);

    const noRetry = await service({
      onAnswer,
      authorize: ({ action }) => action !== 'retry-effect',
    });
    await expect(
      noRetry.retryEffect(owner, { questionId: question.id }),
    ).rejects.toThrow();
    expect(onAnswer).toHaveBeenCalledTimes(1);
    fail = false;
    const retried = await questions.retryEffect(agent, {
      questionId: question.id,
    });
    expect(retried.effect).toMatchObject({ status: 'done', attempts: 2 });
    expect(onAnswer).toHaveBeenLastCalledWith(
      expect.objectContaining({
        answeredBy: owner.actor,
        runBy: agent.actor,
        attempt: 2,
      }),
    );

    fail = true;
    const other = await ask();
    await answer(other.question.id);
    const reopened = await questions.reopen(owner, {
      questionId: other.question.id,
      expectedRevision: 2,
    });
    expect(reopened.effect).toBeNull();
    await expect(
      questions.retryEffect(owner, { questionId: other.question.id }),
    ).rejects.toThrow(/no effect/);
  });

  it('refuses to reopen or double-run a running effect', async () => {
    let release: () => void = () => {};
    let started: () => void = () => {};
    const running = new Promise<void>((resolve) => {
      started = resolve;
    });
    const onAnswer = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
          started();
        }),
    );
    const questions = await service({ onAnswer });
    const { question } = await questions.ask(owner, {
      target: request,
      prompt: 'Approve?',
      options: [{ id: 'approve', label: 'Approve' }],
    });
    const pending = questions.answer(owner, {
      questionId: question.id,
      expectedRevision: 1,
      selectedOptionId: 'approve',
    });
    await running;
    expect((await questions.get(owner, question.id)).effect).toMatchObject({
      status: 'pending',
      running: true,
    });
    await expect(
      questions.retryEffect(owner, { questionId: question.id }),
    ).rejects.toThrow(/already running/);
    await expect(
      questions.reopen(owner, {
        questionId: question.id,
        expectedRevision: 2,
      }),
    ).rejects.toThrow(/still being applied/);
    expect((await questions.get(owner, question.id)).status).toBe('answered');
    release();
    await pending;

    expect(onAnswer).toHaveBeenCalledTimes(1);
    expect(projectQuestionErrorCode(new TypeError('x'))).toBe('invalid');
  });

  it('lets an explicit retry take over a runner whose lease ran out', async () => {
    let started: () => void = () => {};
    const stuck = new Promise<void>((resolve) => {
      started = resolve;
    });
    let lose: (error: Error) => void = () => {};
    const questions = await service({
      effectLeaseMs: 0,
      onAnswer: ({ attempt }) =>
        attempt > 1
          ? Promise.resolve()
          : new Promise<void>((_resolve, reject) => {
              lose = reject;
              started();
            }),
    });
    const { question } = await questions.ask(owner, {
      target: request,
      prompt: 'Approve?',
      options: [{ id: 'approve', label: 'Approve' }],
    });
    const first = questions.answer(owner, {
      questionId: question.id,
      expectedRevision: 1,
      selectedOptionId: 'approve',
    });
    await stuck;
    const retried = await questions.retryEffect(owner, {
      questionId: question.id,
    });
    expect(retried.effect).toMatchObject({ status: 'done', attempts: 2 });
    // The abandoned runner's late result does not overwrite the retry.
    lose(new Error('late'));
    await first;
    expect((await questions.get(owner, question.id)).effect?.status).toBe(
      'done',
    );
  });

  const approve = (questions: ProjectQuestionsService) =>
    questions.ask(owner, {
      target: request,
      prompt: 'Approve?',
      options: [{ id: 'approve', label: 'Approve' }],
    });
  const choose = (questionId: string, expectedRevision = 1) => ({
    questionId,
    expectedRevision,
    selectedOptionId: 'approve',
  });
  /** An effect whose attempts the test settles by hand. */
  const held = () => {
    const attempts: {
      done: () => void;
      fail: (error: Error) => void;
    }[] = [];
    const onAnswer = vi.fn(
      () =>
        new Promise<void>((done, fail) => {
          attempts.push({ done: () => done(), fail });
        }),
    );
    const started = (count: number) =>
      vi.waitFor(() => expect(attempts).toHaveLength(count));
    return { attempts, onAnswer, started };
  };

  it('filters list and count by visibility within the scope', async () => {
    const questions = await service();
    const make = (prompt: string, visibility: 'internal' | 'client') =>
      questions.ask(owner, {
        target: asset,
        prompt,
        visibility,
        owner: { type: 'user', id: owner.actor.id },
        waiting,
      });
    await make('Hidden', 'internal');
    await make('Shown', 'client');
    for (const scope of [
      { targets: [asset], visibility: ['client'] as const },
      { owner: owner.actor, visibility: ['client'] as const },
      { visibility: ['client'] as const },
    ]) {
      const client = await service({ authorize: () => scope });
      const page = await client.list(owner, { status: 'all' });
      expect(page.items.map((item) => item.prompt)).toEqual(['Shown']);
      expect(page.total).toBe(1);
      expect(await client.count(owner)).toEqual({ questions: 1, waiting: 1 });
    }
    for (const scope of [
      { targets: [asset], visibility: [] },
      { targets: [], visibility: ['client'] as const },
      { visibility: 'client' as never },
      { visibility: ['public'] as never },
    ]) {
      const none = await service({ authorize: () => scope });
      expect((await none.list(owner)).total).toBe(0);
      expect(await none.count(owner)).toEqual({ questions: 0, waiting: 0 });
    }
  });

  it('tells the ask authorizer the visibility, waiting and spend', async () => {
    const seen: unknown[] = [];
    const questions = await service({
      authorize: ({ action, visibility, waiting: onList, spend }) => {
        if (action === 'ask') seen.push({ visibility, onList, spend });
        return !spend;
      },
    });
    await questions.ask(owner, { target: asset, prompt: 'Plain' });
    const spend = {
      amountMinor: 500,
      currency: 'CAD',
      recurring: true,
      unblocks: 'Hosting',
    };
    await expect(
      questions.ask(owner, {
        target: asset,
        prompt: 'Buy?',
        visibility: 'client',
        waiting: { ...waiting, spend },
      }),
    ).rejects.toThrow(/cannot change|authoriz/i);
    expect(seen).toEqual([
      { visibility: 'internal', onList: false, spend: null },
      { visibility: 'client', onList: true, spend },
    ]);
    await expect(
      questions.ask(owner, {
        target: asset,
        prompt: 'x',
        visibility: 'public' as never,
      }),
    ).rejects.toThrow(TypeError);
  });

  it('refuses to replay an answer that was reopened since', async () => {
    const onAnswer = vi.fn(async () => {});
    const questions = await service({ onAnswer });
    const { question } = await approve(questions);
    const input = { ...choose(question.id), requestKey: 'once' };
    await questions.answer(owner, input);
    expect((await questions.answer(owner, input)).replay).toBe(true);
    await questions.reopen(owner, choose(question.id, 2));
    await expect(questions.answer(owner, input)).rejects.toThrow(/changed/);
    expect((await questions.get(owner, question.id)).status).toBe('open');
    // A later free-text answer does not inherit the earlier effect.
    const typed = await questions.answer(owner, {
      questionId: question.id,
      expectedRevision: 3,
      answer: 'Later',
    });
    expect(typed.question.effect).toBeNull();
    await expect(questions.answer(owner, input)).rejects.toThrow(/changed/);
    await expect(
      questions.retryEffect(owner, { questionId: question.id }),
    ).rejects.toThrow(/no effect/);
    expect(onAnswer).toHaveBeenCalledTimes(1);
  });

  it.each([
    'pending',
    'failed',
  ] as const)('refuses to supersede an answered question with a %s effect and preserves retry', async (status) => {
    const effect = held();
    const questions = await service({ onAnswer: effect.onAnswer });
    const { question } = await approve(questions);
    const answering = questions.answer(owner, choose(question.id));
    await effect.started(1);
    try {
      if (status === 'failed') {
        effect.attempts[0].fail(new Error('Try later'));
        await answering;
      }
      const current = await questions.get(owner, question.id);
      expect(current).toMatchObject({ status: 'answered', effect: { status } });
      await expect(
        questions.supersede(automation, {
          questionId: question.id,
          expectedRevision: current.revision,
        }),
      ).rejects.toSatisfy(
        (error) => projectQuestionErrorCode(error) === 'conflict',
      );
      expect(await questions.get(owner, question.id)).toEqual(current);
    } finally {
      if (status === 'pending') effect.attempts[0].fail(new Error('Try later'));
      await answering;
    }
    const retry = questions.retryEffect(owner, { questionId: question.id });
    await effect.started(2);
    effect.attempts[1].done();
    expect(await retry).toMatchObject({
      status: 'answered',
      revision: 2,
      effect: { status: 'done', attempts: 2 },
    });
    expect(
      (await questions.history(owner, question.id)).map((e) => e.action),
    ).toEqual(['created', 'answered']);
  });

  it('allows deferred automation retirement and reserves dismissed retirement for direct governance', async () => {
    const questions = await service();
    const governance = await ProjectGovernanceService.create({ db });
    const scope = {
      tenantId: tenantA,
      projectType: request.type,
      projectId: request.id,
      note: 'Reason recorded',
      actor: { ...owner.actor, canManage: true },
    };
    const { question: dismissed } = await approve(questions);
    await questions.dismiss(owner, {
      questionId: dismissed.id,
      expectedRevision: 1,
      note: 'Dismissed by the user.',
    });
    const termination = { questionId: dismissed.id, expectedRevision: 2 };
    await expect(
      questions.supersede(automation, termination),
    ).rejects.toSatisfy(
      (error) => projectQuestionErrorCode(error) === 'conflict',
    );
    expect(await questions.get(owner, dismissed.id)).toMatchObject({
      status: 'dismissed',
      revision: 2,
    });
    expect(await questions.history(owner, dismissed.id)).toHaveLength(2);
    expect(
      await governance.supersedeQuestion({ ...scope, ...termination }),
    ).toMatchObject({ status: 'superseded', revision: 3 });

    const { question: pending } = await approve(questions);
    await governance.deferQuestion({
      ...scope,
      questionId: pending.id,
      expectedRevision: 1,
    });
    expect(
      await questions.supersede(automation, {
        questionId: pending.id,
        expectedRevision: 2,
      }),
    ).toMatchObject({ status: 'superseded', revision: 3 });
  });

  it('preserves a human answer that commits while automated retirement is authorized', async () => {
    const human = await service({
      onAnswer: async () => {
        throw new Error('Try later');
      },
    });
    const { question } = await approve(human);
    const questions = await service({
      authorize: async ({ action }) => {
        if (action === 'supersede')
          await human.answer(owner, choose(question.id));
        return true;
      },
    });
    await expect(
      questions.supersede(automation, {
        questionId: question.id,
        expectedRevision: 1,
      }),
    ).rejects.toSatisfy(
      (error) => projectQuestionErrorCode(error) === 'conflict',
    );
    expect(await human.get(owner, question.id)).toMatchObject({
      status: 'answered',
      revision: 2,
      effect: { status: 'failed', attempts: 1 },
    });
  });

  it('keeps a held effect from being reopened after its lease', async () => {
    const effect = held();
    const questions = await service({
      effectLeaseMs: 0,
      onAnswer: effect.onAnswer,
    });
    const { question } = await approve(questions);
    const pending = questions.answer(owner, choose(question.id));
    await effect.started(1);
    await expect(
      questions.reopen(owner, choose(question.id, 2)),
    ).rejects.toThrow(/Retry the effect/);
    effect.attempts[0].done();
    expect((await pending).question.effect?.status).toBe('done');
  });

  it('records a late success so a later answer knows it was applied', async () => {
    const effect = held();
    const questions = await service({
      effectLeaseMs: 0,
      onAnswer: effect.onAnswer,
    });
    const { question } = await approve(questions);
    const first = questions.answer(owner, choose(question.id));
    await effect.started(1);
    const second = questions.retryEffect(owner, { questionId: question.id });
    await effect.started(2);
    effect.attempts[1].fail(new Error('down'));
    expect((await second).effect?.status).toBe('failed');
    await questions.reopen(owner, choose(question.id, 2));
    // The abandoned runner succeeds after its effect was cancelled.
    effect.attempts[0].done();
    await first;
    expect((await questions.get(owner, question.id)).effect).toBeNull();
    const again = questions.answer(owner, choose(question.id, 3));
    await effect.started(3);
    expect(effect.onAnswer).toHaveBeenLastCalledWith(
      expect.objectContaining({ previouslyApplied: true }),
    );
    effect.attempts[2].done();
    await again;
  });

  it('refuses a write naming a revision made after it was authorized', async () => {
    const other = await service();
    let questionId = '';
    let moved = false;
    const onAnswer = vi.fn(async () => {});
    const questions = await service({
      onAnswer,
      // Another writer changes the question while this call is authorized.
      authorize: async ({ action }) => {
        if (action !== 'list' && questionId && !moved) {
          moved = true;
          await other.assign(agent, {
            questionId,
            expectedRevision: 1,
            owner: { type: 'agent', id: 'agent-2' },
          });
        }
        return true;
      },
    });
    for (const write of [
      (id: string) => questions.answer(owner, choose(id, 2)),
      (id: string) =>
        questions.dismiss(owner, {
          questionId: id,
          expectedRevision: 2,
          note: 'n',
        }),
      (id: string) =>
        questions.assign(owner, {
          questionId: id,
          expectedRevision: 2,
          owner: null,
        }),
    ]) {
      questionId = '';
      const { question } = await approve(other);
      questionId = question.id;
      moved = false;
      await expect(write(question.id)).rejects.toSatisfy(
        (error) => projectQuestionErrorCode(error) === 'conflict',
      );
      expect(await other.get(owner, question.id)).toMatchObject({
        status: 'open',
        revision: 2,
      });
    }
    expect(onAnswer).not.toHaveBeenCalled();
  });

  it('returns a confirmed replay when its final read fails', async () => {
    const onAnswer = vi.fn(async () => {});
    const questions = await service({ onAnswer });
    const { question } = await approve(questions);
    const command = { ...choose(question.id), requestKey: 'replay-read-fault' };
    const committed = await questions.answer(owner, command);
    const internal = questions as unknown as {
      record: (...args: unknown[]) => Promise<unknown>;
    };
    const read = internal.record.bind(questions);
    const broken = vi
      .spyOn(internal, 'record')
      .mockImplementationOnce(read)
      .mockRejectedValueOnce(new Error('database went away'));
    const replayed = await questions.answer(owner, command);
    broken.mockRestore();
    expect(replayed).toMatchObject({
      replay: true,
      question: { status: 'answered', revision: committed.question.revision },
    });
    expect(await questions.answer(owner, command)).toEqual({
      replay: true,
      question: committed.question,
    });
    expect(onAnswer).toHaveBeenCalledTimes(1);
  });

  it('returns the committed answer when it cannot be read back', async () => {
    const questions = await service({ onAnswer: async () => {} });
    const { question } = await approve(questions);
    const internal = questions as unknown as {
      record: (...args: unknown[]) => Promise<unknown>;
    };
    const read = internal.record.bind(questions);
    const broken = vi
      .spyOn(internal, 'record')
      // The third read is the one after the effect has run.
      .mockImplementationOnce(read)
      .mockImplementationOnce(read)
      .mockRejectedValueOnce(new Error('database went away'));
    const answered = await questions.answer(owner, choose(question.id));
    broken.mockRestore();
    expect(answered).toMatchObject({
      replay: false,
      question: {
        status: 'answered',
        revision: 2,
        selectedOptionId: 'approve',
        effect: { status: 'done' },
      },
    });
    expect((await questions.get(owner, question.id)).effect?.status).toBe(
      'done',
    );
  });

  it('keeps the fallback effect tied to its answer when another answer commits', async () => {
    const questions = await service({ onAnswer: async () => {} });
    const other = await service({ onAnswer: async () => {} });
    const { question } = await approve(questions);
    const internal = questions as unknown as {
      record: (...args: unknown[]) => Promise<unknown>;
    };
    const read = internal.record.bind(questions);
    let firstEffectId: string | undefined;
    const broken = vi
      .spyOn(internal, 'record')
      .mockImplementationOnce(read)
      .mockImplementationOnce(read)
      .mockImplementationOnce(async () => {
        firstEffectId = (await other.get(owner, question.id)).effect?.id;
        await other.reopen(owner, choose(question.id, 2));
        await other.answer(owner, choose(question.id, 3));
        throw new Error('database went away');
      });
    const answered = await questions.answer(owner, choose(question.id));
    broken.mockRestore();
    const latest = await other.get(owner, question.id);
    expect(firstEffectId).toBeDefined();
    expect(latest.revision).toBe(4);
    expect(latest.effect?.id).toBeDefined();
    expect(latest.effect?.id).not.toBe(firstEffectId);
    expect(answered).toMatchObject({
      replay: false,
      question: { revision: 2, effect: { id: firstEffectId, status: 'done' } },
    });
  });

  it('omits effect state when both post-commit reads fail', async () => {
    const onAnswer = vi.fn(async () => {});
    const questions = await service({ onAnswer });
    const { question } = await approve(questions);
    const command = { ...choose(question.id), requestKey: 'unknown-effect' };
    const internal = questions as unknown as {
      record: (...args: unknown[]) => Promise<unknown>;
      effectForAnswer: (...args: unknown[]) => Promise<unknown>;
    };
    const read = internal.record.bind(questions);
    const broken = vi
      .spyOn(internal, 'record')
      .mockImplementationOnce(read)
      .mockImplementationOnce(read)
      .mockRejectedValueOnce(new Error('database went away'));
    const effectRead = vi
      .spyOn(internal, 'effectForAnswer')
      .mockRejectedValueOnce(new Error('database went away'));
    const result = await questions.answer(owner, command);
    broken.mockRestore();
    effectRead.mockRestore();
    expect(result).toMatchObject({
      replay: false,
      question: { status: 'answered', revision: 2 },
    });
    expect(result.question.effect).toBeUndefined();
    expect(JSON.parse(JSON.stringify(result.question))).not.toHaveProperty(
      'effect',
    );
    expect(
      (await questions.answer(owner, command)).question.effect,
    ).toMatchObject({
      status: 'done',
      attempts: 1,
    });
    expect(onAnswer).toHaveBeenCalledTimes(1);
  });

  it('returns the committed answer when the effect cannot be run', async () => {
    const onAnswer = vi.fn(async () => {});
    const questions = await service({ onAnswer });
    const { question } = await approve(questions);
    const internal = questions as unknown as {
      record: (...args: unknown[]) => Promise<unknown>;
      runEffect: () => Promise<boolean>;
    };
    const read = internal.record.bind(questions);
    const runner = vi
      .spyOn(internal, 'runEffect')
      .mockRejectedValueOnce(new Error('database went away'));
    const broken = vi
      .spyOn(internal, 'record')
      .mockImplementationOnce(read)
      .mockRejectedValueOnce(new Error('database went away'));
    const answered = await questions.answer(owner, choose(question.id));
    broken.mockRestore();
    runner.mockRestore();
    expect(answered).toMatchObject({
      replay: false,
      question: { status: 'answered', effect: { status: 'pending' } },
    });
    expect(
      (await questions.retryEffect(owner, { questionId: question.id })).effect
        ?.status,
    ).toBe('done');
  });
});
