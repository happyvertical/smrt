/** Pure presentation contract for package-authored fallback replies. */
const CONTENT_KEYS = {
  'empty-answer': 'chat.feedback.empty_answer',
  'turn-budget': 'chat.feedback.turn_budget',
  'approval-denied':
    'chat.route_feedback.the_owner_denied_this_tool_call_it_did_not_run',
  'workflow-handoff': 'chat.feedback.workflow_handoff',
} as const;
export type AssistantInterfaceMessage = keyof typeof CONTENT_KEYS;
export type AssistantContentKey =
  (typeof CONTENT_KEYS)[AssistantInterfaceMessage];
export const ASSISTANT_INTERFACE_MESSAGE_METADATA = '_smrtInterfaceMessage';

/** Expose only known package markers on assistant rows, never arbitrary metadata. */
export function ownedAssistantContentKey(
  metadata: unknown,
  role: string,
): AssistantContentKey | undefined {
  if (
    role !== 'assistant' ||
    !metadata ||
    typeof metadata !== 'object' ||
    Array.isArray(metadata)
  )
    return undefined;
  const marker = (metadata as Record<string, unknown>)[
    ASSISTANT_INTERFACE_MESSAGE_METADATA
  ];
  return typeof marker === 'string' && Object.hasOwn(CONTENT_KEYS, marker)
    ? CONTENT_KEYS[marker as AssistantInterfaceMessage]
    : undefined;
}
export function isAssistantContentKey(
  value: unknown,
): value is AssistantContentKey {
  return (
    typeof value === 'string' &&
    (Object.values(CONTENT_KEYS) as string[]).includes(value)
  );
}
