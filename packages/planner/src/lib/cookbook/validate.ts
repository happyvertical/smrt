import { english } from '../i18n/translate.js';
import { parseOverviews } from '../overviews/validate.ts';
import { type ParseCookbookOptions, parseCookbookWith } from './parse.ts';
import type { CookbookResult } from './types.ts';

const fail = (error: string): CookbookResult => ({ ok: false, error });

/**
 * Check an unknown value (a parsed file or stored JSON) and return a
 * normalised cookbook, or one clear sentence saying why not. Strict on
 * purpose: nothing is silently dropped, so a bad file never half-applies.
 * Page customisations are checked against the planner's widget registry; a
 * host without it uses `parseCookbookWith` (`./parse.ts`).
 */
export function parseCookbook(
  input: unknown,
  options: Omit<ParseCookbookOptions, 'overviews'> = {},
): CookbookResult {
  return parseCookbookWith(input, {
    ...options,
    overviews: (input, layout) =>
      parseOverviews(
        input,
        layout,
        options.translate ?? english,
        options.onDrop,
      ),
  });
}

/** Parse JSON text, then `parseCookbook` it. */
export function parseCookbookText(
  text: string,
  options: Omit<ParseCookbookOptions, 'overviews'> = {},
): CookbookResult {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return fail(
      (options.translate ?? english)(
        'planner.copy.this_file_is_not_valid_json_1f109b',
      ),
    );
  }
  try {
    return parseCookbook(value, options);
  } catch {
    return fail(
      (options.translate ?? english)(
        'planner.copy.this_file_is_not_a_valid_cookbook_3dd074',
      ),
    );
  }
}
