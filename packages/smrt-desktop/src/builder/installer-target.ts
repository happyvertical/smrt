import type { TargetTriple } from '../bundler/targets.js';

/** Build policy supplied by a desktop target package. */
export interface InstallerTarget {
  readonly bundles: 'app' | 'deb' | 'nsis';
  readonly directory: 'macos' | 'deb' | 'nsis';
  readonly match: RegExp;
  readonly resources?: Readonly<Record<string, string>>;
  readonly signRelay?: true;
  readonly updaterRequiresOptIn?: true;
  readonly cloudCompanionMinVersion?: string;
  readonly privateDocuments?: true;
  readonly appleFoundationModels?: {
    readonly binary: string;
    readonly command: string;
    readonly args: readonly string[];
  };
}

export type TargetInstallers = Readonly<
  Partial<Record<TargetTriple, InstallerTarget>>
>;
