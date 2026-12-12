import type { HostOperationDefinition } from '@happyvertical/smrt-core/operation-surface';
import type { InferenceSettingsOperationName } from '@happyvertical/smrt-inference/provider-settings/operations';
import type { LanguageSwitchOperationName } from '@happyvertical/smrt-languages/switching/operations';

/** What a settings screen needs from the application. */
export interface RecipeSettingsHost<Name extends string> {
  /**
   * One operation with the signed-in person's own authority, normally
   * `createOperationRestClient(OPERATIONS, { basePath })`.
   */
  call: (
    name: Name,
    input?: Record<string, unknown>,
  ) => Promise<Record<string, unknown>>;
  /** Recipe panels only load and offer operations explicitly allowed by the host. */
  can?: (operation: Name) => boolean;
  /** After a write succeeded, from the screen or an agent. */
  onchange?: (operation: Name, result: Record<string, unknown>) => void;
  /** `false` registers no WebMCP tools. */
  agentTools?: boolean;
  /** Set only where the agent runtime already asked the person. */
  confirmToolWrite?: (request: {
    operation: Name;
    input: Record<string, unknown>;
  }) => boolean | Promise<boolean>;
}

export type LanguageSwitchHost =
  RecipeSettingsHost<LanguageSwitchOperationName>;
export type InferenceProviderHost =
  RecipeSettingsHost<InferenceSettingsOperationName>;

export interface OperationToolsProps<Name extends string> {
  /** Distinguishes one operation list from another. */
  group: string;
  operations: readonly HostOperationDefinition<Name>[];
  host: RecipeSettingsHost<Name>;
  /** Optional application visibility policy for discovery and calls. */
  allowed?: (operation: Name) => boolean;
  /** After a write an agent made. */
  onagentwrite?: () => void;
  /** The confirmation's wording, where "settings" would be wrong. */
  confirmText?: { title: string; message: string };
}
