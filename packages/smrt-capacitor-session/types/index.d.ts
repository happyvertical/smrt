/**
 * Types for `Capacitor.Plugins.SmrtSession` (@happyvertical/smrt-capacitor-session).
 * Declarations only: the plugin is native and registers on `cap sync`; a web app
 * reaches it through the injected `Capacitor.Plugins` object, with no import.
 */

export interface InstallUpdateOptions {
  /**
   * https URL on `server.url`'s origin (live-site shell) or
   * `plugins.SmrtSession.updateOrigin` (bundled bearer-session shell), under a
   * path in `plugins.SmrtSession.updates`.
   */
  url: string;
  /** Lower- or upper-case hex SHA-256 of the APK (64 digits), e.g. from the release manifest. */
  sha256: string;
  /** The update's build number (positive integer); names the cached file. */
  build: number;
}

export interface InstallUpdateResult {
  /**
   * `installing`: the system installer is open on the verified APK.
   * `needs-permission`: "Install unknown apps" for this app was opened; call again once allowed.
   */
  status: 'installing' | 'needs-permission';
}

/** Optional version manifest shape published beside a signed APK (#6569). */
export interface ApkUpdateManifest {
  appId: string;
  versionName: string;
  build: number;
  apkFile: string;
  url?: string;
  sha256: string;
  sizeBytes: number;
  signerSha256?: string;
  minSupportedBuild?: number;
  releasedAt: string;
}

/** Configuration under `plugins.SmrtSession` in `capacitor.config.*`. */
export interface SmrtSessionPluginConfig {
  origins?: string[];
  links?: string[];
  exactLinks?: string[];
  external?: string[];
  updates?: string[];
  /**
   * HTTPS origin allowed to serve APK updates when `server.url` is unset
   * (bundled bearer-session shells, #6569).
   */
  updateOrigin?: string;
  /**
   * Allowed local WebView page origins permitted to call `installUpdate` in a
   * bundled shell (defaults to `['https://localhost', 'capacitor://localhost']`).
   */
  appOrigins?: string[];
}

export interface SmrtSessionPlugin {
  /** Flush the WebView cookie jar to disk now. */
  flush(): Promise<void>;
  /** Check the watched cookie jars and flush if they changed. */
  checkCookies(): Promise<void>;
  /**
   * Download, verify and install a published APK. Rejects when `updates` is not
   * configured or does not cover the URL, the download fails, or the checksum differs.
   */
  installUpdate(options: InstallUpdateOptions): Promise<InstallUpdateResult>;
}
