// Static Application Design Standard checks for `review-smrt-project` and
// `smrt-dev-mcp review` (happyvertical/smrt#6000).

import { existsSync, readFileSync } from 'node:fs';
import { basename, join, relative } from 'node:path';

export interface DesignStandardSourceFile {
  path: string;
  packageDir: string;
  content: string;
}

export interface DesignStandardEvidence {
  filePath: string;
  line?: number;
  detail: string;
}

export interface DesignStandardFinding {
  severity: 'high' | 'medium' | 'low';
  area: 'design-standard';
  code:
    | 'design/kitchen-sink-route'
    | 'design/container-media-override'
    | 'design/smrt-vite-watch-loop';
  title: string;
  message: string;
  file: string;
  evidence: DesignStandardEvidence[];
  recommendation: string;
  suggestedIssueTitle: string;
}

export const MAX_SINGLE_JOB_ROUTE_LINES = 400;
export const MAX_SINGLE_JOB_POST_FORMS = 3;

const PAGE_ROUTE_FILENAME = /^\+page(?:@[^.]*)?\.svelte$/;
const VITE_CONFIG_FILENAME = /^vite\.config\.[mc]?[tj]s$/;

function toPosixPath(filePath: string): string {
  return filePath.replace(/\\/g, '/');
}

function lineNumberAt(content: string, offset: number): number {
  let line = 1;
  const end = Math.min(offset, content.length);
  for (let index = 0; index < end; index += 1) {
    if (content.charCodeAt(index) === 10) line += 1;
  }
  return line;
}

function countLogicalLines(content: string): number {
  if (content.length === 0) return 0;
  const normalized = content.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  return lines.length > 0 && lines[lines.length - 1] === ''
    ? lines.length - 1
    : lines.length;
}

function blankPreservingNewlines(segment: string): string {
  return segment.replace(/[^\n]/g, ' ');
}

/**
 * Strips HTML comments, `<script>` blocks, and `<style>` blocks from a Svelte
 * file while preserving exact byte offsets and newline positions for template
 * markup scanning.
 */
function isolateSvelteTemplateMarkup(content: string): string {
  return content
    .replace(/<!--[\s\S]*?-->/g, blankPreservingNewlines)
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, blankPreservingNewlines)
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, blankPreservingNewlines);
}

/**
 * Strips JS/TS `//` and block comments without corrupting globs or URLs inside
 * single-quoted, double-quoted, or backtick string literals. Preserves `\n` so
 * offsets map back to original line numbers.
 */
export function stripJsCommentsPreservingLines(source: string): string {
  const out: string[] = [];
  let index = 0;
  let quote: "'" | '"' | '`' | null = null;

  while (index < source.length) {
    const ch = source[index];
    const next = source[index + 1];

    if (quote !== null) {
      out.push(ch);
      if (ch === '\\' && index + 1 < source.length) {
        out.push(source[index + 1]);
        index += 2;
        continue;
      }
      if (ch === quote) quote = null;
      index += 1;
      continue;
    }

    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      out.push(ch);
      index += 1;
      continue;
    }

    if (ch === '/' && next === '/') {
      while (index < source.length && source[index] !== '\n') {
        out.push(' ');
        index += 1;
      }
      continue;
    }

    if (ch === '/' && next === '*') {
      out.push(' ', ' ');
      index += 2;
      while (index < source.length) {
        if (source[index] === '*' && source[index + 1] === '/') {
          out.push(' ', ' ');
          index += 2;
          break;
        }
        out.push(source[index] === '\n' ? '\n' : ' ');
        index += 1;
      }
      continue;
    }

    out.push(ch);
    index += 1;
  }

  return out.join('');
}

interface PostFormBlock {
  actionKey: string;
  actionLabel: string;
  line: number;
}

