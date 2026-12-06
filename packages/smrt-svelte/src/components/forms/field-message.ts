/** Keep code-owned field errors reactive without translating arbitrary engine/user messages. */
export type FieldMessage = string | (() => string) | null;
export class FieldMessageError extends Error {
  constructor(
    readonly messageKey: string,
    message: string,
  ) {
    super(message);
  }
}
export function resolveFieldMessage(message: FieldMessage): string | null {
  return typeof message === 'function' ? message() : message;
}
export function captureFieldError(
  error: unknown,
  translate: (key: string) => string,
  fallbackKey: string,
): FieldMessage {
  if (error instanceof Error) {
    const key =
      Object.hasOwn(error, 'messageKey') &&
      'messageKey' in error &&
      typeof error.messageKey === 'string'
        ? error.messageKey
        : undefined;
    const raw = String(error.message);
    if (key)
      return () => {
        const text = translate(key);
        return text === key ? raw : text;
      };
    return raw;
  }
  return () => translate(fallbackKey);
}
