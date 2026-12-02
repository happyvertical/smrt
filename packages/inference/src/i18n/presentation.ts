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

/**
 * Translate only this package's known presentation vocabulary at the display
 * boundary. Raw protocol results and unknown host/upstream text stay unchanged.
 * Captured identifiers, URLs and diagnostic values are never translated.
 */
export function translateInferenceText(
  text: string,
  translate?: InferenceTranslate,
): string {
  if (!translate) return text;
  for (const pattern of patterns) {
    const match = pattern.expression.exec(text);
    if (!match) continue;
    const variables = Object.fromEntries(
      pattern.names.map((name, index) => [
        name,
        name === 'reason'
          ? translateInferenceText(match[index + 1], translate)
          : name === 'references'
            ? match[index + 1]
                .split(', ')
                .map((part) => translateInferenceText(part, translate))
                .join(', ')
            : match[index + 1],
      ]),
    );
    const rendered = translate(pattern.key, {
      ...pattern.literalVariables,
      ...variables,
    });
    return rendered === pattern.key ? text : rendered;
  }
  return text;
}
