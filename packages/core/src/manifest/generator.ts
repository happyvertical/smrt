/**
 * Manifest generation orchestrator
 * Consolidates manifest generation logic for both build and test manifests
 */

import type { SmartObjectManifest } from '../scanner/types.js';

/**
 * Options for ManifestBuilder.generate()
 *
 * Controls file discovery, scanner configuration, output generation, and metadata injection
 */
export interface ManifestBuilderOptions {
  // File Discovery
  include?: string[];
  exclude?: string[];
  followImports?: boolean;
  /**
   * Follow symbolic links while discovering sources. Defaults to `false` —
   * see `OxcScannerOptions.followSymbolicLinks` (#2275).
   */
  followSymbolicLinks?: boolean;

  // Scanner Configuration
  baseClasses?: string[];
  loadViteConfig?: boolean;
  discoverExternalPackages?: boolean;
  includeExternalBaseClasses?: boolean;
  includePrivateMethods?: boolean;
  includeStaticMethods?: boolean;

  // Output Configuration
  /**
   * Explicit output ownership; omitted retains legacy filename inference.
   * `'dev'`/`'build'` also write the unified `.smrt/manifest.json` /
   * `dist/manifest.json`. `'explicit'` writes only `outputDir/outputName`:
   * test generation uses it so a test-inclusive scan never replaces a
   * production manifest path (#4128).
   */
  outputMode?: 'dev' | 'build' | 'explicit';
  outputDir?: string;
  outputName?: string;
  generateTypeStub?: boolean;
  stubName?: string;
  /**
   * What absolute source paths are written relative to. `'workspace'`
   * (default) is the workspace root, which apps that scan workspace packages
   * rely on (#3110). A package that publishes its manifest passes `'package'`
   * so the file does not name the repository layout (#4948).
   */
  filePathBase?: 'workspace' | 'package';

  // Metadata
  injectPackageInfo?: boolean;
  moduleType?: string;
  /** Test artifacts are local inputs, never dependency discovery providers. */
  artifactPurpose?: 'runtime' | 'test';

  // Tree Shaking (External Object Filtering)
  /**
   * @deprecated Tree shaking is no longer needed. The AST scanner no longer includes external objects in the manifest by default.
   */
  treeShake?: boolean;

  /**
   * @deprecated Whitelists are no longer needed. The AST scanner no longer includes external objects in the manifest by default.
   */
  externalObjectsWhitelist?: string[];
}

/**
 * Orchestrates manifest generation with configurable options
 *
 * Consolidates logic from generate-manifest.js and generate-test-manifest.js
 * into a single, testable, and maintainable service.
 */
export class ManifestBuilder {
  constructor(private readonly projectRoot?: string) {}

  /**
   * Generate manifest with specified options
   */
  async generate(
    options: ManifestBuilderOptions = {},
  ): Promise<SmartObjectManifest> {
    const { ManifestBuilderImpl } = await import('./generator-impl.js');
    return new ManifestBuilderImpl(this.projectRoot).generate(options);
  }
}
