import type { AIToolCall } from '@happyvertical/ai';

/** This product only publishes complete, vetted answer text. The provider
 * already separates structured reasoning. This guard handles mixed content. */
export const MAX_ANSWER_CHARS = 65_536;

type Framing = 'structured' | 'qwen' | 'legacy';
const TAG_NAMES = ['think', 'thinking', 'reasoning', 'analysis'];
const MARKERS = TAG_NAMES.flatMap((tag) => [`<${tag}>`, `</${tag}>`]);

function unfinishedMarker(candidate: string) {
  const suffix = candidate.match(/<[^<>`~\r\n]*$/)?.[0].toLowerCase();
  return (
    suffix !== undefined &&
    suffix.length > 1 &&
    (MARKERS.some((marker) => marker.startsWith(suffix)) ||
      /<\s*\/?\s*(?:thinking|think|reasoning|analysis)\b/i.test(suffix))
  );
}

export function answerFraming(replyModel?: string): Framing {
  return typeof replyModel === 'string' && /(?:^|[/:._-])qwen/i.test(replyModel)
    ? 'qwen'
    : 'structured';
}

export function assistantAnswer(candidate: unknown, framing: Framing): string {
  if (typeof candidate !== 'string' || candidate.length > MAX_ANSWER_CHARS)
    return '';
  const tokens =
    /(`+|~{3,})|<\s*(\/)?\s*(thinking|think|reasoning|analysis)\b([^<>]*)>/gi;
  let literal: string | undefined;
  let open: string | undefined;
  let usedBoundary = false;
  let cursor = 0;
  let answer = '';
  for (const token of candidate.matchAll(tokens)) {
    const [marker, fence, closing, kind, attributes] = token;
    if (fence) {
      if (!literal) literal = fence;
      else if (literal === fence) literal = undefined;
      continue;
    }
    if (literal) continue;
    if (attributes.trim()) return '';
    const tag = kind.toLowerCase();
    if (!closing) {
      if (open || unfinishedMarker(candidate.slice(cursor, token.index)))
        return '';
      answer += candidate.slice(cursor, token.index);
      open = tag;
    } else if (!open) {
      // Observed in Qwen over both native and compatible bindings. The
      // preceding bytes cannot be classified as answer text.
      if (usedBoundary || framing === 'structured') return '';
      answer = '';
    } else if (open === tag) {
      open = undefined;
    } else {
      return '';
    }
    usedBoundary = true;
    cursor = token.index + marker.length;
  }
  const tail = candidate.slice(cursor);
  if (open || unfinishedMarker(tail)) return '';
  if (literal && /<\/?(?:think|reasoning|analysis)\b/i.test(tail)) return '';
  return usedBoundary ? (answer + tail).trim() : candidate;
}

/** Preserve only the typed call fields needed for replay. Gemini's opaque
 * signature is protocol data. Anthropic thinking blocks include raw text. */
export function answerToolCall(call: AIToolCall): AIToolCall {
  return {
    id: call.id,
    type: 'function',
    function: { name: call.function.name, arguments: call.function.arguments },
    ...(typeof call.thoughtSignature === 'string' &&
    /^[A-Za-z0-9+/=_-]{1,32768}$/.test(call.thoughtSignature)
      ? { thoughtSignature: call.thoughtSignature }
      : {}),
  };
}
