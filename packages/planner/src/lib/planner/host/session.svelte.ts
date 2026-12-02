import type { PlanSnapshot } from '@happyvertical/smrt-core/cookbook/engine';
import { untrack } from 'svelte';
import { cookbookStore } from '../../cookbook/store.svelte.ts';
import type { Cookbook } from '../../cookbook/types.ts';
import { parseCookbook } from '../../cookbook/validate.ts';
import {
  PlannerPresentationError,
  type PlannerPresenter,
  type PlannerTranslate,
} from '../../i18n/translate.js';

export interface HostPlan {
  planId: string;
  snapshot: PlanSnapshot;
  cookbook: Cookbook;
}
export type CallKitchenTool = (
  name: string,
  args: Record<string, unknown>,
) => Promise<unknown>;
let mounted = false;

/** One authoritative Kitchen plan projected into the stores the existing panels read. */
export function createHostSession(callTool: CallKitchenTool) {
  let current = $state.raw<HostPlan | null>(null);
  let busy = $state(false);
  let error = $state('');
  let errorPresent = $state.raw<PlannerPresenter | undefined>(undefined);
  const setError = (cause: unknown) => {
    error = cause instanceof Error ? cause.message : String(cause);
    errorPresent =
      cause instanceof PlannerPresentationError
        ? (t, locale) => cause.present(t, locale)
        : undefined;
  };
  let pendingPlanId = $state<string | null>(null);
  let draft = $state.raw<Cookbook | null>(null);
  let preservedDraft = $state.raw<Cookbook | null>(null);
  let pending = $state.raw<Record<string, unknown> | null>(null);
  let baseline = '';
  let disposed = false;
  const copy = (value: Cookbook): Cookbook => JSON.parse(JSON.stringify(value));
  function refresh(value: unknown) {
    if (disposed) return;
    const payload = value as {
      planId: string;
      state: Omit<HostPlan, 'planId'>;
    };
    const next = payload?.state
      ? { planId: payload.planId, ...payload.state }
      : (value as HostPlan);
    if (
      !next ||
      typeof next.planId !== 'string' ||
      !Number.isInteger(next.snapshot?.revision)
    )
      throw new PlannerPresentationError(
        'Kitchen did not return a plan snapshot.',
        { key: 'planner.copy.kitchen_did_not_return_a_plan_snapshot_33d58a' },
      );
    if (current && next.planId !== current.planId)
      throw new PlannerPresentationError('Kitchen returned a different plan.', {
        key: 'planner.copy.kitchen_returned_a_different_plan_9a979b',
      });
    const parsed = parseCookbook(next.cookbook);
    if (!parsed.ok)
      throw new PlannerPresentationError(parsed.error, (t) => {
        const localized = parseCookbook(next.cookbook, { translate: t });
        return localized.ok ? parsed.error : localized.error;
      });
    if (current && next.snapshot.revision < current.snapshot.revision) return;
    if (current && next.snapshot.revision === current.snapshot.revision) return;
    if (current && JSON.stringify(cookbookStore.snapshot()) !== baseline) {
      preservedDraft ??= copy(cookbookStore.snapshot());
      setError(
        new PlannerPresentationError(
          'Kitchen updated the plan while you were editing. Your draft is preserved; dismiss it to keep editing.',
          {
            key: 'planner.copy.kitchen_updated_the_plan_while_you_were_editing_your_dr_cce436',
          },
        ),
      );
    }
    current = { ...next, cookbook: copy(parsed.cookbook) };
    pendingPlanId = null;
    cookbookStore.apply(current.cookbook);
    cookbookStore.loaded = true;
    baseline = JSON.stringify(cookbookStore.snapshot());
  }
  async function invoke() {
    if (!pending || busy || disposed) return;
    busy = true;
    error = '';
    const submitted = draft;
    try {
      const result = (await callTool('run_commands', pending)) as HostPlan & {
        state?: unknown;
      } & { ok: boolean; error?: { message?: string } };
      if (disposed) return;
      if (result?.state || (result?.snapshot && result?.cookbook))
        refresh(result);
      if (!result?.ok) {
        pending = null;
        preservedDraft ??= submitted ? copy(submitted) : null;
        if (result?.error?.message) throw new Error(result.error.message);
        throw new PlannerPresentationError(
          'Kitchen rejected this edit. Your draft is preserved below; dismiss it to keep editing.',
          {
            key: 'planner.copy.kitchen_rejected_this_edit_your_draft_is_preserved_belo_a5e389',
          },
        );
      }
      pending = null;
      if (draft === submitted) draft = null;
    } catch (cause) {
      if (!disposed) {
        if (!pending) preservedDraft ??= submitted ? copy(submitted) : null;
        setError(cause);
      }
    } finally {
      busy = false;
    }
  }
  return {
    get current() {
      return current;
    },
    get busy() {
      return busy;
    },
    errorFor(t: PlannerTranslate, locale = 'en') {
      return error ? (errorPresent?.(t, locale) ?? error) : '';
    },
    get error() {
      return error;
    },
    get pendingPlanId() {
      return pendingPlanId;
    },
    get draft() {
      return draft;
    },
    get preservedDraft() {
      return preservedDraft;
    },
    dismissPreservedDraft() {
      preservedDraft = null;
      if (!pending) error = '';
    },
    get retryable() {
      return pending !== null;
    },
    /** Edits wait while a request is unresolved or a preserved draft is unacknowledged. */
    get locked() {
      return busy || pending !== null || preservedDraft !== null;
    },
    refresh,
    reportError(cause: unknown) {
      setError(cause);
    },
    receive(value: unknown) {
      if (disposed) return;
      const id = (value as { planId?: unknown } | null)?.planId;
      if (!current && typeof id === 'string') pendingPlanId = id;
      try {
        refresh(value);
        if (!pending && !draft) error = '';
      } catch (cause) {
        setError(cause);
      }
    },
    async connect(planId: string) {
      try {
        const result = await callTool('get_plan', { planId });
        if (disposed) return;
        refresh(result);
        if (!pending && !draft) error = '';
      } catch (cause) {
        if (!disposed) setError(cause);
      }
    },
    retry: invoke,
    mount() {
      if (mounted)
        throw new PlannerPresentationError(
          'Only one host-backed Planner may be mounted in this document.',
          {
            key: 'planner.copy.only_one_host_backed_planner_may_be_mounted_in_this_doc_3b07a1',
          },
        );
      mounted = true;
      const stop = $effect.root(() => {
        $effect(() => {
          const value = JSON.stringify(cookbookStore.snapshot());
          untrack(() => {
            if (!current || value === baseline || disposed) return;
            draft = JSON.parse(value);
            cookbookStore.apply(current.cookbook);
            baseline = JSON.stringify(cookbookStore.snapshot());
            if (busy || pending) {
              setError(
                new PlannerPresentationError(
                  'An edit is already pending. Your additional draft is preserved.',
                  {
                    key: 'planner.copy.an_edit_is_already_pending_your_additional_draft_is_pre_1fd7ba',
                  },
                ),
              );
              return;
            }
            pending = {
              planId: current.planId,
              id: crypto.randomUUID(),
              expectedRevision: current.snapshot.revision,
              commands: [
                {
                  name: 'import_cookbook',
                  input: { document: draft, replace: true },
                },
              ],
            };
            void invoke();
          });
        });
      });
      return () => {
        disposed = true;
        stop();
        mounted = false;
      };
    },
  };
}
export type HostSession = ReturnType<typeof createHostSession>;
