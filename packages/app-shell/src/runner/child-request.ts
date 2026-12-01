// What a child does with its one request: take the code out of the body, run
// or check it in the engine's QuickJS sandbox, make the reply. The rows of a
// run are never parsed here, only inside the sandbox; what comes back is the
// sandbox's own text, which the client reads as untrusted.
import { MAX_ERROR_TEXT, SandboxError } from '../engine/method-bounds.ts';
import { checkSyntax, okReply, runMethodText } from '../engine/sandbox.ts';
import { KIND_CHECK, KIND_RUN } from './frame.ts';
import { MAX_CHECK_CHARS, MAX_CHECK_CODES } from './limits.ts';
import { MAX_REPLY_BYTES } from './wire.ts';

class BadRequest extends Error {
  constructor() {
    super('the request is not valid');
  }
}

const failure = (error: string) =>
  JSON.stringify({
    ok: false,
    error: error.slice(0, MAX_ERROR_TEXT),
  });

/** `{"code":"...",<the rest of the run's input>}`: the code, and `{<rest>}`. */
export function splitRun(text: string): { code: string; inputJson: string } {
  const open = '{"code":';
  if (!text.startsWith(`${open}"`)) throw new BadRequest();
  // The closing quote of the code, by its escapes.
  let end = open.length + 1;
  while (end < text.length && text[end] !== '"')
    end += text[end] === '\\' ? 2 : 1;
  if (!text.startsWith('","', end)) throw new BadRequest();
  let code: unknown;
  try {
    code = JSON.parse(text.slice(open.length, end + 1));
  } catch {
    throw new BadRequest();
  }
  return { code: code as string, inputJson: `{${text.slice(end + 2)}` };
}

async function run(text: string): Promise<string> {
  const { code, inputJson } = splitRun(text);
  return okReply(await runMethodText(code, inputJson));
}

async function check(text: string): Promise<string> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new BadRequest();
  }
  const codes = (value as { codes?: unknown } | null)?.codes;
  if (
    !Array.isArray(codes) ||
    Object.keys(value as object).join() !== 'codes' ||
    codes.length > MAX_CHECK_CODES ||
    !codes.every((c) => typeof c === 'string') ||
    codes.reduce((n, c) => n + c.length, 0) > MAX_CHECK_CHARS
  )
    throw new BadRequest();
  const problems: (string | null)[] = [];
  for (const code of codes) problems.push(await checkSyntax(code));
  return JSON.stringify({ ok: true, problems });
}

/** The reply to one request, always within the reply limit. */
export async function answer(kind: number, body: Uint8Array): Promise<Buffer> {
  let reply: string;
  try {
    if (kind !== KIND_RUN && kind !== KIND_CHECK) throw new BadRequest();
    let text: string;
    try {
      text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
        body,
      );
    } catch {
      throw new BadRequest();
    }
    reply = await (kind === KIND_RUN ? run(text) : check(text));
  } catch (e) {
    // Only texts meant for the method's author; nothing else leaves.
    reply = failure(
      e instanceof BadRequest || e instanceof SandboxError
        ? e.message
        : 'the method failed',
    );
  }
  const bytes = Buffer.from(reply, 'utf8');
  return bytes.length <= MAX_REPLY_BYTES
    ? bytes
    : Buffer.from(failure('the method returned too much'), 'utf8');
}
