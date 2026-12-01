// Fixed limits of the runner. None of them can be set from the wire.

/** Children kept ready; requests served at once. */
export const SLOTS = 2;
/** Wall time a child may take to become ready. */
export const BOOT_MS = 10_000;
/** The sandbox's own 500 ms plus 250 ms, from the last input byte. */
export const CALL_MS = 750;
/** Time an authenticated client has to send its body. */
export const BODY_MS = 1_000;
/** Time a killed child has to be gone. */
export const EXIT_MS = 1_000;
/** Time every other process of a child's uid has to be gone after it. */
export const SURVIVOR_MS = 100;
/** Time a client has to take its reply. */
export const REPLY_MS = 5_000;
/** Open connections; the rest are refused by the listener. */
export const MAX_CONNECTIONS = 64;
/** Calls after which the runner exits, to be started fresh. */
export const RECYCLE_CALLS = 2_000;
/** Age after which the runner exits, to be started fresh. */
export const RECYCLE_AGE_MS = 12 * 60 * 60 * 1_000;
/** Longest wait between attempts to start a child. */
export const MAX_BACKOFF_MS = 10_000;
/** Longest time a drain waits for requests in flight. */
export const DRAIN_MS = 5_000;

/** Codes one check request may hold, and their total length in characters. */
export const MAX_CHECK_CODES = 200;
export const MAX_CHECK_CHARS = 200_000;

/** uids (and gids) children run as, each used once in the supervisor's life. */
export const FIRST_UID = 20_000;
export const LAST_UID = 59_999;

/** rlimits of a child, as `prlimit` arguments and `/proc/<pid>/limits` rows. */
export const CHILD_RLIMITS = [
  ['--cpu=2', 'Max cpu time', 2],
  ['--nproc=64', 'Max processes', 64],
  ['--fsize=0', 'Max file size', 0],
  ['--nofile=32', 'Max open files', 32],
  // One byte, not none: Linux still feeds a core to a piped handler at 0, and
  // dumps nothing anywhere at 1. A core would hold a tenant's rows.
  ['--core=1', 'Max core file size', 1],
  ['--data=1073741824', 'Max data size', 1_073_741_824],
] as const;
export const PRLIMIT = '/usr/bin/prlimit';

/** Node flags every child runs with; `--permission` needs the bundle's folder. */
export const childFlags = (dir: string): string[] => [
  '--permission',
  `--allow-fs-read=${dir}/`,
  '--disable-sigusr1',
  '--no-addons',
  // Node's permission model does not cover the files node:sqlite opens.
  '--no-experimental-sqlite',
  '--disable-proto=throw',
  '--disallow-code-generation-from-strings',
  '--max-old-space-size=64',
  '--max-semi-space-size=2',
];

/** Node flags the supervisor must run with: exactly these. */
export const SUPERVISOR_FLAGS = [
  '--disable-sigusr1',
  '--no-addons',
  '--disable-proto=throw',
  '--disallow-code-generation-from-strings',
  '--max-old-space-size=96',
];
