import type {
  InstallerTarget,
  TargetInstallers,
} from '@happyvertical/smrt-desktop/builder';

const app = {
  bundles: 'app',
  directory: 'macos',
  match: /\.app$/,
} as const satisfies InstallerTarget;

export const installers = {
  'aarch64-apple-darwin': {
    ...app,
    cloudCompanionMinVersion: '14.0',
    privateDocuments: true,
    appleFoundationModels: {
      binary: 'binaries/smrt-apple-foundation-models',
      command: 'xcrun',
      args: [
        '--sdk',
        'macosx',
        'swiftc',
        '-parse-as-library',
        '-target',
        'arm64-apple-macosx13.0',
        '-O',
        'native/apple-foundation-models.swift',
      ],
    },
  },
  'x86_64-apple-darwin': app,
} satisfies TargetInstallers;
