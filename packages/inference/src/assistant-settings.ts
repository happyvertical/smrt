/**
 * The assistant's ordinary settings (#5005), edited in the inference settings
 * panel and stored by smrt-preferences' `assistant-settings` kind. App-wide
 * owner choices; never accepted from a model. Every switch defaults on.
 * Browser-safe.
 */

/**
 * What an AI on this computer may change without asking first. It never limits
 * what the AI can do, only what waits for the owner.
 *
 * - `graded`: as far as the model's grade goes (an ungraded one always asks).
 * - `ask`: ask before every change.
 * - `records`: add and edit single records directly, ask before anything else.
 * - `full`: the same rules as an online AI.
 */
export const LOCAL_AUTONOMY_CHOICES = [
  'graded',
  'ask',
  'records',
  'full',
] as const;
export type LocalAutonomy = (typeof LOCAL_AUTONOMY_CHOICES)[number];

export interface AssistantSettings {
  /**
   * When chat asks for a tool limited to workflow runs, hand the request to a
   * workflow run instead of refusing it.
   */
  escalateToWorkflow?: boolean;
  /** Show a workflow run's proposed changes before applying them. */
  previewBeforeApply?: boolean;
  /** Ask the owner before chat deletes or removes anything. */
  requireRemovalApproval?: boolean;
  /** Run Claude Code and Codex in the app's protected tool setup. */
  protectLocalCli?: boolean;
  /** What an AI on this computer may change without asking. */
  localAutonomy?: LocalAutonomy;
}

/** The switches' names, in display order. */
export const ASSISTANT_SETTING_KEYS = [
  'escalateToWorkflow',
  'previewBeforeApply',
  'requireRemovalApproval',
  'protectLocalCli',
] as const satisfies readonly (keyof AssistantSettings)[];

/** Every setting resolved: an absent switch is on. */
export function resolveAssistantSettings(
  settings: AssistantSettings | null | undefined,
): Required<AssistantSettings> {
  return {
    escalateToWorkflow: settings?.escalateToWorkflow !== false,
    previewBeforeApply: settings?.previewBeforeApply !== false,
    requireRemovalApproval: settings?.requireRemovalApproval !== false,
    protectLocalCli: settings?.protectLocalCli !== false,
    localAutonomy: settings?.localAutonomy ?? 'graded',
  };
}

/** True when `value` holds only known settings, each with a value it can have. */
export function isAssistantSettings(
  value: unknown,
): value is AssistantSettings {
  return (
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.entries(value).every(([key, setting]) =>
      key === 'localAutonomy'
        ? (LOCAL_AUTONOMY_CHOICES as readonly unknown[]).includes(setting)
        : (ASSISTANT_SETTING_KEYS as readonly string[]).includes(key) &&
          typeof setting === 'boolean',
    )
  );
}
