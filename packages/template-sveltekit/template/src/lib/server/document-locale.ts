/** Private streaming document projection; record and hydration text is opaque. */
export function documentLocaleTransform(
  presentation: () => { locale: string; direction: string },
) {
  let prefix = '';
  let complete = false;
  const prefixLimit = 64 * 1024;
  const unchanged = () => {
    complete = true;
    const html = prefix;
    prefix = '';
    return html;
  };
  function tagEnd(start: number): number {
    let quote = '';
    for (
      let index = start;
      index < Math.min(prefix.length, prefixLimit);
      index += 1
    ) {
      const char = prefix[index];
      if (quote) {
        if (char === quote) quote = '';
      } else if (char === '"' || char === "'") quote = char;
      else if (char === '>') return index;
    }
    return -1;
  }
  function openingTag(tag: string): string {
    const values = presentation();
    const edits: Array<{ start: number; end: number; value: string }> = [];
    let index = /^<html/i.exec(tag)?.[0].length ?? 0;
    while (index < tag.length) {
      while (/\s/.test(tag[index] ?? '') && index < tag.length) index += 1;
      if (tag[index] === '>' || tag[index] === '/' || index >= tag.length)
        break;
      const start = index;
      while (index < tag.length && !/[\s=/>]/.test(tag[index])) index += 1;
      const name = tag.slice(start, index).toLowerCase();
      while (index < tag.length && /\s/.test(tag[index])) index += 1;
      if (tag[index] !== '=') continue;
      index += 1;
      while (index < tag.length && /\s/.test(tag[index])) index += 1;
      const quote =
        tag[index] === '"' || tag[index] === "'" ? tag[index++] : '';
      const valueStart = index;
      while (
        index < tag.length &&
        (quote ? tag[index] !== quote : !/[\s>]/.test(tag[index]))
      )
        index += 1;
      const value = tag.slice(valueStart, index);
      if (name === 'lang' && value === '%smrt.locale%')
        edits.push({ start: valueStart, end: index, value: values.locale });
      if (name === 'dir' && value === '%smrt.direction%')
        edits.push({ start: valueStart, end: index, value: values.direction });
      if (quote) index += 1;
    }
    for (const edit of edits.reverse())
      tag = tag.slice(0, edit.start) + edit.value + tag.slice(edit.end);
    return tag;
  }
  return ({ html, done }: { html: string; done: boolean }): string => {
    if (complete) return html;
    prefix += html;
    // A malformed or absent document root must never buffer an unbounded body.
    let start = 0;
    while (start < Math.min(prefix.length, prefixLimit)) {
      while (
        start < Math.min(prefix.length, prefixLimit) &&
        /\s/.test(prefix[start])
      )
        start += 1;
      if (start === prefix.length) break;
      if (prefix.startsWith('<!--', start)) {
        const end = prefix.slice(0, prefixLimit).indexOf('-->', start + 4);
        if (end < 0) break;
        start = end + 3;
        continue;
      }
      if (/^<!doctype(?:\s|>)/i.test(prefix.slice(start))) {
        const end = tagEnd(start);
        if (end < 0) break;
        start = end + 1;
        continue;
      }
      const remaining = prefix.slice(start);
      if (
        remaining.length < 10 &&
        ['<!--', '<!doctype'].some((value) =>
          value.startsWith(remaining.toLowerCase()),
        )
      )
        break;
      const end = tagEnd(start);
      if (end < 0) {
        if (remaining.startsWith('<')) break;
        return unchanged();
      }
      if (!/^<html(?:\s|\/?>)/i.test(remaining)) return unchanged();
      const result =
        prefix.slice(0, start) +
        openingTag(prefix.slice(start, end + 1)) +
        prefix.slice(end + 1);
      complete = true;
      prefix = '';
      return result;
    }
    return done || prefix.length >= prefixLimit ? unchanged() : '';
  };
}
