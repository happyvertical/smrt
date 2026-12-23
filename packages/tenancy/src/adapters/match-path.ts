/**
 * Path matching for the adapters' `excludePaths`.
 *
 * `*` matches any run of characters (including `/` and none), `?` matches
 * exactly one character, and every other character is literal. The whole path
 * must match, case-sensitively.
 *
 * A match excludes the request from tenant context, so this deliberately does
 * not build a regular expression: nothing else in a pattern has a special
 * meaning, and the cost stays within `path.length * pattern.length`.
 */
export function matchPath(path: string, pattern: string): boolean {
  let p = 0;
  let s = 0;
  let star = -1;
  let resume = 0;
  while (s < path.length) {
    if (pattern[p] === '*') {
      star = p++;
      resume = s;
    } else if (pattern[p] === '?' || pattern[p] === path[s]) {
      p++;
      s++;
    } else if (star >= 0) {
      // Let the last `*` take one more character and try again.
      p = star + 1;
      s = ++resume;
    } else {
      return false;
    }
  }
  while (pattern[p] === '*') p++;
  return p === pattern.length;
}
