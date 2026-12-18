/**
 * ASCII-only runtime JavaScript for `dist` (#6350).
 *
 * V8 keeps a script's source as a one-byte string only when every character
 * fits in one byte; a single em-dash or emoji makes the whole file two-byte,
 * and every worker thread that loads it holds the doubled copy. The build
 * therefore writes every character above U+007F as a `\uXXXX` escape, which
 * is valid in string, template, regular-expression and identifier positions
 * and evaluates to the same value.
 */

/**
 * Replace each non-ASCII UTF-16 code unit with a `\uXXXX` escape.
 *
 * A character that follows an unpaired backslash (an identity escape such as
 * `\é`) consumes that backslash, so `é` is not read as `\\` + `u00e9`.
 *
 * @param {string} code JavaScript source text.
 * @returns {string} The same program with ASCII-only source text.
 */
export function escapeNonAscii(code) {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the range is the point.
  if (!/[^\x00-\x7f]/.test(code)) return code;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the range is the point.
  return code.replace(/(\\*)([^\x00-\x7f]+)/g, (_match, slashes, run) => {
    const kept = slashes.length % 2 === 1 ? slashes.slice(1) : slashes;
    let out = kept;
    for (let i = 0; i < run.length; i++) {
      out += `\\u${run.charCodeAt(i).toString(16).padStart(4, '0')}`;
    }
    return out;
  });
}

/**
 * Rolldown/Vite plugin that escapes non-ASCII characters in every emitted
 * JavaScript chunk. It runs in `generateBundle`, after Rolldown has finished
 * its own code generation (a `renderChunk` rewrite is regenerated away for
 * some chunks). Sourcemap columns on the few affected lines move; lines do
 * not.
 *
 * @returns {{ name: string, generateBundle: (options: unknown, bundle: Record<string, { type: string, code?: string }>) => void }}
 */
export function asciiOnlyOutput() {
  return {
    name: 'smrt-ascii-only-output',
    generateBundle(_options, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type === 'chunk' && typeof chunk.code === 'string') {
          chunk.code = escapeNonAscii(chunk.code);
        }
      }
    },
  };
}
