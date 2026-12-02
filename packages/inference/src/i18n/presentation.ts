import { messageCatalog } from './catalog.generated.js';

/** A request-local translator; no Svelte dependency or global locale. */
export type InferenceTranslate = (
  key: string,
  vars?: Record<string, string | number>,
) => string;

const escapePattern = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const patterns = messageCatalog.messages
  .filter((message) => message.key.startsWith('inference.presentation.'))
  .map((message) => {
    const names: string[] = [];
    const literalVariables = Object.fromEntries(
      [...message.template.matchAll(/\{([^{}]+)\}/g)]
        .filter((match) => !/^[A-Za-z]\w*$/.test(match[1]))
        .map((match) => [match[1].trim(), match[0]]),
    );
    let previous = 0;
    let pattern = '^';
    let literalLength = 0;
    for (const match of message.template.matchAll(/\{([A-Za-z]\w*)\}/g)) {
      const literal = message.template.slice(previous, match.index);
      pattern += `${escapePattern(literal)}(.*?)`;
      literalLength += literal.length;
      names.push(match[1]);
      previous = (match.index ?? 0) + match[0].length;
    }
    const tail = message.template.slice(previous);
    return {
      key: message.key,
      names,
      literalVariables,
      expression: new RegExp(`${pattern}${escapePattern(tail)}$`, 's'),
      literalLength: literalLength + tail.length,
    };
  })
  // A specific failure reason wins over the generic "answered {status}" shape.
  .sort(
    (a, b) => b.literalLength - a.literalLength || a.key.localeCompare(b.key),
  );

/** Render an explicit producer-selected key, with the canonical English fallback. */
export function inferenceMessage(
  key: string,
  variables: Record<string, string | number> = {},
  translate?: InferenceTranslate,
): string {
  const localized = translate?.(key, variables);
  if (localized !== undefined && localized !== key) return localized;
  const template =
    messageCatalog.messages.find((message) => message.key === key)?.template ??
    key;
  return template.replace(/\{([A-Za-z]\w*)\}/g, (raw, name: string) =>
    String(variables[name] ?? raw),
  );
}

/** Private, non-enumerable presentation metadata; never part of a DTO. */
const presentation = Symbol('inference presentation');
type Hint = { text: string; render: (translate: InferenceTranslate) => string };
type Presented = { [presentation]?: Record<string, Hint> };

/** Called only where this package constructs stock diagnostic prose. */
export function knownInferenceText(
  text: string,
  translate?: InferenceTranslate,
): string {
  if (!translate) return text;
  for (const pattern of patterns) {
    const match = pattern.expression.exec(text);
    if (!match) continue;
    const variables = Object.fromEntries(
      pattern.names.map((name, index) => [name, match[index + 1]]),
    );
    const rendered = translate(pattern.key, {
      ...pattern.literalVariables,
      ...variables,
    });
    return rendered === pattern.key ? text : rendered;
  }
  return text;
}

/** Attach provenance at the owning producer, never by inspecting host DTOs. */
export function withInferencePresentation<T extends object>(
  value: T,
  field: keyof T & string,
  render?: (translate: InferenceTranslate) => string,
): T {
  const text = String(value[field]);
  const hints = (value as Presented)[presentation] ?? {};
  Object.defineProperty(value, presentation, {
    value: {
      ...hints,
      [field]: { text, render: render ?? ((t) => knownInferenceText(text, t)) },
    },
    enumerable: false,
    configurable: true,
  });
  return value;
}

/** Unknown text, even equal to stock copy, stays literal without producer provenance. */
export function translateInferenceText(
  text: string,
  translate?: InferenceTranslate,
  owner?: object,
  field = 'message',
): string {
  const hint = (owner as Presented | undefined)?.[presentation]?.[field];
  return translate && hint?.text === text ? hint.render(translate) : text;
}
