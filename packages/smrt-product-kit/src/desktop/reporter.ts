/**
 * Desktop error reporting. Owner decision: an installed desktop app reports
 * NOTHING until the person opts in. Even then the payload is only the redacted
 * exception: no request data, user identity, breadcrumbs, release or app
 * state. How a build obtains a DSN, and where reports go, stays open, so the
 * destination is a caller-supplied `sink`; the kit holds no DSN.
 */
import { sanitizeErrorEvent } from '../errors/redaction.js';

/** Where the person's choice lives. Read on every capture. */
export interface ErrorOptInStore {
  /** True only after the person turned error reporting on. */
  isEnabled(): boolean | Promise<boolean>;
}

/** An in-memory store for tests and for apps that persist elsewhere. */
export interface MutableErrorOptInStore extends ErrorOptInStore {
  set(enabled: boolean): void;
}

export function createMemoryOptInStore(
  initial = false,
): MutableErrorOptInStore {
  let enabled = initial;
  return {
    isEnabled: () => enabled,
    set(value) {
      enabled = value;
    },
  };
}

export interface DesktopErrorFrame {
  filename?: string;
  function?: string;
  lineno?: number;
  colno?: number;
  in_app?: boolean;
}

/** The whole outgoing payload. Nothing else is ever added. */
export interface DesktopErrorReport {
  exception: {
    values: Array<{
      type: string;
      value: string;
      stacktrace?: { frames: DesktopErrorFrame[] };
    }>;
  };
}

export interface DesktopErrorReporterOptions {
  /**
   * The person's opt-in. Omitted means off, always. Checked before every
   * capture, so turning it off stops reporting immediately.
   */
  optIn?: ErrorOptInStore;
  /** Receives each redacted report. Omitted means nothing is delivered. */
  sink?: (report: DesktopErrorReport) => void | Promise<void>;
}

export interface DesktopErrorReporter {
  /** Resolves true only when a report was handed to the sink. Never throws. */
  captureException(error: unknown): Promise<boolean>;
}

const FRAME_PATTERN = /^\s*at (?:(.+?) \()?(.+?):(\d+):(\d+)\)?\s*$/;

/** Longer lines are not frames; the limit bounds `FRAME_PATTERN`'s work. */
const MAX_STACK_LINE_LENGTH = 2048;

/** Keep the file name only: absolute paths expose the person's home folder. */
function baseName(path: string): string {
  return path.split(/[?#]/)[0].split(/[\\/]/).filter(Boolean).pop() ?? '';
}

function parseFrames(stack: string | undefined): DesktopErrorFrame[] {
  if (!stack) return [];
  const frames: DesktopErrorFrame[] = [];
  for (const line of stack.split('\n')) {
    if (line.length > MAX_STACK_LINE_LENGTH) continue;
    const match = FRAME_PATTERN.exec(line);
    if (!match) continue;
    frames.push({
      ...(match[1] ? { function: match[1] } : {}),
      filename: baseName(match[2]),
      lineno: Number(match[3]),
      colno: Number(match[4]),
      in_app: !match[2].includes('node_modules'),
    });
  }
  // Sentry orders frames oldest call first.
  return frames.reverse();
}

function buildReport(error: unknown): DesktopErrorReport {
  const source = error instanceof Error ? error : null;
  const frames = parseFrames(source?.stack);
  const report: DesktopErrorReport = {
    exception: {
      values: [
        {
          type: source?.name || 'Error',
          value: source?.message ?? '',
          ...(frames.length > 0 ? { stacktrace: { frames } } : {}),
        },
      ],
    },
  };
  // The shared redaction replaces the message and keeps only frame fields.
  return sanitizeErrorEvent(report);
}

export function createDesktopErrorReporter(
  options: DesktopErrorReporterOptions = {},
): DesktopErrorReporter {
  return {
    async captureException(error) {
      try {
        if (!options.optIn || !options.sink) return false;
        if ((await options.optIn.isEnabled()) !== true) return false;
        await options.sink(buildReport(error));
        return true;
      } catch {
        // Reporting must never throw into the app it is watching.
        return false;
      }
    },
  };
}
