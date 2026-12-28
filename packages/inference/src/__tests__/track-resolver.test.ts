import {
  InferenceBindingError,
  InferenceUnavailableError,
  resolveInference,
  resolveInferenceTarget,
  setInferenceGate,
  setInferenceResolver,
} from '@happyvertical/smrt-core';
import { withTenant } from '@happyvertical/smrt-tenancy';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createTrackInferenceResolver,
  createUserInferenceResolver,
  INFERENCE_TRACK_AMBIGUOUS,
  type InferenceSecretStore,
  registerTrackInferenceResolver,
  TRACK_SELECTOR_DIMENSIONS,
  TrackBindingAmbiguityError,
  type TrackBindingCandidate,
} from '../resolver.js';

function createMemorySecretStore(): InferenceSecretStore {
  const map = new Map<string, string>();
  return {
    async retrieve(name: string) {
      const key = `${name}`;
      const found = map.get(key);
      if (found === undefined) throw new Error(`Secret '${name}' not found`);
      return { value: found };
    },
    async store(name: string, value: string) {
      map.set(name, value);
    },
    async delete(name: string) {
      return map.delete(name);
    },
  };
}

describe('createTrackInferenceResolver (#6565)', () => {
  beforeEach(() => {
    setInferenceResolver(undefined);
    setInferenceGate(undefined);
  });

  afterEach(() => {
    setInferenceResolver(undefined);
    setInferenceGate(undefined);
  });

  it('resolves unambiguously by specificity and dimension precedence and rejects equal-specificity collisions independent of candidate order', async () => {
    expect(TRACK_SELECTOR_DIMENSIONS).toEqual([
      'tenantId',
      'projectId',
      'personaId',
      'operation',
      'className',
      'promptKey',
      'tier',
    ]);

    const candidates: TrackBindingCandidate[] = [
      {
        trackKey: 'project-wide',
        bindingRevision: 1,
        tenantId: 'tenant-1',
        projectId: 'proj-1',
        selector: { projectId: 'proj-1' },
        target: { provider: 'openai', model: 'proj-default-lora' },
      },
      {
        trackKey: 'project-tier',
        bindingRevision: 2,
        tenantId: 'tenant-1',
        projectId: 'proj-1',
        selector: { projectId: 'proj-1', tier: 'good' },
        target: { provider: 'openai', model: 'proj-tier-lora' },
      },
      {
        trackKey: 'project-prompt',
        bindingRevision: 4,
        tenantId: 'tenant-1',
        projectId: 'proj-1',
        selector: { projectId: 'proj-1', promptKey: 'notes.summarize' },
        target: { provider: 'openai', model: 'proj-prompt-lora' },
      },
      {
        trackKey: 'persona-op-prompt',
        bindingRevision: 7,
        tenantId: 'tenant-1',
        projectId: 'proj-1',
        selector: {
          projectId: 'proj-1',
          personaId: 'persona-legal',
          operation: 'summarize',
          promptKey: 'notes.summarize',
        },
        target: { provider: 'openai', model: 'legal-summarize-dpo' },
      },
      {
        // Decision-route tracks are ignored by generation inference resolver.
        trackKey: 'decision-only-probe',
        bindingRevision: 9,
        tenantId: 'tenant-1',
        projectId: 'proj-1',
        route: 'decision',
        selector: {
          projectId: 'proj-1',
          personaId: 'persona-legal',
          operation: 'summarize',
          promptKey: 'notes.summarize',
          tier: 'good',
        },
        target: { provider: 'openai', model: 'should-never-match-generation' },
      },
    ];

    const resolver = createTrackInferenceResolver({
      lookup: {
        findCandidates: async () => candidates,
      },
    });
    registerTrackInferenceResolver(resolver);

    // 1. 4-field match beats 2-field matches.
    const legalRes = await resolveInference({
      tier: 'good',
      tenantId: 'tenant-1',
      projectId: 'proj-1',
      personaId: 'persona-legal',
      operation: 'summarize',
      promptKey: 'notes.summarize',
    });
    expect(legalRes.target).toMatchObject({
      model: 'legal-summarize-dpo',
      source: 'app',
      usageTags: {
        learningTrackKey: 'persona-op-prompt',
        learningBindingRevision: '7',
        projectId: 'proj-1',
      },
    });

    // 2. Equal constrainedCount (tenantId + projectId + promptKey vs tenantId + projectId + tier):
    //    `promptKey` outranks `tier` by documented precedence!
    const promptRes = await resolveInference({
      tier: 'good',
      tenantId: 'tenant-1',
      projectId: 'proj-1',
      promptKey: 'notes.summarize',
    });
    expect(promptRes.target).toMatchObject({
      model: 'proj-prompt-lora',
      usageTags: {
        learningTrackKey: 'project-prompt',
        learningBindingRevision: '4',
        projectId: 'proj-1',
      },
    });

    // 3. Different promptKey on tier 'good' matches `project-tier`.
    const tierRes = await resolveInference({
      tier: 'good',
      tenantId: 'tenant-1',
      projectId: 'proj-1',
      promptKey: 'other.prompt',
    });
    expect(tierRes.target.model).toBe('proj-tier-lora');

    // 4. Equal-specificity collision throws TrackBindingAmbiguityError deterministically in either order!
    const collidingA: TrackBindingCandidate = {
      trackKey: 'track-z',
      bindingRevision: 1,
      tenantId: 'tenant-1',
      projectId: 'proj-1',
      selector: { projectId: 'proj-1', promptKey: 'collide.prompt' },
      target: { provider: 'openai', model: 'm-z' },
    };
    const collidingB: TrackBindingCandidate = {
      trackKey: 'track-a',
      bindingRevision: 1,
      tenantId: 'tenant-1',
      projectId: 'proj-1',
      selector: { projectId: 'proj-1', promptKey: 'collide.prompt' },
      target: { provider: 'openai', model: 'm-a' },
    };

    for (const ordered of [
      [collidingA, collidingB],
      [collidingB, collidingA],
    ]) {
      const ambigResolver = createTrackInferenceResolver({
        lookup: () => ordered,
      });
      await expect(
        resolveInference(
          {
            tier: 'good',
            tenantId: 'tenant-1',
            projectId: 'proj-1',
            promptKey: 'collide.prompt',
          },
          { resolver: ambigResolver },
        ),
      ).rejects.toSatisfy((err: unknown) => {
        return (
          err instanceof TrackBindingAmbiguityError &&
          err.code === INFERENCE_TRACK_AMBIGUOUS &&
          JSON.stringify(err.collidingTrackKeys) ===
            JSON.stringify(['track-a', 'track-z'])
        );
      });
    }
  });

  it('honors mode: off, user/tenant BYO bindings, cross-tenant isolation, hosted spend gates, and endpoint/key pair rules', async () => {
    const secrets = createMemorySecretStore();
    const lookup = async (): Promise<TrackBindingCandidate[]> => [
      {
        trackKey: 'tenant1-track',
        bindingRevision: 3,
        tenantId: 'tenant-1',
        projectId: 'proj-1',
        selector: { projectId: 'proj-1' },
        target: {
          provider: 'openai',
          model: 'local-mlx-lora',
          baseUrl: 'http://127.0.0.1:8080/v1',
          apiKey: 'smrt-local',
          source: 'local',
        },
      },
      {
        trackKey: 'hosted-track',
        bindingRevision: 1,
        tenantId: 'tenant-1',
        projectId: 'proj-hosted',
        selector: { projectId: 'proj-hosted' },
        target: {
          provider: 'openai',
          model: 'hosted-tuned-model',
          baseUrl: 'https://gateway.smrt.test/v1',
          apiKey: 'gw-key',
          source: 'hosted',
        },
      },
      {
        trackKey: 'bad-pair-track',
        bindingRevision: 1,
        tenantId: 'tenant-1',
        projectId: 'proj-bad-pair',
        selector: { projectId: 'proj-bad-pair' },
        target: {
          provider: 'openai',
          model: 'bad-pair-model',
          baseUrl: 'http://127.0.0.1:8899/v1',
          // Missing apiKey!
        },
      },
    ];

    const userResolver = createUserInferenceResolver({
      secrets,
      principal: () => ({ tenantId: 'tenant-1', userId: 'user-1' }),
    });
    const trackOverUser = createTrackInferenceResolver({
      lookup,
      fallback: userResolver,
      principal: () => ({ tenantId: 'tenant-1', userId: 'user-1' }),
    });

    // 1. Track resolves cleanly with local loopback placeholder key.
    const localResolved = await resolveInferenceTarget({
      tier: 'good',
      tenantId: 'tenant-1',
      projectId: 'proj-1',
      base: { provider: 'openai', apiKey: 'sk-app', model: 'gpt-4o-mini' },
      resolver: trackOverUser,
    });
    expect(localResolved.bound).toBe(true);
    expect(localResolved.usageTags).toMatchObject({
      learningTrackKey: 'tenant1-track',
      learningBindingRevision: '3',
      projectId: 'proj-1',
      source: 'local',
    });

    // 2. Cross-tenant request from ambient principal in tenant-1 for tenant-2 OR global tenantId: null refuses lookup without allowCrossTenant.
    const lookupWithGlobal = async (): Promise<TrackBindingCandidate[]> => [
      ...(await lookup()),
      {
        trackKey: 'global-null-track',
        bindingRevision: 5,
        tenantId: null,
        projectId: 'proj-global',
        selector: { projectId: 'proj-global' },
        target: {
          provider: 'openai',
          model: 'global-structural-model',
        },
      },
    ];
    const trackWithGlobalNoCross = createTrackInferenceResolver({
      lookup: lookupWithGlobal,
      principal: () => ({ tenantId: 'tenant-1', userId: 'user-1' }),
    });
    const trackWithGlobalAllowed = createTrackInferenceResolver({
      lookup: lookupWithGlobal,
      principal: () => ({ tenantId: 'tenant-1', userId: 'user-1' }),
      allowCrossTenant: true,
    });

    const crossTenant = await withTenant({ tenantId: 'tenant-1' }, () =>
      resolveInference(
        {
          tier: 'good',
          tenantId: 'tenant-2',
          projectId: 'proj-1',
        },
        { resolver: trackOverUser },
      ),
    );
    expect(crossTenant.target.model).toBeUndefined();

    const nullUnderTenantPrincipalDenied = await resolveInference(
      {
        tier: 'good',
        tenantId: null,
        projectId: 'proj-global',
      },
      { resolver: trackWithGlobalNoCross },
    );
    expect(nullUnderTenantPrincipalDenied.target.model).toBeUndefined();

    const nullUnderTenantPrincipalOptedIn = await resolveInference(
      {
        tier: 'good',
        tenantId: null,
        projectId: 'proj-global',
      },
      { resolver: trackWithGlobalAllowed },
    );
    expect(nullUnderTenantPrincipalOptedIn.target.model).toBe(
      'global-structural-model',
    );

    // 3. Endpoint without apiKey fails closed in core's bindInferenceTarget pair rule.
    await expect(
      resolveInferenceTarget({
        tier: 'good',
        tenantId: 'tenant-1',
        projectId: 'proj-bad-pair',
        base: { provider: 'openai', apiKey: 'sk-app', model: 'gpt-4o-mini' },
        resolver: trackOverUser,
      }),
    ).rejects.toBeInstanceOf(InferenceBindingError);

    // 4. Hosted spend gate blocks `source: 'hosted'` track targets with InferenceUnavailableError('entitlement').
    setInferenceGate({
      async check() {
        return {
          action: 'block',
          details: { policy: 'monthly-cap', cap: 1000, spend: 1000 },
        };
      },
    });
    await expect(
      resolveInferenceTarget({
        tier: 'good',
        tenantId: 'tenant-1',
        projectId: 'proj-hosted',
        base: { provider: 'openai', apiKey: 'sk-app', model: 'gpt-4o-mini' },
        resolver: trackOverUser,
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof InferenceUnavailableError &&
        err.reason === 'entitlement',
    );

    // 5. User BYO stored binding outranks app-level track even when TrackInferenceResolver wraps UserInferenceResolver!
    await userResolver.write('user', {
      source: 'byo',
      provider: 'openai',
      model: 'user-byo-gpt',
      baseUrl: 'https://api.openai.com/v1',
      apiKey: 'sk-user-own-key',
    });
    const byoWins = await resolveInference(
      {
        tier: 'good',
        tenantId: 'tenant-1',
        projectId: 'proj-1',
      },
      { resolver: trackOverUser },
    );
    expect(byoWins.target.model).toBe('user-byo-gpt');
    expect(byoWins.target.source).toBe('byo');

    // 6. `mode: 'off'` blocks both tiered resolutions and untiered `mode()` checks.
    await userResolver.setMode('user', 'off');
    await expect(
      resolveInferenceTarget({
        tier: 'good',
        tenantId: 'tenant-1',
        projectId: 'proj-1',
        resolver: trackOverUser,
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof InferenceUnavailableError && err.reason === 'off',
    );
    expect(await trackOverUser.mode?.({ tenantId: 'tenant-1' })).toEqual({
      mode: 'off',
      unavailable: 'off',
    });
  });
});