function extractDistinctPostForms(content: string): PostFormBlock[] {
  const markup = isolateSvelteTemplateMarkup(content);
  const distinct = new Map<string, PostFormBlock>();
  const formTagPattern = /<(?:form|Form)\b([^>]*)>/g;
  let unnamedIndex = 0;

  for (const match of markup.matchAll(formTagPattern)) {
    const attrs = match[1] ?? '';
    const isPost =
      /\bmethod\s*=\s*(?:["']post["']|\{\s*["']post["']\s*\})/i.test(attrs);
    if (!isPost) continue;

    const line = lineNumberAt(content, match.index ?? 0);
    const literalAction = /\baction\s*=\s*["']([^"']+)["']/i.exec(attrs);
    const dynamicAction = /\baction\s*=\s*\{([^}]+)\}/i.exec(attrs);

    let actionKey: string;
    let actionLabel: string;
    if (literalAction) {
      actionKey = `literal:${literalAction[1].trim()}`;
      actionLabel = literalAction[1].trim();
    } else if (dynamicAction) {
      const expr = dynamicAction[1].trim();
      actionKey = `expr:${expr}`;
      actionLabel = `{${expr}}`;
    } else {
      unnamedIndex += 1;
      actionKey = `default:${unnamedIndex}`;
      actionLabel = '(default POST)';
    }

    if (!distinct.has(actionKey)) {
      distinct.set(actionKey, { actionKey, actionLabel, line });
    }
  }

  return Array.from(distinct.values());
}

/**
 * `design/kitchen-sink-route`: flags `+page.svelte` routes exceeding 400 lines
 * or mounting >3 distinct `<form method="POST"` action blocks without sub-route
 * decomposition (#6000, Rule 2 / FN-12).
 */
export function findKitchenSinkRoutes(
  sourceFiles: readonly DesignStandardSourceFile[],
  projectPath: string,
): DesignStandardFinding[] {
  const findings: DesignStandardFinding[] = [];

  for (const file of sourceFiles) {
    if (!PAGE_ROUTE_FILENAME.test(basename(file.path))) continue;

    const relPath = toPosixPath(relative(projectPath, file.path));
    const lineCount = countLogicalLines(file.content);
    const postForms = extractDistinctPostForms(file.content);

    const exceedsLines = lineCount > MAX_SINGLE_JOB_ROUTE_LINES;
    const exceedsForms = postForms.length > MAX_SINGLE_JOB_POST_FORMS;
    if (!exceedsLines && !exceedsForms) continue;

    const evidence: DesignStandardEvidence[] = [];
    if (exceedsLines) {
      evidence.push({
        filePath: relPath,
        line: 1,
        detail: `Route spans ${lineCount} lines (single-job route maximum is ${MAX_SINGLE_JOB_ROUTE_LINES} lines).`,
      });
    }
    if (exceedsForms) {
      for (const form of postForms) {
        evidence.push({
          filePath: relPath,
          line: form.line,
          detail: `Mounts POST form action "${form.actionLabel}" (${postForms.length} distinct POST form blocks on one route; maximum is ${MAX_SINGLE_JOB_POST_FORMS}).`,
        });
      }
    }

    const primaryLine = exceedsForms ? (postForms[0]?.line ?? 1) : 1;
    const reasons: string[] = [];
    if (exceedsLines) {
      reasons.push(`${lineCount} lines > ${MAX_SINGLE_JOB_ROUTE_LINES}`);
    }
    if (exceedsForms) {
      reasons.push(
        `${postForms.length} POST form actions > ${MAX_SINGLE_JOB_POST_FORMS}`,
      );
    }
    const summary = `${relPath} exceeds the single-job route budget (${reasons.join('; ')})`;

    findings.push({
      severity: 'medium',
      area: 'design-standard',
      code: 'design/kitchen-sink-route',
      title: `Kitchen-sink route detected in ${relPath}`,
      message: summary,
      file: `${relPath}:${primaryLine}`,
      evidence,
      recommendation:
        'Give each +page.svelte one primary job (<= 400 lines, <= 3 POST actions): split sibling workflows into sub-routes under a shared sticky <SectionBar>, and move creation or secondary mutation forms to /new, modals, or <details> disclosures (agents/design-standard.md).',
      suggestedIssueTitle: `Decompose kitchen-sink route ${relPath} into single-job sub-routes`,
    });
  }

  return findings;
}

/**
 * `design/container-media-override`: flags `<style>` blocks that declare
 * `@media (max-width: ...)` (or width `<=` range overrides) after `@container`
 * rules, which clobber container-driven layouts when sidebars or docks resize
 * `<main>` (#6000, FN-28).
 */
export function findContainerMediaOverrides(
  sourceFiles: readonly DesignStandardSourceFile[],
  projectPath: string,
): DesignStandardFinding[] {
  const findings: DesignStandardFinding[] = [];
  const styleBlockPattern = /(<style\b[^>]*>)([\s\S]*?)<\/style>/gi;
  const mediaMaxWidthPattern =
    /@media\b[^{]*\(\s*(?:max-(?:width|inline-size)\s*:|(?:width|inline-size)\s*<=?)/gi;

  for (const file of sourceFiles) {
    if (!file.path.endsWith('.svelte')) continue;

    const relPath = toPosixPath(relative(projectPath, file.path));
    const uncommentedHtml = file.content.replace(
      /<!--[\s\S]*?-->/g,
      blankPreservingNewlines,
    );
    const evidence: DesignStandardEvidence[] = [];

    for (const styleMatch of uncommentedHtml.matchAll(styleBlockPattern)) {
      const openTag = styleMatch[1] ?? '';
      const rawCss = styleMatch[2] ?? '';
      const cssStartOffset = (styleMatch.index ?? 0) + openTag.length;
      const cleanCss = rawCss.replace(
        /\/\*[\s\S]*?\*\//g,
        blankPreservingNewlines,
      );

      const containerMatch = /@container\b/i.exec(cleanCss);
      if (!containerMatch) continue;

      const containerOffset = cssStartOffset + containerMatch.index;
      const containerLine = lineNumberAt(file.content, containerOffset);

      for (const mediaMatch of cleanCss.matchAll(mediaMaxWidthPattern)) {
        const mediaLocalIndex = mediaMatch.index ?? 0;
        if (mediaLocalIndex <= containerMatch.index) continue;

        const mediaLine = lineNumberAt(
          file.content,
          cssStartOffset + mediaLocalIndex,
        );
        evidence.push({
          filePath: relPath,
          line: mediaLine,
          detail: `@media max-width override appears after @container rule at line ${containerLine}, clobbering container-query responsiveness in split panes and docked shells.`,
        });
      }
    }

    if (evidence.length === 0) continue;

    const firstLine = evidence[0]?.line ?? 1;
    findings.push({
      severity: 'medium',
      area: 'design-standard',
      code: 'design/container-media-override',
      title: `${relPath} mixes @media (max-width:) overrides after @container rules`,
      message: `${relPath} declares @media max-width rules after @container queries`,
      file: `${relPath}:${firstLine}`,
      evidence,
      recommendation:
        'Drive component responsiveness inside <SectionPage> exclusively with @container queries (aligned at 34rem / 58rem) and remove trailing @media (max-width: ...) overrides (agents/design-standard.md, FN-28).',
      suggestedIssueTitle: `Remove @media max-width overrides after @container in ${relPath}`,
    });
  }

  return findings;
}

function hasInstalledSmrtWatchGuard(
  packageDir: string,
  projectPath: string,
): boolean {
  const roots =
    packageDir === projectPath ? [packageDir] : [packageDir, projectPath];
  const guardCandidates = [
    join('dist', 'vite-plugin.js'),
    join('dist', 'plugin-contract.js'),
    join('dist', 'index.js'),
  ];

  for (const root of roots) {
    const coreDir = join(root, 'node_modules', '@happyvertical', 'smrt-core');
    if (!existsSync(coreDir)) continue;
    for (const relCandidate of guardCandidates) {
      const candidatePath = join(coreDir, relCandidate);
      if (!existsSync(candidatePath)) continue;
      try {
        const text = readFileSync(candidatePath, 'utf-8');
        if (text.includes('**/.smrt/**')) return true;
      } catch {
        // Keep checking remaining candidates.
      }
    }
  }

  return false;
}

/**
 * `design/smrt-vite-watch-loop`: flags `vite.config.*` files using `smrtPlugin`
 * (or `smrtConsumer` / `smrt`) without `.smrt` in `server.watch.ignored`
 * when not already guarded by an installed `@happyvertical/smrt-core` carrying
 * the automatic `server.watch.ignored` hook (#6000, FN-03).
 */
export function findSmrtViteWatchLoops(
  sourceFiles: readonly DesignStandardSourceFile[],
  projectPath: string,
): DesignStandardFinding[] {
  const findings: DesignStandardFinding[] = [];

  for (const file of sourceFiles) {
    if (!VITE_CONFIG_FILENAME.test(basename(file.path))) continue;

    const stripped = stripJsCommentsPreservingLines(file.content);
    const pluginCall =
      /\b(smrtPlugin|smrtConsumer)\s*\(/.exec(stripped) ??
      (/@happyvertical\/smrt-core\/vite\b/.test(stripped)
        ? /\b(smrt)\s*\(/.exec(stripped)
        : null);
    if (!pluginCall) continue;

    // Library builds do not run a SvelteKit/app dev watcher loop.
    if (
      /\bcreatePackageConfig\s*\(/.test(stripped) ||
      /\bbuild\s*:\s*\{[\s\S]*?\blib\s*:/.test(stripped)
    ) {
      continue;
    }

    const explicitlyDisabledWatch = /\bwatch\s*:\s*null\b/.test(stripped);
    const explicitlyIgnoresSmrt =
      /\bwatch\s*:\s*\{[\s\S]*?\.smrt\b/.test(stripped) ||
      (/\bignored\b/.test(stripped) &&
        /['"`/][^'"`\n]*\.smrt\b/.test(stripped));
    if (explicitlyDisabledWatch || explicitlyIgnoresSmrt) continue;

    if (hasInstalledSmrtWatchGuard(file.packageDir, projectPath)) continue;

    const relPath = toPosixPath(relative(projectPath, file.path));
    const callLine = lineNumberAt(file.content, pluginCall.index);
    const pluginName = pluginCall[1];

    findings.push({
      severity: 'medium',
      area: 'design-standard',
      code: 'design/smrt-vite-watch-loop',
      title: `${relPath} uses ${pluginName}() without ignoring **/.smrt/** in Vite server.watch`,
      message: `${relPath} invokes ${pluginName}() without **/.smrt/** in server.watch.ignored`,
      file: `${relPath}:${callLine}`,
      evidence: [
        {
          filePath: relPath,
          line: callLine,
          detail: `${pluginName}() writes .smrt/manifest.json, .smrt/register.js, and .smrt/build-schema.js; without server.watch.ignored: ['**/.smrt/**'] (or an upgraded @happyvertical/smrt-core that auto-injects it), Vite 8 restarts infinitely during dev.`,
        },
      ],
      recommendation:
        "Add `server: { watch: { ignored: ['**/.smrt/**'] } }` to vite.config or upgrade @happyvertical/smrt-core to a release that auto-injects the .smrt watcher ignore (agents/design-standard.md, FN-03).",
      suggestedIssueTitle: `Ignore **/.smrt/** in ${relPath} server.watch to prevent Vite dev restart loops`,
    });
  }

  return findings;
}

export function findDesignStandardViolations(
  sourceFiles: readonly DesignStandardSourceFile[],
  projectPath: string,
): DesignStandardFinding[] {
  return [
    ...findKitchenSinkRoutes(sourceFiles, projectPath),
    ...findContainerMediaOverrides(sourceFiles, projectPath),
    ...findSmrtViteWatchLoops(sourceFiles, projectPath),
  ];
}
