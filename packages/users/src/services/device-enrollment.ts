import { createHash } from 'node:crypto';

/** A host-selected resource scope. Keep it separate from credential input. */
export interface DeviceEnrollmentScope {
  audience: string;
  deviceId: string;
  /** Public generation handle. The underlying Session id is the secret. */
  enrollmentId: string;
  membershipId: string;
  tenantId: string;
  userId: string;
}

export const DEVICE_ENROLLMENT_AUTH_METHOD = 'device-enrollment';

// This internal capability is used only by the terminal approval transaction.
export const DEVICE_ENROLLMENT_MINT = Symbol('device enrollment mint');

export function isDeviceEnrollmentIdentifier(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,191}$/u.test(value)
  );
}

export type DeviceEnrollmentBinding = Omit<
  DeviceEnrollmentScope,
  'enrollmentId'
>;

export function deviceEnrollmentId(sessionId: string): string {
  return createHash('sha256').update(sessionId).digest('hex');
}

export function isDeviceEnrollmentScope(
  value: unknown,
): value is DeviceEnrollmentScope {
  if (
    !value ||
    typeof value !== 'object' ||
    !Object.hasOwn(value, 'enrollmentId')
  )
    return false;
  const { enrollmentId, ...binding } = value as Record<string, unknown>;
  return (
    typeof enrollmentId === 'string' &&
    /^[0-9a-f]{64}$/u.test(enrollmentId) &&
    isDeviceEnrollmentBinding(binding)
  );
}

export function isDeviceEnrollmentBinding(
  value: unknown,
): value is DeviceEnrollmentBinding {
  if (!value || typeof value !== 'object') return false;
  const binding = value as Record<string, unknown>;
  return (
    Object.keys(binding).length === 5 &&
    Object.hasOwn(binding, 'audience') &&
    Object.hasOwn(binding, 'deviceId') &&
    Object.hasOwn(binding, 'membershipId') &&
    Object.hasOwn(binding, 'tenantId') &&
    Object.hasOwn(binding, 'userId') &&
    isDeviceEnrollmentIdentifier(binding.audience) &&
    isDeviceEnrollmentIdentifier(binding.deviceId) &&
    isDeviceEnrollmentIdentifier(binding.membershipId) &&
    isDeviceEnrollmentIdentifier(binding.tenantId) &&
    isDeviceEnrollmentIdentifier(binding.userId)
  );
}

export function readDeviceEnrollmentBinding(value: string | null): unknown {
  if (value === null) return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

export function matchesDeviceEnrollment(
  actual: unknown,
  expected: DeviceEnrollmentScope,
): boolean {
  return (
    isDeviceEnrollmentBinding(actual) &&
    actual.audience === expected.audience &&
    actual.deviceId === expected.deviceId &&
    actual.membershipId === expected.membershipId &&
    actual.tenantId === expected.tenantId &&
    actual.userId === expected.userId
  );
}

export function isSessionCredential(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/u.test(value)
  );
}
