/**
 * Node builds for Android, pinned by SHA-256.
 *
 * nodejs.org publishes no Android build. These come from the community
 * nodejs-mobile project and are good enough for test builds only: nobody here
 * has reviewed or reproduced them. A public release needs our own build.
 */
export const NODE_PINS = Object.freeze({
  '24.24.0': {
    url: 'https://github.com/digidem/nodejs-mobile/releases/download/v24.24.0-0/nodejs-mobile-android-24.24.0-0.zip',
    sha256: '8d563b4b51c3308a5ae97553294c890725b0bd71d7a2d24a2ba77d74115dbbc7',
  },
});

export const DEFAULT_NODE_VERSION = '24.24.0';
