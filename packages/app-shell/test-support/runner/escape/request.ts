// TEST ONLY: stands in for a full escape from the sandbox. It takes the place
// of `src/runner/child-request.ts` in the bundle `bundle.ts` beside this file
// makes, and nowhere else (src/runner/escape.test.ts proves it). The child is
// otherwise the real one: warmed up, framed, one request, locked down. A body
// that starts with the mark is JavaScript that runs in the child as it is, with
// all of Node; any other body is answered by the real sandbox.
import { answer as real } from '../../../src/runner/child-request.ts';

export const ESCAPE_MARK = '{"smrtEscapeTest":"';

export async function answer(kind: number, body: Uint8Array): Promise<Buffer> {
  const text = Buffer.from(body).toString('utf8');
  if (!text.startsWith(ESCAPE_MARK)) return real(kind, body);
  const { smrtEscapeTest, input } = JSON.parse(text) as {
    smrtEscapeTest: string;
    input: unknown;
  };
  // A module, not eval: the child's own flags allow no code from strings.
  const url = `data:text/javascript;base64,${Buffer.from(smrtEscapeTest).toString('base64')}`;
  const attack = (await import(url)) as {
    default(input: unknown, request: { kind: number; body: string }): unknown;
  };
  try {
    const out = await attack.default(input, { kind, body: text });
    return Buffer.from(JSON.stringify({ out: out ?? null }));
  } catch (e) {
    return Buffer.from(JSON.stringify({ threw: String(e) }));
  }
}
