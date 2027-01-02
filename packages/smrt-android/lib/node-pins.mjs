/**
 * Community full build for debug APKs. The release API digest matches the
 * independently downloaded SHA256SUMS asset. Lite omits node:sqlite.
 * Production distribution requires a separately qualified build.
 */
export const NODE_PINS = Object.freeze({
  '26.12.1': {
    url: 'https://github.com/fogtape/nodejs-mobile/releases/download/v26.12.1-0/nodejs-mobile-android-26.12.1-0.zip',
    sha256: '58e0b7d9455b06703d4001eddfe0445f9cd9671b9045b665dce0e725cd7b994e',
  },
});

export const DEFAULT_NODE_VERSION = '26.12.1';
