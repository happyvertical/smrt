// Local document intake for a one-owner host: the server half (storage,
// extraction on this machine, the owner's routes, the assistant's read-only
// document tools). Server only: it reads files and starts a child process.
export * from './local-intake/document-tools.js';
export * from './local-intake/intake.js';
export * from './local-intake/intake-api.js';
export * from './local-intake/page-text-recognition.js';
