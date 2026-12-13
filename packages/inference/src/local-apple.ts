import { release } from 'node:os';
import { privateAppleBridge } from './local-apple/bridge.js';
import {
  type AppleFoundationModelsProvider,
  appleProvider,
} from './local-apple/provider.js';

export type {
  AppleFoundationModelsAvailability,
  AppleFoundationModelsErrorCode,
  AppleFoundationModelsProvider,
} from './local-apple/provider.js';
export { AppleFoundationModelsError } from './local-apple/provider.js';

/** Use from the desktop's trusted Node host behind its local-owner checks. */
export function createAppleFoundationModelsProvider(): AppleFoundationModelsProvider {
  const executable = process.env.SMRT_DESKTOP_APPLE_BRIDGE;
  return appleProvider({
    platform: process.platform,
    arch: process.arch,
    darwinRelease: release(),
    bridge: executable ? privateAppleBridge(executable) : undefined,
  });
}
