/**
 * The phones paired with this desktop. One owner-only file beside the LAN
 * identity holds an id, a name, two times and the SHA-256 of each phone's
 * credential; the credential itself exists only on the phone.
 *
 * The running sidecar owns the file: memory is authoritative after `open`, so
 * a revocation applies to the next request without reading the disk. Open one
 * registry per directory in one process.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { isAbsolute, join } from 'node:path';
import {
  ensureOwnerDirectory,
  readOwnerFile,
  replaceOwnerFile,
} from './owner-file.js';

/** The registry file's name, beside `lan-identity.json`. */
export const LAN_DEVICES_FILENAME = 'lan-devices.json';
/** Prefix of every phone credential (aids secret scanning). */
export const LAN_DEVICE_CREDENTIAL_PREFIX = 'smrt_phone_';
const BUNDLED_DEVICE_CREDENTIAL_PREFIX = 'smrt_bundled_phone_';
/** Most phones paired at once. */
export const MAX_LAN_DEVICES = 100;

const MAX_NAME_LENGTH = 80;
const MAX_FILE_BYTES = 256 * 1024;
/** "Last seen" reaches the disk at most this often per phone. */
const LAST_SEEN_WRITE_INTERVAL_MS = 5 * 60_000;
const CREDENTIAL = /^smrt_phone_[A-Za-z0-9_-]{43}$/;
const BUNDLED_CREDENTIAL = /^smrt_bundled_phone_[A-Za-z0-9_-]{43}$/;
const DEVICE_ID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const HASH = /^[0-9a-f]{64}$/;

/** Who showed the pairing code: the person a phone acts for. */
export interface PairedBy {
  readonly userId: string;
  readonly tenantId: string;
}

/** A paired phone. Holds no credential, so it is safe to show. */
export interface PairedDevice {
  readonly id: string;
  /** Chosen by the phone; plain text, at most 80 characters. */
  readonly name: string;
  /** ISO time. */
  readonly pairedAt: string;
  /** ISO time of its last accepted request, or null before the first. */
  readonly lastSeenAt: string | null;
  /** Null when the app did not say who was pairing. */
  readonly pairedBy: PairedBy | null;
}

interface StoredDevice extends PairedDevice {
  readonly credentialHash: string;
  lastSeenAt: string | null;
}

/** The registry file exists but cannot be used. Nothing is replaced. */
export class LanDevicesError extends Error {
  readonly code = 'lan_devices_unusable';

  constructor(reason: string, options?: { cause?: unknown }) {
    super(`The paired phone list cannot be used: ${reason}.`, options);
    this.name = 'LanDevicesError';
  }
}

const unusable = (reason: string) => new LanDevicesError(reason);

function hash(credential: string): string {
  return createHash('sha256').update(credential).digest('hex');
}

function isTime(value: unknown): value is string {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value));
}

/** One line of printable text: no control, bidirectional or format marks. */
export function deviceName(value: unknown): string {
  const text =
    typeof value === 'string'
      ? value
          .replace(/[\p{C}\p{Z}]+/gu, ' ')
          .trim()
          .normalize('NFC')
      : '';
  return [...text].slice(0, MAX_NAME_LENGTH).join('').trim() || 'Phone';
}

function pairedByOf(value: unknown): PairedBy | null {
  // Absent in lists written before phones were tied to a person.
  if (value === undefined || value === null) return null;
  const { userId, tenantId } = value as Partial<PairedBy>;
  if (
    typeof userId !== 'string' ||
    !userId ||
    typeof tenantId !== 'string' ||
    !tenantId
  ) {
    throw unusable('an entry is damaged');
  }
  return Object.freeze({ userId, tenantId });
}

function parse(text: string): StoredDevice[] {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new LanDevicesError('the file is not JSON', { cause: error });
  }
  const file = value as { v?: unknown; devices?: unknown } | null;
  if (file?.v !== 1 || !Array.isArray(file.devices)) {
    throw unusable('the file is not a version 1 list');
  }
  const devices = file.devices.map((entry: unknown): StoredDevice => {
    const device = entry as Partial<StoredDevice> | null;
    if (
      !device ||
      typeof device.id !== 'string' ||
      !DEVICE_ID.test(device.id) ||
      typeof device.name !== 'string' ||
      typeof device.credentialHash !== 'string' ||
      !HASH.test(device.credentialHash) ||
      !isTime(device.pairedAt) ||
      !(device.lastSeenAt === null || isTime(device.lastSeenAt))
    ) {
      throw unusable('an entry is damaged');
    }
    return {
      id: device.id,
      name: deviceName(device.name),
      pairedAt: device.pairedAt,
      lastSeenAt: device.lastSeenAt,
      pairedBy: pairedByOf(device.pairedBy),
      credentialHash: device.credentialHash,
    };
  });
  if (
    new Set(devices.map((device) => device.id)).size !== devices.length ||
    new Set(devices.map((device) => device.credentialHash)).size !==
      devices.length
  ) {
    throw unusable('two entries are the same phone');
  }
  return devices;
}

