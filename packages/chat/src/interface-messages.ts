/** Pure presentation contract for package-authored fallback replies. */
const CONTENT_KEYS = {
  'empty-answer': 'chat.feedback.empty_answer',
  'turn-budget': 'chat.feedback.turn_budget',
  'approval-denied':
    'chat.route_feedback.the_owner_denied_this_tool_call_it_did_not_run',
  'workflow-handoff': 'chat.feedback.workflow_handoff',
  'approval-waiting': 'chat.feedback.approval_waiting',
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

/** Contextual form/record/section binding stored with an assistant thread. */
export interface AssistantThreadContextScope {
  sectionId?: string;
  parentType?: string;
  parentId?: string;
  surfaceId?: string;
  label?: string;
  href?: string;
}

const SCOPE_KEYS: readonly (keyof AssistantThreadContextScope)[] = [
  'sectionId',
  'parentType',
  'parentId',
  'surfaceId',
  'label',
  'href',
];

const MAX_SCOPE_FIELD_LENGTH = 512;

export interface ParsedThreadContextScope {
  scope: AssistantThreadContextScope | null;
  error?: string;
}

/**
 * Validate and normalize an incoming thread context scope.
 * Rejects non-object values, invalid field types, and oversized fields; returns
 * `null` when empty or omitted.
 */
export function parseAssistantThreadContextScope(
  raw: unknown,
): ParsedThreadContextScope {
  if (raw === undefined || raw === null) {
    return { scope: null };
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return { scope: null, error: 'contextScope must be a JSON object.' };
  }
  const record = raw as Record<string, unknown>;
  const out: AssistantThreadContextScope = {};
  let hasField = false;
  for (const key of SCOPE_KEYS) {
    const val = record[key];
    if (val === undefined || val === null) continue;
    if (typeof val !== 'string') {
      return {
        scope: null,
        error: `contextScope.${key} must be a string.`,
      };
    }
    const trimmed = val.trim();
    if (!trimmed) continue;
    if (trimmed.length > MAX_SCOPE_FIELD_LENGTH) {
      return {
        scope: null,
        error: `contextScope.${key} must be at most ${MAX_SCOPE_FIELD_LENGTH} characters.`,
      };
    }
    out[key] = trimmed;
    hasField = true;
  }
  return { scope: hasField ? out : null };
}

/** Lenient normalizer for transport wire shapes; drops malformed scope data. */
export function sanitizeAssistantThreadContextScope(
  raw: unknown,
): AssistantThreadContextScope | null {
  return parseAssistantThreadContextScope(raw).scope;
}
