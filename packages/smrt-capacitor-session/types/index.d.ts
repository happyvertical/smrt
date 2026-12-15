/**
 * Types for `Capacitor.Plugins.SmrtSession` (@happyvertical/smrt-capacitor-session).
 * Declarations only: the plugin is native and registers on `cap sync`; a web app
 * reaches it through the injected `Capacitor.Plugins` object, with no import.
 */

export interface InstallUpdateOptions {
  /** https URL on `server.url`'s origin, under a path in `plugins.SmrtSession.updates`. */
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
