/**
 * Optional read-only dev-database connection resolution for runtime
 * diagnostics tools (#1824).
 *
 * Resolution order per call:
 *   1. explicit `dbUrl`/`dbType` tool arguments
 *   2. `SMRT_DEV_DB_URL` environment variable
 *   3. the project's cosmiconfig CLI section → `database.{type,url}`, else
 *      `DATABASE_URL`/`DATABASE_TYPE` — the `smrt` CLI's own precedence,
 *      through `resolveCliDatabaseConfig()` from the project's
 *      `@happyvertical/smrt-config` (#3446; an older install without it
 *      reads only `getPackageConfig('cli', ...)`)
 *
 * No configured connection → `db: null` with `source: 'none'`; callers return
 * a successful static-only envelope. A connection is always opened lazily per
 * call and closed in the caller's `finally` — nothing is cached across calls
 * and the server never holds a database handle.
 *
 * Sensitive handling: connection strings are never logged or echoed. Every
 * surfaced URL passes through {@link redactConnectionString}; driver errors
 * are surfaced only through {@link safeErrorMessage}, which strips anything
 * that looks like a credential-bearing URL.
 */

import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  importProjectRuntimeModule,
  loadProjectRuntime,
  ProjectRuntimeResolutionError,
  projectRuntimeRoot,
} from './project-runtime.js';

/** Engine labels `@happyvertical/sql`'s `getDatabase` accepts. */
export type RuntimeDatabaseType = 'sqlite' | 'postgres' | 'duckdb';

const RUNTIME_DATABASE_TYPES: readonly RuntimeDatabaseType[] = [
  'sqlite',
  'postgres',
  'duckdb',
];

function isRuntimeDatabaseType(value: string): value is RuntimeDatabaseType {
  return (RUNTIME_DATABASE_TYPES as readonly string[]).includes(value);
}

/** Tool arguments every runtime-diagnostics tool accepts. */
export interface RuntimeDatabaseArgs {
  projectPath?: string;
  /** Optional database URL/connection string (overrides env and config). */
  dbUrl?: string;
  /**
   * Optional engine hint for `dbUrl` or the environment connection.
   * Must be `'sqlite'` | `'postgres'` | `'duckdb'` (case-insensitive); any
   * other non-empty hint surfaces a safe diagnostic error rather than
   * silently opening the wrong adapter. When absent, the engine is inferred
   * from the URL scheme.
   */
  dbType?: string;
}

export type ConnectionSource = 'argument' | 'environment' | 'config' | 'none';

export interface ResolvedRuntimeConnection {
  /** Open connection, or `null` when no connection is configured. */
  db: unknown | null;
  source: ConnectionSource;
  /** Redacted connection string for display; '' when no connection. */
  displayUrl: string;
  /**
   * Normalized engine label for the resolved connection (`sqlite`,
   * `postgres`, or `duckdb`); `null` when no connection is configured.
   */
  databaseType: string | null;
}

/**
 * Whether a query-parameter or keyword name names a secret. Mirrors
 * `isSensitiveConnectionParam` in `@happyvertical/smrt-core` (#3527), which
 * dev-mcp cannot import at runtime (core is a dev dependency only). Names are
 * normalized (lowercase, `_`/`-` stripped), so camelCase (`authToken`) and
 * hyphen variants (`api-key`) match like their snake_case forms.
 */
function isSensitiveParamName(name: string): boolean {
  const key = name.toLowerCase().replace(/[_-]/g, '');
  return (
    /password|passwd|passphrase|secret|token|credential|connectionstring/.test(
      key,
    ) ||
    key.endsWith('key') ||
    key === 'pwd' ||
    key === 'pass' ||
    key === 'auth' ||
    key === 'dsn'
  );
}

const DEFAULT_CLI_DATABASE = {
  database: { type: 'sqlite', url: ':memory:' },
};

// Userinfo through a password: `scheme://user:PASSWORD@`. The lookbehind starts
// a match only at the beginning of a run of scheme characters.
const URL_PASSWORD_RE =
  /((?<![a-z0-9+.-])[0-9+.-]*[a-z][a-z0-9+.-]*:\/\/[^:\s/@]*:)[^\n]*@/gi;

/**
 * Mask URL passwords in free text, one line at a time and only as far as the
 * line's last `@`, so a line without one is not rescanned from every prefix.
 * Mirrors smrt-config's `redactUrlPassword`: a standalone install of this
 * package has no smrt-config to import at startup.
 */
