import type {
  InstallerTarget,
  TargetInstallers,
} from '@happyvertical/smrt-desktop/builder';

const deb = {
  bundles: 'deb',
  directory: 'deb',
  match: /\.deb$/,
  updaterRequiresOptIn: true,
} as const satisfies InstallerTarget;

export const installers = {
  'x86_64-unknown-linux-gnu': deb,
  'aarch64-unknown-linux-gnu': deb,
} satisfies TargetInstallers;