function publicDevice(device: StoredDevice): PairedDevice {
  return Object.freeze({
    id: device.id,
    name: device.name,
    pairedAt: device.pairedAt,
    lastSeenAt: device.lastSeenAt,
    pairedBy: device.pairedBy,
  });
}

export class LanDeviceRegistry {
  readonly #path: string;
  readonly #now: () => number;
  readonly #devices = new Map<string, StoredDevice>();
  readonly #lastSeenWritten = new Map<string, number>();
  #writes: Promise<unknown> = Promise.resolve();
  /** Memory differs from the file. */
  #unsaved = false;

  private constructor(
    path: string,
    now: () => number,
    devices: readonly StoredDevice[],
  ) {
    this.#path = path;
    this.#now = now;
    for (const device of devices) this.#devices.set(device.id, device);
  }

  /**
   * Load the registry. No file means no phones; a damaged or exposed file
   * throws {@link LanDevicesError} and is left in place.
   */
  static async open(options: {
    readonly directory: string;
    readonly now?: () => number;
  }): Promise<LanDeviceRegistry> {
    if (!isAbsolute(options.directory)) {
      throw new TypeError('the LAN device directory must be absolute');
    }
    await ensureOwnerDirectory(options.directory, unusable);
    const path = join(options.directory, LAN_DEVICES_FILENAME);
    const text = await readOwnerFile(path, MAX_FILE_BYTES, unusable);
    return new LanDeviceRegistry(
      path,
      options.now ?? Date.now,
      text === undefined ? [] : parse(text),
    );
  }

  /** Every paired phone, oldest pairing first. */
  list(): PairedDevice[] {
    return [...this.#devices.values()].map(publicDevice);
  }

  has(id: string): boolean {
    return this.#devices.has(id);
  }

  /** The phone holding this credential, or undefined if none or revoked. */
  authenticate(credential: string, bundled = false): PairedDevice | undefined {
    if (!(bundled ? BUNDLED_CREDENTIAL : CREDENTIAL).test(credential))
      return undefined;
    const presented = hash(credential);
    for (const device of this.#devices.values()) {
      if (device.credentialHash === presented) return publicDevice(device);
    }
    return undefined;
  }

  /** Record activity. Never fails a request: the disk write is best effort. */
  touch(id: string): void {
    const device = this.#devices.get(id);
    if (!device) return;
    const now = this.#now();
    device.lastSeenAt = new Date(now).toISOString();
    this.#unsaved = true;
    const written = this.#lastSeenWritten.get(id);
    if (
      written !== undefined &&
      Math.abs(now - written) < LAST_SEEN_WRITE_INTERVAL_MS
    ) {
      return;
    }
    this.#lastSeenWritten.set(id, now);
    void this.#save().catch(() => undefined);
  }

  /**
   * Add a phone. The credential is returned once and does not expire; it
   * works until {@link revoke}. Nothing is added when the write fails.
   */
  async add(
    name: unknown,
    pairedBy: PairedBy | null = null,
    bundled = false,
  ): Promise<{ device: PairedDevice; credential: string }> {
    const prefix = bundled
      ? BUNDLED_DEVICE_CREDENTIAL_PREFIX
      : LAN_DEVICE_CREDENTIAL_PREFIX;
    const credential = `${prefix}${randomBytes(32).toString('base64url')}`;
    const device: StoredDevice = {
      id: randomUUID(),
      name: deviceName(name),
      pairedAt: new Date(this.#now()).toISOString(),
      lastSeenAt: null,
      pairedBy: pairedByOf(pairedBy),
      credentialHash: hash(credential),
    };
    await this.#save(device);
    return { device: publicDevice(device), credential };
  }

  /**
   * Forget a phone. Its credential stops working at once, before the write.
   * If the write fails this throws and the phone stays refused until the
   * process restarts; calling it again retries the write. False if the phone
   * was not paired.
   */
  async revoke(id: string): Promise<boolean> {
    const existed = this.#devices.delete(id);
    this.#lastSeenWritten.delete(id);
    if (existed) this.#unsaved = true;
    if (this.#unsaved) await this.#save();
    return existed;
  }

  /** Write any "last seen" time that is only in memory. */
  async flush(): Promise<void> {
    if (this.#unsaved) await this.#save();
    else await this.#writes;
  }

  /** One write at a time, each of the state current when it runs. */
  #save(added?: StoredDevice): Promise<void> {
    const write = this.#writes.then(async () => {
      const devices = [...this.#devices.values()];
      if (added) {
        if (devices.length >= MAX_LAN_DEVICES) {
          throw new RangeError(
            `at most ${MAX_LAN_DEVICES} phones can be paired`,
          );
        }
        devices.push(added);
      }
      this.#unsaved = false;
      try {
        await replaceOwnerFile(
          this.#path,
          `${JSON.stringify({ v: 1, devices })}\n`,
        );
      } catch (error) {
        this.#unsaved = true;
        throw error;
      }
      if (added) this.#devices.set(added.id, added);
    });
    this.#writes = write.catch(() => undefined);
    return write;
  }
}
