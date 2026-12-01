/**
 * Server-only integration sketch: mount these handlers in development routes.
 * Middleware authenticates the session, establishes its tenant context, limits
 * request bodies, and enforces CSRF protection before invoking them.
 */
import type { DatabaseInterface } from '@happyvertical/sql';
import {
  definePrompt,
  type PromptArenaCaller,
  type PromptArenaDecision,
  type PromptArenaInput,
  type PromptArenaOptions,
  PromptArenaService,
  PromptSettingsService,
  promptMessageOptions,
  resolvePrompt,
} from '../src/index.js';

type Client = Parameters<Parameters<PromptArenaService['register']>[0]['run']>[1]['client'];
interface Session extends PromptArenaCaller {
  developer: boolean;
  canManageAppPrompts: boolean;
  canManageTenantPrompts: boolean;
}

// The ordinary host operation. Its inputs, dependencies and prompt resolution
// are shared with the arena. Ordinary callers supply their usual tracked client.
async function summarize(input: { text: string }, context: {
  client: Client; db: DatabaseInterface; tenantId: string | null;
}) {
  const prompt = await resolvePrompt('example.summarize', {
    db: context.db, tenantId: context.tenantId, variables: input,
  });
  return context.client.message(prompt.text, promptMessageOptions(prompt.ai));
}

export async function createArenaHost(options: {
  development: boolean;
  db: DatabaseInterface;
  ai: PromptArenaOptions['ai'];
  /** Request-local authenticated session, backed by host middleware. */
  currentSession(): Session;
}) {
  definePrompt({
    key: 'example.summarize', template: 'Summarize {text}',
    ai: { profile: 'good', model: 'gpt-4o', temperature: 0.2, maxTokens: 200 },
    editable: { template: true },
  });
  const settings = await PromptSettingsService.create({ db: options.db }, {
    authorize: (request) => {
      const session = options.currentSession();
      return session.developer && (request.scopeType === 'app'
        ? session.canManageAppPrompts
        : session.canManageTenantPrompts && request.scopeId === session.tenantId);
    },
  });
  const arena = new PromptArenaService({
    enabled: options.development, db: options.db, ai: options.ai, settings,
    authorize: (request) => {
      const session = options.currentSession();
      return session.developer && request.actorId === session.actorId && request.tenantId === session.tenantId;
    },
  });
  arena.register({
    key: 'example.summarize',
    fixtures: [{ id: 'welcome', label: 'Welcome article', input: { text: 'Welcome to our application.' } }],
    validate(input) {
      if (!input || typeof input !== 'object' || Array.isArray(input) || typeof input.text !== 'string') {
        throw new TypeError('A text input is required');
      }
    },
    run: (input, context) => summarize(input as { text: string }, context),
  });
  const caller = (): PromptArenaCaller => {
    const { actorId, tenantId } = options.currentSession();
    return { actorId, tenantId };
  };
  // Route adapters decode JSON and pass ONLY operation parameters, never actor,
  // tenant, provider configuration or a runner registration from request JSON.
  return {
    list: () => arena.list(caller()),
    execute: (request: { key: string; draft: string; inputs: Array<{ fixtureId: string } | { input: PromptArenaInput }> }) => arena.execute(caller(), request),
    read: (id: string) => arena.read(caller(), id),
    judge: async (id: string, pairId: string, decision: PromptArenaDecision) => ({
      experiment: await arena.judge(caller(), id, pairId, decision),
      metrics: await arena.results(caller(), id),
    }),
    results: (id: string) => arena.results(caller(), id),
    promote: (id: string, scope: 'app' | 'tenant') => arena.promote(caller(), id, scope),
  };
}
