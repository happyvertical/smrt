import { describe, expect, it } from 'vitest';
import {
  isSupportProductKey,
  SUPPORT_REGISTRY_ADOPT_PATH,
  SUPPORT_REGISTRY_BASE_PATH,
  SUPPORT_REGISTRY_DISABLE_PATH,
  SUPPORT_REGISTRY_ENSURE_PATH,
  SUPPORT_REGISTRY_RETIRE_PATH,
  SUPPORT_REGISTRY_ROTATE_PATH,
  SUPPORT_REGISTRY_ROTATION_OVERLAP_SECONDS,
} from './registry.js';

describe('support registry contract', () => {
  it('keeps every route under one base path', () => {
    for (const path of [
      SUPPORT_REGISTRY_ENSURE_PATH,
      SUPPORT_REGISTRY_DISABLE_PATH,
      SUPPORT_REGISTRY_RETIRE_PATH,
      SUPPORT_REGISTRY_ROTATE_PATH,
      SUPPORT_REGISTRY_ADOPT_PATH,
    ]) {
      expect(path.startsWith(`${SUPPORT_REGISTRY_BASE_PATH}/`)).toBe(true);
    }
  });

  it("accepts the registry's key shape and nothing else", () => {
    expect(isSupportProductKey('boxbones')).toBe(true);
    expect(isSupportProductKey('a'.repeat(32))).toBe(true);
    for (const bad of [
      '',
      'a'.repeat(33),
      '-a',
      'Upper',
      'a_b',
      'a b',
      4,
      null,
    ]) {
      expect(isSupportProductKey(bad)).toBe(false);
    }
  });

  it('states the one-hour overlap decision 0009 suggests', () => {
    expect(SUPPORT_REGISTRY_ROTATION_OVERLAP_SECONDS).toBe(3600);
  });
});
