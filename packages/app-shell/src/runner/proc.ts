// Reading Linux's /proc. Every reader takes the folder, so the parsers are
// tested on any system. Only numbers and fixed words are ever taken from it.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export interface ProcStatus {
  /** Real, effective, saved and filesystem uid. */
  uids: number[];
  gids: number[];
  groups: number[];
  state: string;
  /** Raw fields by name, `undefined` when the kernel does not print them. */
  field(name: string): string | undefined;
}

const numbers = (text: string | undefined) =>
  (text ?? '').split(/\s+/).filter(Boolean).map(Number);

export function parseStatus(text: string): ProcStatus {
  const fields = new Map<string, string>();
  for (const line of text.split('\n')) {
    const at = line.indexOf(':');
    if (at > 0) fields.set(line.slice(0, at), line.slice(at + 1).trim());
  }
  return {
    uids: numbers(fields.get('Uid')),
    gids: numbers(fields.get('Gid')),
    groups: numbers(fields.get('Groups')),
    state: (fields.get('State') ?? '').slice(0, 1),
    field: (name) => fields.get(name),
  };
}

export const readStatus = (pid: number | 'self', proc = '/proc') =>
  parseStatus(readFileSync(join(proc, String(pid), 'status'), 'latin1'));

/** A capability set field as a number; `undefined` when not printed. */
export function capabilities(status: ProcStatus, name: string) {
  const text = status.field(name);
  return text === undefined ? undefined : BigInt(`0x${text}`);
}

/**
 * The processes that hold a uid the predicate names, dead ones (zombies, which
 * run nothing) counted apart. `vanished`: some process ended between the
 * listing and its reading, and may have left a child the listing is too old
 * to hold. Throws when /proc itself cannot be listed: an unreadable /proc must
 * never look like an empty one.
 */
export function processesOf(match: (uid: number) => boolean, proc = '/proc') {
  const live: number[] = [];
  const zombies: number[] = [];
  let vanished = false;
  for (const name of readdirSync(proc)) {
    if (!/^[0-9]+$/.test(name)) continue;
    let status: ProcStatus;
    try {
      status = readStatus(Number(name), proc);
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT' && code !== 'ESRCH') throw e;
      vanished = true;
      continue;
    }
    if (status.uids.length !== 4) throw new Error('unreadable process status');
    if (!status.uids.some(match)) continue;
    (status.state === 'Z' || status.state === 'X' ? zombies : live).push(
      Number(name),
    );
  }
  return { live, zombies, vanished };
}

export interface Mount {
  path: string;
  options: Set<string>;
  type: string;
}

/** Mounts as the process sees them; of mounts on one path, the last wins. */
export function parseMounts(text: string): Mount[] {
  const mounts = new Map<string, Mount>();
  for (const line of text.split('\n')) {
    const parts = line.split(' ');
    const dash = parts.indexOf('-');
    if (dash < 6) continue;
    const path = parts[4].replace(/\\([0-7]{3})/g, (_, o: string) =>
      String.fromCharCode(Number.parseInt(o, 8)),
    );
    mounts.set(path, {
      path,
      options: new Set([
        ...parts[5].split(','),
        // A read-only superblock is read-only whatever the mount says.
        ...(parts[dash + 3] ?? '').split(',').filter((o) => o === 'ro'),
      ]),
      type: parts[dash + 1] ?? '',
    });
  }
  return [...mounts.values()];
}

/** `/proc/<pid>/limits` as soft and hard limits by name (Infinity: none). */
export function parseLimits(text: string): Map<string, [number, number]> {
  const out = new Map<string, [number, number]>();
  for (const line of text.split('\n').slice(1)) {
    const m = /^(Max [a-z ]+?)\s{2,}(\S+)\s+(\S+)/.exec(line);
    const value = (t: string) => (t === 'unlimited' ? Infinity : Number(t));
    if (m) out.set(m[1], [value(m[2]), value(m[3])]);
  }
  return out;
}

/** Kinds of System V IPC objects, as `/proc/sysvipc` names them. */
export const SYSV_KINDS = ['shm', 'msg', 'sem'] as const;

/** Are there System V IPC objects created by a uid the predicate names? */
export function hasSysvObjects(
  match: (uid: number) => boolean,
  proc = '/proc',
) {
  for (const kind of SYSV_KINDS) {
    let text: string;
    try {
      text = readFileSync(join(proc, 'sysvipc', kind), 'latin1');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw e;
    }
    // No header and no rows: nothing is there to misread.
    if (!text.trim()) continue;
    const [head, ...rows] = text.trim().split('\n');
    const names = head.trim().split(/\s+/);
    const columns = ['uid', 'cuid'].map((n) => names.indexOf(n));
    if (columns.includes(-1)) throw new Error('unreadable System V IPC list');
    for (const row of rows) {
      const cells = row.trim().split(/\s+/);
      if (columns.some((c) => match(Number(cells[c])))) return true;
    }
  }
  return false;
}
