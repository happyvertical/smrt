// Trusted local host seam. The host owns workspace authorization and the
// dedicated CLI profile. No caller/model supplied paths or profile contents.
import {
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, isAbsolute, relative, resolve, sep } from 'node:path';
import type { AgentRunSpec } from './session.js';
import type { AgentTool } from './tools.js';

export interface AgentWorktreeSession {
  id: string;
  tool: AgentTool;
  taskId: string;
  runId: string;
  principalId: string;
  path: string;
  profilePath: string;
}

export interface AgentWorktreeConfinement {
  taskId: string;
  runId: string;
  principalId: string;
  /** Dedicated owner-only CLI login/session directory; never the user's HOME. */
  profilePath: string;
  /** Host-verified persisted session from this exact task/run/principal. */
  resume?: AgentWorktreeSession | null;
  /** Narrow, trusted runtime or repository metadata paths, containing no secrets. */
  readOnlyPaths?: readonly string[];
}

export interface AgentWorktreeMode {
  /** Canonical absolute directory of an already-provisioned Git worktree. */
  path: string;
  confinement: AgentWorktreeConfinement;
}

export class AgentWorktreeError extends Error {
  constructor() {
    super('Coding worktree confinement is unavailable or invalid.');
    this.name = 'AgentWorktreeError';
  }
}

function requireValid(value: unknown): asserts value {
  if (!value) throw new AgentWorktreeError();
}

function requirePathString(value: string): void {
  requireValid(
    typeof value === 'string' &&
      value.length > 0 &&
      Array.from(value).every((character) => character.charCodeAt(0) >= 32),
  );
}

function canonical(value: string): string {
  requirePathString(value);
  requireValid(isAbsolute(value) && realpathSync.native(value) === value);
  return value;
}

function within(path: string, root: string): boolean {
  const rel = relative(root, path);
  return (
    rel === '' ||
    (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel))
  );
}

function separate(a: string, b: string): boolean {
  return !within(a, b) && !within(b, a);
}

function readGitPointer(path: string, prefix = ''): string {
  const stat = lstatSync(canonical(path));
  requireValid(
    stat.isFile() &&
      stat.uid === process.getuid?.() &&
      stat.nlink === 1 &&
      stat.size <= 4096,
  );
  const line = readFileSync(path, 'utf8').replace(/\r?\n$/, '');
  requireValid(line.startsWith(prefix));
  const pointer = line.slice(prefix.length);
  requirePathString(pointer);
  return pointer;
}

function resolveGitPointer(root: string, pointer: string): string {
  const path = isAbsolute(pointer) ? pointer : `${root}${sep}${pointer}`;
  // Resolve relative Git paths without normalizing away symlink traversals.
  const resolved = resolve(path);
  requireValid(realpathSync.native(path) === resolved);
  return resolved;
}

function requireGitLayout(
  checkout: string,
  profile: string,
  stateDir: string,
): string {
  const markerPath = canonical(resolve(checkout, '.git'));
  const marker = lstatSync(markerPath);
  requireValid(marker.uid === process.getuid?.());
  if (marker.isDirectory()) {
    requireValid(
      !lstatSync(resolve(markerPath, 'commondir'), { throwIfNoEntry: false }),
    );
    return markerPath;
  }
  const gitDir = resolveGitPointer(
    checkout,
    readGitPointer(markerPath, 'gitdir: '),
  );
  const common = resolveGitPointer(
    gitDir,
    readGitPointer(resolve(gitDir, 'commondir')),
  );
  requireValid(gitDir === resolve(common, 'worktrees', basename(gitDir)));
  for (const path of [gitDir, common]) {
    const stat = lstatSync(path);
    requireValid(stat.isDirectory() && stat.uid === process.getuid?.());
    requireValid(
      [checkout, profile, stateDir].every((writable) =>
        separate(path, writable),
      ),
    );
  }
  requireValid(
    resolveGitPointer(gitDir, readGitPointer(resolve(gitDir, 'gitdir'))) ===
      markerPath,
  );
  return markerPath;
}

export function worktreeSession(
  worktree: AgentWorktreeMode,
  tool: AgentTool,
  id: string,
): AgentWorktreeSession {
  const { taskId, runId, principalId } = worktree.confinement;
  requireValid(
    /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(id),
  );
  return {
    id,
    tool,
    taskId,
    runId,
    principalId,
    path: worktree.path,
    profilePath: worktree.confinement.profilePath,
  };
}

export function validateWorktree(
  mode: AgentWorktreeMode,
  tool: AgentTool,
  resume: string | null | undefined,
  stateDir: string,
): void {
  try {
    requireValid(process.platform === 'darwin');
    requireValid(lstatSync('/usr/bin/sandbox-exec').isFile());
    const path = canonical(mode.path);
    const profile = canonical(mode.confinement.profilePath);
    const home = realpathSync.native(homedir());
    const state = realpathSync.native(stateDir);
    requireValid(separate(path, profile) && separate(path, state));
    requireValid(separate(profile, state));
    requireValid(!within(home, path) && !within(home, profile));
    const workspaceOwner = statSync(path);
    requireValid(
      workspaceOwner.isDirectory() && workspaceOwner.uid === process.getuid?.(),
    );
    requireSafeTree(path, requireGitLayout(path, profile, state));
    requireSafeTree(profile);
    const owner = statSync(profile);
    requireValid(
      owner.isDirectory() &&
        owner.uid === process.getuid?.() &&
        (owner.mode & 0o077) === 0,
    );
    const { taskId, runId, principalId, resume: bound } = mode.confinement;
    for (const id of [taskId, runId, principalId])
      requireValid(
        typeof id === 'string' && id.trim().length > 0 && id.length <= 256,
      );
    if (resume || bound) {
      requireValid(resume && bound);
      const expected = worktreeSession(mode, tool, resume);
      for (const field of [
        'id',
        'tool',
        'taskId',
        'runId',
        'principalId',
        'path',
        'profilePath',
      ] as const)
        requireValid(expected[field] === bound[field]);
    }
    for (const root of mode.confinement.readOnlyPaths ?? []) {
      canonical(root);
      requireValid(!within(home, root) && separate(root, profile));
    }
  } catch {
    throw new AgentWorktreeError();
  }
}

