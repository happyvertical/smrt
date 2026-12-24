// The process-wide pieces the routes share: a short-lived cache of what the
// local CLIs report (a status check starts a process, so the dock's status
// call must not start one every time), the one sign-in manager, and the
// owner's assistant settings over the shell's preference store.

import { desktopManagedLocalModel } from '@happyvertical/smrt-desktop/managed-local-model';
import { createAgentCliService } from '@happyvertical/smrt-inference/server';
import { createPreferenceStore } from '@happyvertical/smrt-preferences';
import type { DatabaseInterface } from '@happyvertical/sql';
import { getShellDb } from '../host.ts';
import { type Principal, runAs } from '../owner.ts';
import {
  ASSISTANT_CUSTOMIZE_PERMISSION,
  ASSISTANT_PERSONALIZE_PERMISSION,
  type AssistantPreferenceStore,
  createAssistantSettings,
} from './settings.ts';

const service = createAgentCliService();
export const {
  configureAgentCli,
  invalidateCliStatus,
  agentLogin,
  cliStatus,
  allCliStatus,
  agentCliDeps,
} = service;

/**
 * The owner's engine and onboarding settings (preferences kind `assistant`);
 * `db` is the caller's open transaction, when this is part of a larger save.
 */
export function assistantSettings(db?: DatabaseInterface) {
  const settings = createAssistantSettings(
    async () =>
      createPreferenceStore({
        db: db ?? (await getShellDb()),
      }) as unknown as AssistantPreferenceStore,
  );
  const write: typeof settings.write = async (patch) => {
    const saved = await settings.write(patch);
    // A different AI, or none: free the downloaded model it left running, once
    // an answer in progress has ended. Any later use starts it again.
    if (patch.engine || patch.aiSkipped)
      desktopManagedLocalModel()
        ?.unload?.(saved.aiSkipped ? undefined : saved.managedLocal?.targetId)
        .catch(() => {});
    return saved;
  };
  return { ...settings, write };
}

/**
 * Run `fn` as the verified owner with the two assistant-setting rights. The
 * caller has already checked the owner against shell.db (`ownerOf`); these
 * rights only open the non-secret `assistant` preference, so an install whose
 * owner role predates them still works (the role is reseeded on a later start).
 */
export function asSettingsOwner<T>(
  owner: Principal,
  fn: () => Promise<T>,
): Promise<T> {
  return runAs(
    {
      ...owner,
      scopes: [
        ...(owner.scopes ?? []),
        ASSISTANT_CUSTOMIZE_PERMISSION,
        ASSISTANT_PERSONALIZE_PERMISSION,
      ],
    },
    fn,
  );
}
