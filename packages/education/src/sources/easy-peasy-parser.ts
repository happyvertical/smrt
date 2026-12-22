import {
  collapseWhitespace,
  decodeEntities,
  matchElements,
  matchOpenTags,
  removeComments,
  removeScriptsAndStyles,
  stripTags,
} from './html-text.js';

/** A pointer-only representation of an Easy Peasy lesson. */
export interface ParsedSourceLesson {
  day: number;
  title: string;
  externalRef: string;
  externalUrl: string;
  worksheet: boolean;
  printableUrl?: string;
}

export interface ParsedSourceCourse {
  title: string;
  lessons: ParsedSourceLesson[];
  packetUrl?: string;
}

const approvedHosts = new Set([
  'allinonehomeschool.com',
  'www.allinonehomeschool.com',
]);

/**
 * Resolve and constrain source URLs before either fetching or retaining them.
 * Easy Peasy links must remain HTTPS links to the source site; imported data
 * must never become an open redirect or a pointer to a third-party PDF.
 */
export function validateEasyPeasyUrl(value: string, baseUrl?: string): string {
  let url: URL;
  try {
    url = new URL(value, baseUrl);
  } catch {
    throw new Error('Easy Peasy URL is invalid.');
  }
  if (url.protocol !== 'https:' || url.port || !approvedHosts.has(url.hostname))
    throw new Error('Easy Peasy URL must use an approved HTTPS source host.');
  if (url.username || url.password)
    throw new Error('Easy Peasy URL must not include credentials.');
  return url.toString();
}

interface HeadingMatch {
  index: number;
  end: number;
  text: string;
  /** The official daily container is authoritative even when it lacks a heading. */
  day?: number;
  fragment?: string;
  title?: string;
  containerEnd?: number;
  levelRange?: readonly [number, number];
  hasLessonMarker?: boolean;
}

interface LinkMatch {
  href: string;
  text: string;
}

const htmlEntities: Readonly<Record<string, string>> = {
  '&amp;': '&',
  '&apos;': "'",
  '&gt;': '>',
  '&lt;': '<',
  '&nbsp;': ' ',
  '&quot;': '"',
};

function decodeHtml(value: string): string {
  return decodeEntities(value, htmlEntities, {
    numeric: true,
    ignoreCase: true,
  });
}

function textContent(value: string): string {
  return collapseWhitespace(decodeHtml(stripTags(value)));
}

function attribute(attributes: string, name: string): string | undefined {
  const match = new RegExp(
    `(?:^|[\\t\\n\\f\\r ])${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`,
    'i',
  ).exec(attributes);
  return match?.[1] ?? match?.[2] ?? match?.[3];
}

/** Return the end of a div without mistaking a nested layout div for its end. */
function closingDivEnd(html: string, start: number): number {
  let depth = 1;
  const tags = matchOpenTags(html, 'div', { from: start, closing: true });
  for (const tag of tags) {
    if (html[tag.index + 1] === '/') depth -= 1;
    else depth += 1;
    if (depth === 0) return tag.end;
  }
  return start;
}

/** A div whose first child is bold, as `<div>\s*<b>…</b>`. */
function* directDivBold(
  html: string,
): Generator<{ index: number; end: number; content: string }> {
  const opener = /\s*<(?:strong|b)\b/iy;
  const closer = /<\/(?:strong|b)\s*>/gi;
  let consumed = 0;
  for (const div of matchOpenTags(html, 'div')) {
    if (div.index < consumed) continue;
    opener.lastIndex = div.end;
    if (!opener.test(html)) continue;
    const gt = html.indexOf('>', opener.lastIndex);
    if (gt < 0) return;
    closer.lastIndex = gt + 1;
    const end = closer.exec(html);
    if (!end) return;
    consumed = closer.lastIndex;
    yield {
      index: div.index,
      end: consumed,
      content: html.slice(gt + 1, end.index),
    };
  }
}