// Seatbelt is path based. A pre-existing hard link would let an approved
// path name modify an outside inode; reject those links (and device nodes).
// The trusted host must maintain exclusive provisioning while a turn runs.
function requireSafeTree(root: string, gitDirectory?: string): void {
  for (const entry of readdirSync(root)) {
    const path = resolve(root, entry);
    const stat = lstatSync(path);
    if (stat.isDirectory()) requireSafeTree(path, gitDirectory);
    else
      requireValid(
        (stat.isSymbolicLink() &&
          (!gitDirectory || !within(path, gitDirectory))) ||
          (stat.isFile() && stat.nlink === 1),
      );
  }
}

function pathRule(path: string): string {
  return `(subpath ${JSON.stringify(path)})`;
}

/** OS-wide deny-by-default profile inherited by every spawned coding command. */
export function confineWorktree(
  spec: AgentRunSpec,
  mode: AgentWorktreeMode,
  tool: AgentTool,
  runDir: string,
  mcpUrl: URL,
): AgentRunSpec {
  const profile = mode.confinement.profilePath;
  const attempt = realpathSync.native(runDir);
  const temp = resolve(attempt, 'tmp');
  mkdirSync(temp, { mode: 0o700 });
  // Executable only; hosts explicitly supply any additional package/runtime roots.
  const executable = realpathSync(spec.command);
  const readPaths = [
    '/bin',
    '/sbin',
    '/usr/bin',
    '/usr/sbin',
    '/usr/lib',
    '/usr/libexec',
    '/usr/share',
    '/System/Library',
    '/private/var/db/dyld',
    '/private/var/db/timezone/tz',
    '/private/etc/passwd',
    '/private/etc/hosts',
    '/private/etc/codex/requirements.toml',
    '/private/etc/ssl/openssl.cnf',
    '/private/etc/ssl/cert.pem',
    '/private/etc/resolv.conf',
    '/private/var/run/resolv.conf',
    '/dev/null',
    '/dev/urandom',
    '/dev/random',
    executable,
    mode.path,
    profile,
    attempt,
    ...(mode.confinement.readOnlyPaths ?? []),
  ];
  const mcpPort = mcpUrl.port || '80';
  const policy = [
    '(version 1)',
    '(deny default)',
    '(allow process-fork process-exec)',
    '(allow sysctl-read)',
    '(allow file-read-metadata)',
    `(allow file-read* file-map-executable (literal "/") ${readPaths.map(pathRule).join(' ')})`,
    `(allow file-write* ${[mode.path, profile, temp, '/dev/null'].map(pathRule).join(' ')})`,
    // Preserve the marker at its authorized path, including its parent.
    `(deny file-write-unlink (literal ${JSON.stringify(mode.path)}))`,
    `(deny file-write* ${pathRule(resolve(mode.path, '.git'))})`,
    // Vendor HTTPS and system DNS; no credential-helper or keychain IPC.
    '(allow network-outbound (remote tcp "*:443"))',
    '(allow network-outbound (remote unix-socket (path "/private/var/run/mDNSResponder")))',
    '(deny network-outbound (remote tcp "localhost:*") (remote udp "localhost:*"))',
    `(allow network-outbound (remote tcp "localhost:${mcpPort}"))`,
    ...(tool === 'codex'
      ? [
          // Codex's mandatory MDM sync uses these exact CoreFoundation
          // channels. user-preference-* and keychain remain denied.
          `(allow ipc-posix-shm-read-data (ipc-posix-name "apple.cfprefs.${process.getuid?.()}v1") (ipc-posix-name "apple.cfprefs.daemonv1"))`,
          '(allow mach-lookup (global-name "com.apple.cfprefsd.daemon") (global-name "com.apple.cfprefsd.agent"))',
        ]
      : [
          // Claude's internal socket is private to this attempt.
          `(allow network-bind network-inbound network-outbound (local unix-socket ${pathRule(temp)}))`,
          `(allow network-outbound (remote unix-socket ${pathRule(temp)}))`,
        ]),
  ].join('\n');
  const base = spec.env;
  return {
    ...spec,
    command: '/usr/bin/sandbox-exec',
    args: ['-p', policy, executable, ...spec.args],
    env: {
      PATH: base.PATH ?? '/usr/bin:/bin',
      TMPDIR: temp,
      HOME: profile,
      ...(tool === 'codex'
        ? { CODEX_HOME: profile }
        : {
            CLAUDE_CONFIG_DIR: profile,
            CLAUDE_CODE_TMPDIR: temp,
            CLAUDE_CODE_SUBPROCESS_ENV_SCRUB: '1',
          }),
      ...(base.LANG ? { LANG: base.LANG } : {}),
      ...(base.SMRT_SHELL_MCP_TOKEN
        ? { SMRT_SHELL_MCP_TOKEN: base.SMRT_SHELL_MCP_TOKEN }
        : {}),
    },
  };
}
