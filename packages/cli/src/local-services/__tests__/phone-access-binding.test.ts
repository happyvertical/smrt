import { describe, expect, it, vi } from 'vitest';
import type { PhoneAccessBinding } from '../phone-access.js';
import {
  publishPhoneAccessBinding,
  serveBoundPhoneAccess,
} from '../phone-access-binding.js';

describe('adapter-node phone access handoff', () => {
  it('gives the exact handler to the matching installed server binding', async () => {
    const serve = vi.fn<PhoneAccessBinding['serve']>(async () => undefined);
    const binding: PhoneAccessBinding = {
      serve,
      open: vi.fn<PhoneAccessBinding['open']>(),
      stop: vi.fn<PhoneAccessBinding['stop']>(),
      set: vi.fn<PhoneAccessBinding['set']>(),
      respond: vi.fn<PhoneAccessBinding['respond']>(),
      runTool: vi.fn<PhoneAccessBinding['runTool']>(),
    };
    const handler = vi.fn();
    expect(await serveBoundPhoneAccess('test-missing-app', handler)).toBe(
      false,
    );

    publishPhoneAccessBinding('test-present-app', binding);
    publishPhoneAccessBinding('test-present-app', binding);
    expect(serve).not.toHaveBeenCalled();
    expect(() =>
      publishPhoneAccessBinding('test-present-app', { ...binding }),
    ).toThrow('already has a binding');
    expect(await serveBoundPhoneAccess('test-present-app', handler)).toBe(true);
    expect(serve).toHaveBeenCalledExactlyOnceWith(handler);
  });
});
