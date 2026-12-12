/**
 * Who may write which scope through the settings host (#6018): a tenant admin
 * writes their own tenant only; application scope is the operator's.
 */
import { describe, expect, it, vi } from 'vitest';
import { APP_INFERENCE_SCOPE_ID } from '../models/InferenceOverride.js';
import {
  createInferenceSettingsHost,
  type InferenceSettingsHostOptions,
} from '../settings/host.js';
import { InferenceSettingsService } from '../settings/settings-service.js';

const TENANT = 'tenant-a';

async function authorizer(
  options: Partial<InferenceSettingsHostOptions>,
  can: (permission: string) => boolean = () => true,
) {
  const create = vi
    .spyOn(InferenceSettingsService, 'create')
    .mockResolvedValue({} as InferenceSettingsService);
  await createInferenceSettingsHost({
    database: async () => {
      throw new Error('no database in this test');
    },
    overrides: () => ({}),
    ...options,
  }).settingsService({ tenantId: TENANT, can }, 'inference.customize');
  const authorize = create.mock.calls[0]?.[1]?.authorize;
  create.mockRestore();
  if (!authorize) throw new Error('no authorizer');
  return (scopeType: 'app' | 'tenant', scopeId: string) =>
    authorize({
      operation: 'set',
      binding: 'alias:fast',
      scopeType,
      scopeId,
    });
}

describe('inference settings host scopes', () => {
  it('refuses application scope to a tenant admin by default', async () => {
    const may = await authorizer({});
    expect(await may('tenant', TENANT)).toBe(true);
    expect(await may('tenant', 'tenant-b')).toBe(false);
    expect(await may('app', APP_INFERENCE_SCOPE_ID)).toBe(false);
  });

  it('allows application scope only when the operator check answers true', async () => {
    for (const answer of [false, undefined as unknown as boolean]) {
      const may = await authorizer({ applicationScope: () => answer });
      expect(await may('app', APP_INFERENCE_SCOPE_ID)).toBe(false);
    }
    const operator = await authorizer({ applicationScope: async () => true });
    expect(await operator('app', APP_INFERENCE_SCOPE_ID)).toBe(true);
    const member = await authorizer(
      { applicationScope: () => true },
      () => false,
    );
    expect(await member('app', APP_INFERENCE_SCOPE_ID)).toBe(false);
    expect(await member('tenant', TENANT)).toBe(false);
  });
});
