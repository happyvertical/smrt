import type {
  InstallerTarget,
  TargetInstallers,
} from '@happyvertical/smrt-desktop/builder';

const nsis = {
  bundles: 'nsis',
  directory: 'nsis',
  match: /-setup\.exe$/,
  signRelay: true,
} as const satisfies InstallerTarget;

export const installers = {
  'x86_64-pc-windows-gnu': nsis,
  'aarch64-pc-windows-gnullvm': {
    ...nsis,
    // Tauri stages the loader implicitly for GCC, but the ARM64 LLVM target
    // needs a resource mapping to place the DLL next to the installed app.
    resources: {
      'target/aarch64-pc-windows-gnullvm/WebView2Loader.dll':
        'WebView2Loader.dll',
    },
  },
} satisfies TargetInstallers;
