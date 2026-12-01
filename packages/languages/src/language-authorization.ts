/** Shared safe denial without importing the management persistence service into workers. */
export class LanguageSettingsAuthorizationError extends Error {
  readonly status = 403;
  constructor() {
    super('Language settings access denied');
  }
}
