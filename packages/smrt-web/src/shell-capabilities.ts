import { fields } from './view-registry.js';

/** Which client surfaces and services one app can offer. These flags grant no permissions. */
export interface ShellCapabilities {
  /** Trusted UI installed with the application, including locally served pages. */
  readonly packagedUI: boolean;
  /** An isolated browser for the hosted cloud application. */
  readonly hostedUI: boolean;
  /** The application's own backend can run on this device. */
  readonly local: boolean;
  /** Cloud service access, which can be API-only. */
  readonly cloud: boolean;
  /** An isolated view of the application served by a paired desktop. */
  readonly paired: boolean;
  /** Packaged UI can retain work even when no backend is running. */
  readonly offline: boolean;
}

const hosted: ShellCapabilities = {
  packagedUI: false,
  hostedUI: true,
  local: false,
  cloud: true,
  paired: false,
  offline: false,
};

const presets = {
  hosted,
  'offline-capable': { ...hosted, packagedUI: true, offline: true },
  standalone: {
    ...hosted,
    packagedUI: true,
    hostedUI: false,
    local: true,
    cloud: false,
  },
  'local-and-cloud': { ...hosted, packagedUI: true, local: true },
  paired: { ...hosted, hostedUI: false, cloud: false, paired: true },
} satisfies Record<string, ShellCapabilities>;

export type ShellPreset = keyof typeof presets;
export type ShellConfiguration = {
  readonly preset: ShellPreset;
} & Partial<ShellCapabilities>;

const keys = Object.keys(hosted) as (keyof ShellCapabilities)[];

/**
 * Resolve an app's choices before connecting. Supply the actual host offer
 * to reject unavailable features. The host still owns configuration, document
 * isolation, active grants and authorization of every operation.
 */
export function resolveShellCapabilities(
  configuration: ShellConfiguration,
  ...host: [] | [available: ShellCapabilities]
): ShellCapabilities {
  const { preset, ...overrides } = fields(configuration, ['preset', ...keys]);
  if (typeof preset !== 'string' || !Object.hasOwn(presets, preset)) {
    throw new TypeError('Unknown shell preset');
  }
  if (Object.values(overrides).some((value) => typeof value !== 'boolean')) {
    throw new TypeError('Invalid shell capability override');
  }
  const result = { ...presets[preset as ShellPreset], ...overrides };
  if (!result.packagedUI && !result.hostedUI && !result.paired) {
    throw new TypeError('A shell requires an application UI');
  }
  if (!result.local && !result.cloud && !result.paired) {
    throw new TypeError('A shell requires an execution target');
  }
  if (result.hostedUI && !result.cloud) {
    throw new TypeError('Hosted UI requires a cloud target');
  }
  if (!result.packagedUI && (result.local || result.offline)) {
    throw new TypeError('Local execution and offline work require packaged UI');
  }
  if (host.length) {
    const supported = fields(host[0], keys);
    for (const key of keys) {
      if (typeof supported[key] !== 'boolean') {
        throw new TypeError(`Missing or invalid host capability: ${key}`);
      }
      if (result[key] && !supported[key]) {
        throw new TypeError(`Unsupported shell capability: ${key}`);
      }
    }
  }
  return Object.freeze(result);
}
