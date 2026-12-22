import type { AIMessage, ChatOptions } from '@happyvertical/ai';
import { DESKTOP_KEYCHAIN_ENV } from '@happyvertical/smrt-app-runtime';
import { chatClientForTracking } from '@happyvertical/smrt-chat';
import {
  InferenceUnavailableError,
  type TrackedAiClientBinding,
} from '@happyvertical/smrt-core';
import type { LocalTextProvider } from '@happyvertical/smrt-desktop/local-inference';
import { desktopManagedLocalModel } from '@happyvertical/smrt-desktop/managed-local-model';
import { EngineModelFailure } from '@happyvertical/smrt-inference/server';
import { asSettingsOwner, assistantSettings } from './agent-cli/service.ts';
import type { ManagedLocalChoice } from './agent-cli/settings.ts';
import { isDesktopWrapper } from './desktop.ts';
import { shellProfile } from './host.ts';
import { readShellInferenceDefaults } from './inference.ts';
import { type Principal, requireOwner } from './owner.ts';

export function privilegedDesktopOrigin(): string | undefined {
  if (!isDesktopWrapper() || process.env[DESKTOP_KEYCHAIN_ENV] !== '1') return;
  const { HOST, PORT, ORIGIN } = process.env;
  const port = Number(PORT);
  if (
    HOST === '127.0.0.1' &&
    Number.isInteger(port) &&
    port >= 1 &&
    port <= 65_535 &&
    ORIGIN === `http://127.0.0.1:${port}`
  )
    return ORIGIN;
}

export function sameManagedLocalChoice(
  active: ManagedLocalChoice | undefined,
  targetId: string,
  revision: string,
): boolean {
  return active?.targetId === targetId && active.revision === revision;
}

export async function managedLocalChoice(owner: Principal) {
  if ((await shellProfile()) !== 'local') return undefined;
  const { aiSkipped, managedLocal } = await asSettingsOwner(owner, () =>
    assistantSettings().read(),
  );
  return aiSkipped ? undefined : managedLocal;
}

async function requireManagedChoice(
  owner: Principal,
  choice: ManagedLocalChoice,
) {
  await requireOwner(owner);
  if (
    !privilegedDesktopOrigin() ||
    !sameManagedLocalChoice(
      await managedLocalChoice(owner),
      choice.targetId,
      choice.revision,
    )
  )
    throw new InferenceUnavailableError({ reason: 'unconfigured' });
  if ((await asSettingsOwner(owner, readShellInferenceDefaults)).mode === 'off')
    throw new InferenceUnavailableError({ reason: 'off' });
}

export async function selectManagedLocalProvider(
  owner: Principal,
  choice: ManagedLocalChoice,
) {
  await requireManagedChoice(owner, choice);
  const { targetId, revision } = choice;
  const provider =
    privilegedDesktopOrigin() &&
    (await desktopManagedLocalModel()?.selected(targetId, revision));
  if (!provider || provider.target.id !== targetId)
    throw new InferenceUnavailableError({ reason: 'unconfigured' });
  return provider;
}

/** Adapt the private, bounded text service to the shell's tracked chat calls. */
export function managedLocalBinding(
  owner: Principal,
  choice: ManagedLocalChoice,
  provider: LocalTextProvider,
): TrackedAiClientBinding {
  return {
    source: 'local',
    label: { provider: 'managed-local', model: choice.targetId },
    ai: chatClientForTracking({
      async chat(messages: AIMessage[], options?: ChatOptions) {
        const system = messages
          .flatMap(({ role, content }) =>
            role === 'system' && typeof content === 'string' ? [content] : [],
          )
          .join('\n\n');
        const conversation = messages.filter(
          ({ role }) => role === 'user' || role === 'assistant',
        );
        const prompt = JSON.stringify(
          conversation.map(({ role, content }) => ({ role, content })),
        );
        if (Buffer.byteLength(system) + Buffer.byteLength(prompt) > 16 * 1024)
          throw new EngineModelFailure(
            'managed_context_limit',
            'This request is too long for the installed model.',
          );
        await requireManagedChoice(owner, choice);
        const { text } = await provider.complete({
          system,
          prompt,
          maxOutputTokens: Math.min(1024, options?.maxTokens ?? 1024),
          signal: options?.signal,
        });
        // A different choice made meanwhile does not take this answer away.
        await requireOwner(owner);
        return { content: text, model: choice.targetId, finishReason: 'stop' };
      },
    }),
  };
}