function redactUrlPassword(text: string): string {
  return text
    .split('\n')
    .map((line) => {
      const end = line.lastIndexOf('@') + 1;
      return (
        line.slice(0, end).replace(URL_PASSWORD_RE, '$1***@') + line.slice(end)
      );
    })
    .join('\n');
}

/** A maximal run of `/segment` parts, with an optional drive letter. */
const PATH_RUN = /(?:[A-Za-z]:)?(?:[\\/][^\s\\/'"`]+)+/g;

/** A segment's database file name, up to its last database extension. */
const DATABASE_FILE_NAME = /^.+\.(?:db|sqlite3?|duckdb)/;

/**
 * Replace the directories in front of a database file name with `…/`.
 *
 * Each path run is matched once and then searched from its end. A single
 * pattern requiring the extension would retry from every separator, which is
 * quadratic on a long path that names no database.
 */
function redactDatabasePaths(text: string): string {
  return text.replace(PATH_RUN, (run) => {
    const parts = run.split(/[\\/]/);
    // parts[0] is the drive letter or ''; parts[1] has no directory before it.
    for (let i = parts.length - 1; i >= 2; i--) {
      const file = DATABASE_FILE_NAME.exec(parts[i])?.[0];
      if (!file) continue;
      // Everything after the file name is kept, separators included.
      let end = run.length;
      for (let j = parts.length - 1; j > i; j--) end -= parts[j].length + 1;
      end -= parts[i].length - file.length;
      return `…/${file}${run.slice(end)}`;
    }
    return run;
  });
}

/**
 * Redact a connection string so it can be shown to an agent without leaking
 * credentials. Mirrors smrt-core's `redactDatabaseUrlsInText` (#3527), which
 * dev-mcp cannot import at runtime, and additionally reduces local database
 * paths to their basename.
 *
 * Query-parameter masking normalizes each key (lowercase, `_`/`-` stripped),
 * so camelCase forms such as Turso/libsql's `?authToken=` mask exactly like
 * their snake_case forms. A final regex pass also masks `key=value` pairs
 * embedded in free text (driver error messages often quote the URL); it treats
 * the start of the string, `?`, `&`, `,`, `(`, and whitespace as the
 * preceding boundary.
 */
export function redactConnectionString(value: string): string {
  let redacted = value;

  try {
    const url = new URL(value);
    if (url.password) {
      url.password = '***';
    }
    for (const key of [...url.searchParams.keys()]) {
      if (isSensitiveParamName(key)) {
        url.searchParams.set(key, '***');
      }
    }
    redacted = url.toString();
  } catch {
    // Not a standalone URL: free text, handled by the passes below.
  }

  // Always scrub embedded userinfo, even after a successful parse: free text
  // such as `connect: postgres://u:pw@h` parses as an opaque `connect:` URL
  // with no password, leaving the embedded credential untouched. Greedy
  // through the LAST `@` on the line, like smrt-core: a malformed password
  // (literal `@`, raw whitespace, scheme-like text) has no reliable end short
  // of that, and over-redaction is the safe failure.
  redacted = redactUrlPassword(redacted);

  // Local database files: a `file:` URL or a driver error quoting the path
  // (POSIX or Windows separators) reveals the filesystem layout. Keep only
  // the basename.
  redacted = redactDatabasePaths(redacted);

  // Free-text pass: mask the value of any sensitive `key=value` pair the URL
  // parse above may have left intact (e.g. a URL quoted inside an error
  // message, where `?`/`&` boundaries do not delimit params for `new URL`).
  return redacted.replace(
    /((?:^|[?&,(\s])([a-z][a-z0-9_-]{0,30})=)([^&,\s)]+)/gi,
    (match, prefix: string, key: string) =>
      isSensitiveParamName(key) ? `${prefix}***` : match,
  );
}

/**
 * Build a safe, redacted error message for a database failure. Connection
 * strings and raw driver error objects are never surfaced verbatim.
 */
export function safeErrorMessage(error: unknown): string {
  const message =
    error instanceof Error ? error.message : String(error ?? 'unknown error');
  return redactConnectionString(message);
}

/**
 * Normalize a type hint into an engine `getDatabase` accepts. Unknown values
 * throw a safe error (no URL is included) so the caller can surface a
 * diagnostic instead of silently opening the wrong adapter.
 */
export function toRuntimeDatabaseType(value: string): RuntimeDatabaseType {
  const normalized = value.trim().toLowerCase();
  if (isRuntimeDatabaseType(normalized)) {
    return normalized;
  }
  throw new Error(
    `Unsupported runtime database type "${normalized}"; expected sqlite, postgres, or duckdb`,
  );
}

/** Infer an engine hint from a URL scheme when no explicit type is given. */
export function inferDatabaseType(url: string, hint?: string): string {
  if (hint && hint.trim().length > 0) return hint;
  if (/^postgres(ql)?:/i.test(url)) return 'postgres';
  if (/^duckdb:/i.test(url)) return 'duckdb';
  return 'sqlite';
}

/**
 * Normalize the accepted dev-database URL forms to what `getDatabase` opens.
 *
 * `@happyvertical/sql` understands `file:` URLs and bare paths for SQLite,
 * but not a `sqlite:` scheme; passing `sqlite:///abs/dev.db` through verbatim
 * made the driver treat the whole string as a relative filename and join it
 * to cwd. Accepted forms:
 *
 * - `sqlite:///abs/path.db`, `sqlite://rel/path.db`, `sqlite:path.db` →
 *   `file:` URL with the path resolved against cwd only when it is relative
 * - `file:` URLs, `postgres:`/`postgresql:`, `duckdb:` → unchanged
 * - a bare path → unchanged (the driver resolves it)
 */
/**
 * Whether a configured value means "in-memory, so not a runtime database":
 * `:memory:` as well as the `sqlite::memory:` / `sqlite://:memory:` spellings.
 */
export function isMemoryDatabaseUrl(url: string): boolean {
  return /^(?:sqlite:(?:\/\/)?)?:memory:$/i.test(url.trim());
}

export function normalizeDatabaseUrl(
  url: string,
  projectPath?: string,
): string {
  const match = /^sqlite:(?:\/\/)?(.*)$/i.exec(url.trim());
  if (!match) return url.trim();
  const path = match[1];
  if (!path) return url.trim();
  const absolute = path.startsWith('/')
    ? path
    : resolve(projectRuntimeRoot(projectPath), path);
  return pathToFileURL(absolute).href;
}

/**
 * Resolve the dev-database connection for one tool call.
 *
 * Returns `db: null` (never throws) when no connection is configured; callers
 * must treat that as "no runtime database" and return a static-only envelope.
 * A thrown connect error is propagated to the caller, which converts it into
 * a diagnostic envelope — it must never reach the MCP transport.
 */
export async function resolveRuntimeConnection(
  args: RuntimeDatabaseArgs = {},
): Promise<ResolvedRuntimeConnection> {
  const argUrl = args.dbUrl?.trim();
  if (argUrl && !isMemoryDatabaseUrl(argUrl)) {
    const databaseType = toRuntimeDatabaseType(
      inferDatabaseType(argUrl, args.dbType),
    );
    const db = await getDatabaseInstance(args.projectPath, {
      type: databaseType,
      url: normalizeDatabaseUrl(argUrl, args.projectPath),
    });
    return {
      db,
      source: 'argument',
      displayUrl: redactConnectionString(argUrl),
      databaseType,
    };
  }

  const envUrl = process.env.SMRT_DEV_DB_URL?.trim();
  if (envUrl && !isMemoryDatabaseUrl(envUrl)) {
    const databaseType = toRuntimeDatabaseType(
      inferDatabaseType(envUrl, args.dbType),
    );
    const db = await getDatabaseInstance(args.projectPath, {
      type: databaseType,
      url: normalizeDatabaseUrl(envUrl, args.projectPath),
    });
    return {
      db,
      source: 'environment',
      displayUrl: redactConnectionString(envUrl),
      databaseType,
    };
  }

  const config = await loadCliDatabaseConfig(args.projectPath);
  const configUrl = config?.database?.url?.trim();
  if (configUrl && !isMemoryDatabaseUrl(configUrl)) {
    // A configured database keeps its engine. For DATABASE_URL, an explicit
    // `dbType` overrides the environment engine like any env connection; the
    // CLI-resolved type (DATABASE_TYPE or the URL scheme) is the fallback.
    const databaseType = toRuntimeDatabaseType(
      config.source === 'environment' && args.dbType?.trim()
        ? args.dbType
        : config.database?.type || inferDatabaseType(configUrl, args.dbType),
    );
    const db = await getDatabaseInstance(args.projectPath, {
      type: databaseType,
      url: normalizeDatabaseUrl(configUrl, args.projectPath),
    });
    return {
      db,
      source: config.source ?? 'config',
      displayUrl: redactConnectionString(configUrl),
      databaseType,
    };
  }

  return { db: null, source: 'none', displayUrl: '', databaseType: null };
}

interface DatabaseConfigLike {
  database?: { type?: string; url?: string };
  /** `environment` when `DATABASE_URL` supplied the database. */
  source?: 'config' | 'environment';
}

/** The project's smrt-config `resolveCliDatabaseConfig()` result shape. */
interface CliDatabaseResolution {
  source?: unknown;
  database?: { type?: unknown; url?: unknown } | null;
}

async function loadCliDatabaseConfig(
  projectPath?: string,
): Promise<DatabaseConfigLike> {
  try {
    // `getPackageConfig` only reads the synchronous cache and answers with
    // defaults until `loadConfig()` has run; nothing else in this server loads
    // the project config, so load it here. Cosmiconfig is resolved from the
    // server's cwd (the project the agent is working in); a missing or invalid
    // config falls back to the defaults.
    const configModule = await importProjectRuntimeModule<{
      loadConfig: (options: {
        searchFrom: string;
        cache: boolean;
      }) => Promise<unknown>;
      getPackageConfig: (
        name: string,
        defaults: Record<string, unknown>,
      ) => unknown;
      resolveCliDatabaseConfig?: (
        env: Record<string, string | undefined>,
      ) => CliDatabaseResolution;
    }>(projectPath, '@happyvertical/smrt-config');
    if (
      typeof configModule.loadConfig !== 'function' ||
      typeof configModule.getPackageConfig !== 'function'
    )
      throw new ProjectRuntimeResolutionError('@happyvertical/smrt-config');
    await configModule.loadConfig({
      searchFrom: projectRuntimeRoot(projectPath),
      cache: false,
    });
    if (typeof configModule.resolveCliDatabaseConfig === 'function') {
      // Same precedence as the `smrt` CLI: a configured URL wins and the
      // environment is not read; otherwise DATABASE_URL/DATABASE_TYPE.
      const resolved = configModule.resolveCliDatabaseConfig(process.env);
      const url = resolved?.database?.url;
      if (
        (resolved.source === 'config' || resolved.source === 'environment') &&
        typeof url === 'string'
      ) {
        const type = resolved.database?.type;
        return {
          source: resolved.source,
          database: {
            // A typeless configured URL keeps the CLI's sqlite default.
            type:
              typeof type === 'string'
                ? type
                : DEFAULT_CLI_DATABASE.database.type,
            url,
          },
        };
      }
      return {};
    }
    const config = configModule.getPackageConfig(
      'cli',
      DEFAULT_CLI_DATABASE as unknown as Record<string, unknown>,
    );
    const database = (config as DatabaseConfigLike).database;
    if (database && typeof database.url === 'string') {
      return { database };
    }
    return {};
  } catch (error) {
    if (error instanceof ProjectRuntimeResolutionError) throw error;
    return {};
  }
}

async function getDatabaseInstance(
  projectPath: string | undefined,
  options: {
    type: RuntimeDatabaseType;
    url: string;
  },
): Promise<unknown> {
  const { sql } = await loadProjectRuntime(projectPath);
  if (typeof sql.getDatabase !== 'function')
    throw new ProjectRuntimeResolutionError('@happyvertical/sql');
  return sql.getDatabase(options);
}

type MaybeCloseableDatabase = {
  close?: () => unknown | Promise<unknown>;
  client?: {
    close?: () => unknown | Promise<unknown>;
    end?: () => unknown | Promise<unknown>;
  };
};

/**
 * Best-effort close of a resolved connection. Never throws; diagnostics must
 * not fail because cleanup hiccuped.
 */
export async function closeRuntimeConnection(db: unknown): Promise<void> {
  if (!db || typeof db !== 'object') return;
  const closeable = db as MaybeCloseableDatabase;
  const close =
    closeable.close ?? closeable.client?.end ?? closeable.client?.close;
  if (typeof close !== 'function') return;
  try {
    await close.call(closeable.close ? closeable : closeable.client);
  } catch {
    // Cleanup failures are not diagnostic failures.
  }
}