function lessonHeadings(html: string): HeadingMatch[] {
  const containers: HeadingMatch[] = [];
  for (const match of matchOpenTags(html, 'div')) {
    const id = attribute(match.attributes, 'id');
    const marker = /^(day|week)(\d+)$/i.exec(id ?? '');
    if (!marker) continue;
    const number = Number.parseInt(marker[2], 10);
    if (!Number.isSafeInteger(number) || number < 1)
      throw new Error(`Easy Peasy daily container is malformed: ${id}`);
    const weekly = marker[1].toLowerCase() === 'week';
    const { index, end } = match;
    const containerEnd = closingDivEnd(html, end);
    const body = html.slice(end, containerEnd);
    const level = /\blevels?\s+(\d+)\s*[-–]\s*(\d+)\b/i.exec(textContent(body));
    containers.push({
      index,
      end,
      text: weekly ? `Week ${number}` : `Lesson ${number}`,
      day: number,
      fragment: `${weekly ? 'week' : 'day'}${number}`,
      ...(weekly ? { title: `Week ${number}` } : {}),
      containerEnd,
      ...(level
        ? {
            levelRange: [
              Number.parseInt(level[1], 10),
              Number.parseInt(level[2], 10),
            ] as const,
          }
        : {}),
      hasLessonMarker: new RegExp(
        `\\bLessons?\\s+${number}(?:\\D|$)`,
        'i',
      ).test(textContent(body)),
    });
  }
  containers.sort((left, right) => left.index - right.index);
  const grade = 4;
  const gradeContainers = containers.filter(
    (container) =>
      !container.levelRange ||
      (container.levelRange[0] <= grade && grade <= container.levelRange[1]),
  );
  const selectedContainers: HeadingMatch[] = [];
  for (const container of gradeContainers) {
    const peers = gradeContainers.filter(
      (candidate) => candidate.day === container.day,
    );
    if (peers[0] !== container) continue;
    if (peers.length === 1) selectedContainers.push(container);
    else {
      const marked = peers.filter((candidate) => candidate.hasLessonMarker);
      if (marked.length !== 1)
        throw new Error(
          `Easy Peasy lesson day is invalid or duplicated: ${container.day}`,
        );
      selectedContainers.push(marked[0]);
    }
  }
  const isInDailyContainer = (index: number): boolean =>
    selectedContainers.some(
      (container) =>
        container.index <= index &&
        index < (container.containerEnd ?? container.end),
    );
  const isDetachedDailyMarker = (index: number, text: string): boolean => {
    const day = /^lesson\s+(\d+)\b/i.exec(text)?.[1];
    if (!day) return false;
    return selectedContainers.some(
      (container) =>
        container.day === Number.parseInt(day, 10) &&
        (container.containerEnd ?? container.end) <= index &&
        !textContent(
          html.slice(container.containerEnd ?? container.end, index),
        ),
    );
  };

  const matches: HeadingMatch[] = [...selectedContainers];
  // Some older official pages use a bare layout div for each lesson instead of
  // a day id. Accept only a direct bold child: a nested generic block remains
  // ambiguous and is rejected below.
  const bareDivMarkers: HeadingMatch[] = [];
  for (const match of directDivBold(html)) {
    if (isInDailyContainer(match.index)) continue;
    const text = textContent(match.content);
    if (!/^lesson\b/i.test(text)) continue;
    if (isDetachedDailyMarker(match.index, text)) continue;
    bareDivMarkers.push({ index: match.index, end: match.end, text });
  }
  // A lone unlabelled div marker cannot establish a course structure. Older
  // Easy Peasy course pages use a sequence of these divs; accepting a single
  // marker would turn malformed refresh input into a partial import.
  if (bareDivMarkers.length > 1) matches.push(...bareDivMarkers);
  for (const match of matchElements(html, 'strong|b', { close: 'strong|b' })) {
    if (isInDailyContainer(match.index)) continue;
    const id = attribute(match.attributes, 'id');
    const day = /^week(\d+)$/i.exec(id ?? '')?.[1];
    const text = textContent(match.content);
    if (!day || !/^week\s+\d+\s*$/i.test(text)) continue;
    const number = Number.parseInt(day, 10);
    if (!Number.isSafeInteger(number) || number < 1)
      throw new Error(`Easy Peasy weekly marker is malformed: ${id}`);
    const statedMatch = /^week\s+(\d+)/i.exec(text);
    if (!statedMatch) continue;
    const stated = Number.parseInt(statedMatch[1], 10);
    if (stated !== number)
      throw new Error('Easy Peasy weekly container and marker disagree.');
    matches.push({
      index: match.index,
      end: match.end,
      text,
      day: number,
      fragment: `week${number}`,
      title: `Week ${number}`,
    });
  }
  for (const match of matchElements(html, 'h[1-6]', { close: 'h[1-6]' })) {
    if (isInDailyContainer(match.index)) continue;
    matches.push({
      index: match.index,
      end: match.end,
      text: textContent(match.content),
    });
  }
  for (const block of matchElements(html, 'p|li')) {
    if (isInDailyContainer(block.index)) continue;
    const [bold] = matchElements(block.content, 'strong|b', {
      close: 'strong|b',
    });
    if (!bold) continue;
    const text = textContent(bold.content);
    if (!/^lesson\b/i.test(text)) continue;
    if (isDetachedDailyMarker(block.index, text)) continue;
    // The content starts at the `>` that closes the block's opening tag.
    const contentStart = html.indexOf('>', block.index) + 1;
    matches.push({
      index: block.index,
      end: contentStart + bold.end,
      text,
    });
  }
  const sorted = matches.sort((left, right) => left.index - right.index);
  for (const marker of matchElements(html, 'strong|b')) {
    if (!/^lesson\b/i.test(textContent(marker.content))) continue;
    const { index, end } = marker;
    const accountedFor =
      isInDailyContainer(index) ||
      isDetachedDailyMarker(index, textContent(marker.content)) ||
      sorted.some(
        (heading) =>
          /^lesson\b/i.test(heading.text) &&
          (heading.index === index ||
            (heading.index <= index && end <= heading.end)),
      );
    if (!accountedFor)
      throw new Error('Easy Peasy lesson marker layout is unsupported.');
  }
  return sorted;
}

