/** Request-local, bounded prefix transform. Body and hydration bytes are never searched. */
export function documentLocale(
  presentation: () => { locale: string; direction: string },
) {
  let prefix = '';
  let finished = false;
  return ({ html, done }: { html: string; done: boolean }): string => {
    if (finished) return html;
    prefix += html;
    const flush = () => {
      finished = true;
      const value = prefix;
      prefix = '';
      return value;
    };
    let cursor = 0;
    while (cursor < prefix.length) {
      while (
        /\s/.test(prefix[cursor] ?? '') &&
        cursor < prefix.length &&
        cursor < 65536
      )
        cursor++;
      if (cursor >= 65536) return flush();
      if (cursor === prefix.length) break;
      if (prefix.startsWith('<!--', cursor)) {
        const end = prefix.indexOf('-->', cursor + 4);
        if (end >= 65536) return flush();
        if (end < 0) break;
        cursor = end + 3;
        continue;
      }
      // An incomplete comment/doctype/html prefix may span chunks.
      if (prefix[cursor] !== '<') return flush();
      let quote = '';
      let end = cursor + 1;
      for (; end < prefix.length && end < 65536; end++) {
        const char = prefix[end];
        if (quote) {
          if (char === quote) quote = '';
        } else if (char === '"' || char === "'") quote = char;
        else if (char === '>') break;
      }
      if (end >= 65536) return flush();
      if (end === prefix.length) break;
      const tag = prefix.slice(cursor, end + 1);
      if (/^<!doctype\s/i.test(tag)) {
        cursor = end + 1;
        continue;
      }
      if (!/^<html(?:\s|>)/i.test(tag)) return flush();
      const { locale, direction } = presentation();
      // Lex attributes rather than matching inside another attribute's quoted value.
      const attributes =
        /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
      attributes.lastIndex = 5;
      const replacements: { start: number; end: number; value: string }[] = [];
      for (
        let attribute = attributes.exec(tag);
        attribute;
        attribute = attributes.exec(tag)
      ) {
        const name = attribute[1].toLowerCase();
        const value = attribute[2] ?? attribute[3] ?? attribute[4];
        const replacement =
          name === 'lang' && value === '%smrt.locale%'
            ? locale
            : name === 'dir' && value === '%smrt.direction%'
              ? direction
              : null;
        if (replacement === null) continue;
        const valueStart = attribute.index + attribute[0].indexOf('=') + 1;
        const start =
          attribute.index +
          attribute[0].length -
          (attribute[2] !== undefined || attribute[3] !== undefined
            ? value.length + 1
            : value.length);
        // Presentation policy supplies locale/direction; escape even malformed input safely.
        const escaped = replacement.replace(
          /[&<>"'\s`=]/g,
          (char) => `&#${char.charCodeAt(0)};`,
        );
        if (start >= valueStart)
          replacements.push({
            start: cursor + start,
            end: cursor + start + value.length,
            value: escaped,
          });
      }
      for (const change of replacements.reverse())
        prefix =
          prefix.slice(0, change.start) +
          change.value +
          prefix.slice(change.end);
      return flush();
    }
    return done || prefix.length >= 65536 ? flush() : '';
  };
}
