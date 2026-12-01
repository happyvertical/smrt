// DEVELOPMENT ONLY: the runner without isolation, for macOS and unprivileged
// work. Not part of the published bundle, and refused in production and as
// root (development-launcher.ts). Start it with `pnpm dev:method-runner`.
import { DevelopmentLauncher } from './development-launcher.ts';
import { Supervisor, type SupervisorOptions } from './supervisor.ts';

export interface DevelopmentOptions
  extends Pick<SupervisorOptions, 'audience' | 'keys'>,
    Partial<
      Omit<SupervisorOptions, 'audience' | 'keys' | 'launcher' | 'selfTest'>
    > {
  /** The bundle's folder (`dist/method-runner`). */
  dir: string;
  script?: string;
  flags?: readonly string[];
}

export function developmentRunner(o: DevelopmentOptions): Supervisor {
  const { dir, script, flags, ...rest } = o;
  return new Supervisor({
    onStop: () => {},
    keepAfterCrash: true,
    ...rest,
    launcher: new DevelopmentLauncher({ dir, script, flags }),
    selfTest: async () => {},
  });
}
