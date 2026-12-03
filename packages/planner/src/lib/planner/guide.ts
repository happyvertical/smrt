import type { ShellTargets } from '@happyvertical/smrt-svelte/workspace';
import { highlightControl } from '@happyvertical/smrt-ui/forms';
import { tick } from 'svelte';
import { translatePlannerStock } from '../i18n/stock.js';
import { english, type PlannerTranslate } from '../i18n/translate.js';
import type { BatchResult, PlanSnapshot } from './commands/index.ts';

export type PlannerGuideControl =
  | 'build'
  | 'export'
  | 'chef'
  | 'edit'
  | 'specs'
  | 'styles';
export const PLANNER_GUIDE_CONTROLS = {
  build: {
    targetId: 'item:planner-host-action',
    label: 'Build it',
    description:
      'Build it prepares your current plan and conversation for the next build step.',
  },
  export: {
    targetId: 'item:planner-export',
    label: 'Export',
    description:
      'Export opens the cookbook download and prompt options for your current plan.',
  },
  chef: {
    targetId: 'item:planner-customize',
    label: 'Plan the app',
    description:
      'The chef hat opens Cookbooks, Recipes, Theme and Settings to plan your app.',
  },
  specs: {
    targetId: 'item:planner-specs',
    label: 'Specs',
    description:
      'Specs holds anything your app must also do beyond its features.',
  },
  styles: {
    targetId: 'item:planner-styles',
    label: 'Styles',
    description: 'Styles changes how your app looks: theme and settings.',
  },
  edit: {
    targetId: 'item:layout-edit',
    label: 'Edit',
    description:
      'Edit lets you rearrange the menu and page layout in the planner.',
  },
} satisfies Record<
  PlannerGuideControl,
  { targetId: string; label: string; description: string }
>;

export interface PlannerGuideResult {
  ok: boolean;
  targetId?: string;
  label?: string;
  description?: string;
  reason?: string;
}
export interface PlannerGuideHandle {
  highlight(
    input:
      | { kind: 'arrival'; holdMs?: number }
      | { kind: 'control'; control: PlannerGuideControl; holdMs?: number }
      | {
          kind: 'addition';
          before: PlanSnapshot;
          result: BatchResult;
          holdMs?: number;
        },
  ): Promise<PlannerGuideResult>;
  dismiss(): void;
}
/** Semantic target choice is based on actual before/after execution, never catalog order. */
export function additionGuideTarget(before: PlanSnapshot, result: BatchResult) {
  if (!result.ok || !result.receipt.changed || result.replayed) return;
  const previous = new Set(
    before.sections.flatMap((section) => section.items.map((item) => item.id)),
  );
  for (const section of result.snapshot.sections) {
    if (section.hidden) continue;
    const item = section.items.find(
      (value) => !value.hidden && !previous.has(value.id),
    );
    if (item) return { section, item };
  }
}
/** Default spotlight lifetime, and the bounds a host may hold one for. */
export const GUIDE_HOLD_MS = { default: 6000, min: 1000, max: 30000 } as const;
export function guideHold(holdMs: unknown): number {
  return typeof holdMs === 'number' && Number.isFinite(holdMs)
    ? Math.min(GUIDE_HOLD_MS.max, Math.max(GUIDE_HOLD_MS.min, holdMs))
    : GUIDE_HOLD_MS.default;
}
export function createPlannerGuide(options: {
  targets?: ShellTargets;
  t?: PlannerTranslate;
  hasMessage?: (key: string) => boolean;
  isMounted: () => boolean;
  revealMenu?: () => void;
}): PlannerGuideHandle {
  const t = options.t ?? english;
  const stock = (text: string) => translatePlannerStock(text, t);
  let active: HTMLElement | undefined;
  let clearHighlight: (() => void) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let ticket = 0;
  let arrivalShown = false;
  const clear = () => {
    if (timer) clearTimeout(timer);
    timer = undefined;
    clearHighlight?.();
    clearHighlight = undefined;
    if (active) {
      delete active.dataset.smrtHighlighted;
      active.removeEventListener('click', dismiss);
    }
    active = undefined;
    if (typeof document !== 'undefined')
      document.removeEventListener('keydown', onKey);
  };
  const dismiss = () => {
    ticket++;
    clear();
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key === 'Escape') dismiss();
  };
  return {
    dismiss,
    async highlight(input) {
      // A host narrating the guide may hold it for as long as it speaks.
      const hold = guideHold(input.holdMs);
      if (input.kind === 'arrival' && arrivalShown)
        return {
          ok: false,
          reason: t('planner.copy.arrival_guidance_was_already_shown_72131c'),
        };
      const request = ++ticket;
      const added =
        input.kind === 'addition'
          ? additionGuideTarget(input.before, input.result)
          : undefined;
      if (input.kind === 'addition' && !added)
        return {
          ok: false,
          reason: t('planner.copy.no_new_visible_menu_item_was_added_f069c3'),
        };
      if (added) options.revealMenu?.();
      await tick();
      if (!options.isMounted() || request !== ticket)
        return {
          ok: false,
          reason: t('planner.copy.guidance_is_no_longer_active_dbca8f'),
        };
      const control =
        PLANNER_GUIDE_CONTROLS[
          input.kind === 'control' ? input.control : 'edit'
        ];
      const targetId = added?.section.id ?? control.targetId;
      const node =
        options.targets?.get(targetId) ??
        (added ? options.targets?.get(added.item.id) : undefined);
      if (!node)
        return {
          ok: false,
          reason: t(
            'planner.copy.the_actual_guide_target_is_not_available_7f9ad6',
          ),
        };
      clear();
      active = node;
      clearHighlight = highlightControl(node, hold, {
        presentation: 'spotlight',
        dismissLabel: t('planner.copy.dismiss_guidance_411f96'),
        onDismiss: dismiss,
      });
      if (request !== ticket)
        return {
          ok: false,
          reason: t(
            'planner.copy.the_actual_guide_target_is_not_visible_4c16f8',
          ),
        };
      if (input.kind === 'arrival') arrivalShown = true;
      node.addEventListener('click', dismiss, { once: true });
      document.addEventListener('keydown', onKey);
      timer = setTimeout(clear, hold);
      // Only an explicit code-origin key can opt a section label into presentation.
      // Resolve on each request through the current store, never the persisted label.
      const sectionKey = added?.section.labelKey;
      const sectionLabel =
        sectionKey && options.hasMessage?.(sectionKey)
          ? t(sectionKey)
          : added?.section.label;
      return {
        ok: true,
        targetId: node.dataset.smrtTarget ?? targetId,
        label: sectionLabel ?? stock(control.label),
        description: added
          ? t(
              'planner.copy.find_item_under_section_in_the_planner_s_main_menu_bca17b',
              { item: added.item.label, section: sectionLabel },
            )
          : stock(control.description),
      };
    },
  };
}
