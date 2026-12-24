import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  createManualSearchTool,
  createProductManual,
  type IndexedProductManual,
  type ManualChapterSource,
  manualSearchInstruction,
} from '@happyvertical/smrt-manual';

// The product's own Help: the `.md` files in `SMRT_APP_SHELL_MANUAL_DIR`, one
// chapter each, in file-name order. The id is the file name without `.md` and
// its `01-` prefix; the title is the first `# ` heading. No files, no Help: no
// page, no menu entry and no tool.

/** The permission the assistant's Help lookup runs under. */
export const HELP_PERMISSION = 'app.help';
export const HELP_TOOL = 'manual_search';

const MAX_CHAPTERS = 64;
const MAX_CHAPTER_BYTES = 256 * 1024;
const CHAPTER_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

function readChapters(directory: string): ManualChapterSource[] {
  const chapters: ManualChapterSource[] = [];
  for (const name of readdirSync(directory).sort()) {
    if (!name.endsWith('.md')) continue;
    const id = name
      .slice(0, -3)
      .toLowerCase()
      .replace(/^\d+[-_]/, '');
    const path = join(directory, name);
    // Regular files only: a link out of the directory is not a chapter.
    const file = lstatSync(path);
    if (!CHAPTER_ID.test(id) || !file.isFile() || file.size > MAX_CHAPTER_BYTES)
      continue;
    const markdown = readFileSync(path, 'utf8');
    chapters.push({
      id,
      title: /^#\s+(.+?)\s*$/m.exec(markdown)?.[1] ?? id.replace(/-/g, ' '),
      markdown,
    });
    if (chapters.length === MAX_CHAPTERS) break;
  }
  return chapters;
}

/** The product's Help, or null when it has none that can be read. */
export function readProductHelp(
  directory = process.env.SMRT_APP_SHELL_MANUAL_DIR?.trim(),
): IndexedProductManual | null {
  if (!directory) return null;
  try {
    const chapters = readChapters(resolve(directory));
    return chapters.length
      ? createProductManual({ chapters, chapterUrl: (id) => `/help/${id}` })
      : null;
  } catch (error) {
    // An app whose Help cannot be read still runs.
    process.stderr.write(
      `[cookbook] Help is off: ${error instanceof Error ? error.message : 'unreadable'}\n`,
    );
    return null;
  }
}

export type HelpTool = ReturnType<typeof createManualSearchTool>;

/** Help is the product's own public text, so any AI may read it. */
export const helpTool = (help: IndexedProductManual): HelpTool =>
  createManualSearchTool(help, () => true);

export const helpInstruction = (productName = 'this app') =>
  manualSearchInstruction({ productName });