function lessonMarkerText(segment: string): string | undefined {
  const markers = matchElements(segment, 'strong|b', { close: 'strong|b' });
  for (const marker of markers) {
    const text = textContent(marker.content);
    if (/^lesson\b/i.test(text)) return text;
  }
  return undefined;
}

function parseLessonMarker(value: string): { day: number; worksheet: boolean } {
  const match = /^lesson\s+(\d+)\s*(\*|\(\*\))?(?:\s*\(|\s*$)/i.exec(value);
  if (!match)
    throw new Error(`Easy Peasy lesson heading is malformed: ${value}`);
  return {
    day: Number.parseInt(match[1], 10),
    worksheet: match[2] === '*' || match[2] === '(*)',
  };
}

/**
 * Headings and bold runs whose first text, past any nested tags, is "lesson".
 */
function lessonOpenings(
  html: string,
): { index: number; end: number; tag: string }[] {
  const openers = /<(h[1-6]|strong|b)\b/gi;
  const space = /\s*/y;
  const lesson = /lesson\b/iy;
  const skipSpace = (at: number): number => {
    space.lastIndex = at;
    space.test(html);
    return space.lastIndex;
  };
  // Positions already shown not to reach "lesson".
  const dead = new Set<number>();
  const found: { index: number; end: number; tag: string }[] = [];
  let gt = -1;
  for (let open = openers.exec(html); open; open = openers.exec(html)) {
    if (gt < openers.lastIndex) gt = html.indexOf('>', openers.lastIndex);
    if (gt < 0) break;
    let at = skipSpace(gt + 1);
    while (!dead.has(at)) {
      lesson.lastIndex = at;
      if (lesson.test(html)) {
        openers.lastIndex = lesson.lastIndex;
        found.push({
          index: open.index,
          end: lesson.lastIndex,
          tag: open[1].toLowerCase(),
        });
        break;
      }
      dead.add(at);
      const next = html[at] === '<' ? html.indexOf('>', at) : -1;
      if (next < 0) break;
      at = skipSpace(next + 1);
    }
  }
  return found;
}

/** Reject incomplete lesson markup before the tolerant extractors can skip it. */
function rejectUnterminatedLessonTags(html: string): void {
  const candidates = lessonOpenings(html);
  for (let index = 0; index < candidates.length; index += 1) {
    const { tag, end: afterOpening } = candidates[index];
    const closing = new RegExp(`<\\/${tag}\\s*>`, 'gi');
    closing.lastIndex = afterOpening;
    const closingIndex = closing.exec(html)?.index ?? Number.POSITIVE_INFINITY;
    const nextOpening =
      candidates[index + 1]?.index ?? Number.POSITIVE_INFINITY;
    if (closingIndex > nextOpening || !Number.isFinite(closingIndex))
      throw new Error(
        'Easy Peasy lesson heading is unterminated or mismatched.',
      );
  }
}

function links(html: string): LinkMatch[] {
  const result: LinkMatch[] = [];
  for (const match of matchElements(html, 'a')) {
    const href = attribute(match.attributes, 'href');
    if (href)
      result.push({
        href: decodeHtml(href),
        text: textContent(match.content),
      });
  }
  return result;
}

function isPdfLink(link: LinkMatch): boolean {
  return /\.pdf(?:[?#]|$)/i.test(link.href);
}

function isAnswerLink(link: LinkMatch): boolean {
  return /\banswers?(?:\s+key)?\b/i.test(`${link.href} ${link.text}`);
}

function isPacketLink(link: LinkMatch): boolean {
  return /\b(?:packet|whole course|complete course)\b/i.test(link.text);
}

function isSupplementalPdfLink(link: LinkMatch): boolean {
  return /\b(?:directions?|instructions?)\b/i.test(`${link.href} ${link.text}`);
}

function hasEntryTitle(attributes: string): boolean {
  const classes = /\bclass=(?:"([^"]*)"|'([^']*)'|([^\s>]*))/gi;
  for (const match of attributes.matchAll(classes))
    if (/\bentry-title\b/i.test(match[1] ?? match[2] ?? match[3])) return true;
  return false;
}

function courseTitle(html: string): string {
  const [entryTitle] = matchElements(html, 'h1', { accept: hasEntryTitle });
  const [h1] = matchElements(html, 'h1');
  const [title] = matchElements(html, 'title');
  const value = textContent((entryTitle ?? h1 ?? title)?.content ?? '');
  if (!value) throw new Error('Easy Peasy page has no title.');
  return value;
}

function isApprovedSourcePdf(link: LinkMatch, pageUrl: string): boolean {
  try {
    sourcePdf(link, pageUrl);
    return true;
  } catch {
    return false;
  }
}

function sourcePdf(link: LinkMatch, pageUrl: string): string {
  const url = validateEasyPeasyUrl(link.href, pageUrl);
  const parsed = new URL(url);
  if (!parsed.pathname.startsWith('/wp-content/'))
    throw new Error('Easy Peasy PDF must be hosted under wp-content.');
  if (!/\.pdf$/i.test(parsed.pathname))
    throw new Error('Easy Peasy printable URL must be a PDF.');
  return url;
}

function canonicalWorksheetLink(
  links: LinkMatch[],
  pageUrl: string,
): LinkMatch[] {
  if (links.length < 2) return links;
  const stem = (link: LinkMatch): string => {
    const pathname = new URL(link.href, pageUrl).pathname;
    return pathname
      .slice(pathname.lastIndexOf('/') + 1)
      .replace(/\.pdf$/i, '')
      .toLowerCase();
  };
  const escapeRegex = (value: string): string =>
    value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const canonical = links.filter((candidate) => {
    const candidateStem = stem(candidate);
    const variant = new RegExp(`^${escapeRegex(candidateStem)}(?:[-_ ]?\\d+)$`);
    return links.every(
      (link) => link === candidate || variant.test(stem(link)),
    );
  });
  // Multi-page worksheet variants retain the course-day pointer and one
  // canonical printable URL; unrelated multiple PDFs remain a hard failure.
  return canonical.length === 1 ? canonical : links;
}

interface PrintablePointer {
  printableUrl?: string;
  hasSourcePdf: boolean;
}

function printableFor(
  segment: string,
  pageUrl: string,
  day: number,
): PrintablePointer {
  const pdfLinks = links(segment)
    .filter(isPdfLink)
    .filter(
      (link) =>
        !isAnswerLink(link) &&
        !isPacketLink(link) &&
        !isSupplementalPdfLink(link) &&
        isApprovedSourcePdf(link, pageUrl),
    );
  const ownDay = new RegExp(`(?:day|lesson)[\\s_-]*${day}(?:\\D|$)`, 'i');
  const dayLinks = pdfLinks.filter((link) =>
    ownDay.test(`${link.href} ${link.text}`),
  );
  const candidates = canonicalWorksheetLink(
    dayLinks.length ? dayLinks : pdfLinks,
    pageUrl,
  );
  if (candidates.length > 1)
    // The course page remains the lesson pointer; this bounded model deliberately
    // retains no printable when the source publishes multiple source PDFs.
    return { hasSourcePdf: true };
  return candidates[0]
    ? { printableUrl: sourcePdf(candidates[0], pageUrl), hasSourcePdf: true }
    : { hasSourcePdf: false };
}

function packetFor(html: string, pageUrl: string): string | undefined {
  const packets = links(html).filter(
    (link) => isPdfLink(link) && !isAnswerLink(link) && isPacketLink(link),
  );
  if (packets.length > 1)
    throw new Error('Easy Peasy page has ambiguous packet PDFs.');
  return packets[0] ? sourcePdf(packets[0], pageUrl) : undefined;
}

/** Parse only the course title, day pointers, and source-hosted printable links. */
export function parseEasyPeasyPage(
  html: string,
  pageUrl: string,
): ParsedSourceCourse {
  const normalizedPageUrl = validateEasyPeasyUrl(pageUrl);
  const source = removeScriptsAndStyles(removeComments(html));
  rejectUnterminatedLessonTags(source);
  const title = courseTitle(source);
  const headings = lessonHeadings(source);
  const lessons: ParsedSourceLesson[] = [];
  const days = new Set<number>();

  for (let index = 0; index < headings.length; index += 1) {
    const heading = headings[index];
    if (heading.day === undefined && !/^lesson\b/i.test(heading.text)) continue;
    const segment = source.slice(heading.end, headings[index + 1]?.index);
    const marker =
      heading.day === undefined ? heading.text : lessonMarkerText(segment);
    let parsedMarker: { day: number; worksheet: boolean } | undefined;
    if (marker) {
      try {
        parsedMarker = parseLessonMarker(marker);
      } catch (error) {
        // A source-controlled day/week container remains authoritative when it
        // includes a decorative nonnumeric "Lesson" label.
        if (heading.day === undefined) throw error;
      }
    }
    const day = heading.day ?? parsedMarker?.day;
    if (
      !day ||
      (heading.day !== undefined && parsedMarker && parsedMarker.day !== day)
    )
      throw new Error('Easy Peasy daily container and lesson marker disagree.');
    if (!Number.isSafeInteger(day) || day < 1 || days.has(day))
      throw new Error(`Easy Peasy lesson day is invalid or duplicated: ${day}`);
    days.add(day);
    const printable = printableFor(segment, normalizedPageUrl, day);
    // Some official daily containers put the worksheet asterisk on a child
    // activity label rather than the Lesson marker. A source-hosted printable
    // is sufficient evidence without retaining that activity text.
    const worksheet = parsedMarker?.worksheet ?? printable.hasSourcePdf;
    const page = new URL(normalizedPageUrl);
    page.hash = heading.fragment ?? `lesson-${day}`;
    lessons.push({
      day,
      title: heading.title ?? `Lesson ${day}`,
      externalRef: `lesson:${day}`,
      externalUrl: page.toString(),
      worksheet,
      ...(printable.printableUrl
        ? { printableUrl: printable.printableUrl }
        : {}),
    });
  }
  if (!lessons.length)
    throw new Error('Easy Peasy page has no lesson headings.');
  const packetUrl = packetFor(source, normalizedPageUrl);
  return { title, lessons, ...(packetUrl ? { packetUrl } : {}) };
}
