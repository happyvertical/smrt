import { describe, expect, it, vi } from 'vitest';
import type { LanguageSettingsServiceOptions } from '@happyvertical/smrt-languages';
const fakes = vi.hoisted(() => ({ create: vi.fn(async (_db: unknown, options: LanguageSettingsServiceOptions) => options), authority: vi.fn(async (sessionId: string) => sessionId === 'application-owner') }));
vi.mock('@happyvertical/smrt-languages', () => ({ LanguageSettingsService: { create: fakes.create } }));
vi.mock('#lib/i18n/catalog.js', () => ({ applicationCatalogs: [] }));
vi.mock('#lib/server/smrt.js', () => ({ runtime: { classOptions: () => ({ db: { type: 'sqlite', url: ':memory:' } }), hasApplicationPermission: fakes.authority } }));
vi.mock('#lib/server/settings.js', () => ({ requireSettingsSession: (locals: { user?: { id: string }; tenantId?: string; permissions?: string[] }) => {
  if (!locals.user?.id || !locals.tenantId) throw Object.assign(new Error('Sign in required'), { status: 401 });
  return { userId: locals.user.id, tenantId: locals.tenantId, can: (key: string) => locals.permissions?.includes(key) };
} }));
import { applicationLanguagePermission, languagePreferences, languageSettings } from '../template/src/lib/server/languages.js';
function lastOptions() {
  const options = fakes.create.mock.calls.at(-1)?.[1];
  if (!options) throw new Error('Service was not created');
  return options;
}
const tenantAdmin = { user: { id: 'tenant-admin' }, sessionId: 'tenant-session', tenantId: 'tenant-a', permissions: ['languages.customize', 'languages.customize_app'] };
describe('host-bound language service authority', () => {
  it('denies app inventory before opening storage even when tenant permission includes app slug', async () => {
    fakes.create.mockClear();
    await expect(languageSettings(tenantAdmin as never, true)).rejects.toMatchObject({ status: 403 });
    expect(fakes.create).not.toHaveBeenCalled();
    expect(fakes.authority).toHaveBeenLastCalledWith('tenant-session', 'languages.customize_app');
  });
  it('allows the application owner and rechecks authority for every service operation', async () => {
    const owner = { ...tenantAdmin, sessionId: 'application-owner', user: { id: 'owner' }, permissions: [] };
    await languageSettings(owner as never, true);
    const service = lastOptions();
    for (const operation of ['read', 'preview', 'save', 'reset', 'review', 'preferences', 'fill'] as const) {
      expect(await service.authorize({ operation, scope: { type: 'app' } })).toBe(true);
    }
    fakes.authority.mockResolvedValueOnce(false);
    expect(await service.authorize({ operation: 'save', scope: { type: 'app' } })).toBe(false);
  });
  it('binds tenant reads/writes to the active verified tenant and denies another tenant', async () => {
    await languageSettings(tenantAdmin as never, false);
    const service = lastOptions();
    expect(service.scope).toEqual({ type: 'tenant', tenantId: 'tenant-a' });
    expect(await service.authorize({ operation: 'read', scope: { type: 'app' } })).toBe(false);
    for (const operation of ['read', 'save', 'reset', 'review', 'preferences', 'fill'] as const) {
      expect(await service.authorize({ operation, scope: { type: 'tenant', tenantId: 'tenant-a' } })).toBe(true);
      expect(await service.authorize({ operation, scope: { type: 'tenant', tenantId: 'tenant-b' } })).toBe(false);
    }
    await languageSettings({ ...tenantAdmin, permissions: [] } as never, false);
    const member = lastOptions();
    expect(await member.authorize({ operation: 'read', scope: { type: 'tenant', tenantId: 'tenant-a' } })).toBe(true);
    expect(await member.authorize({ operation: 'save', scope: { type: 'tenant', tenantId: 'tenant-a' } })).toBe(false);
  });
  it('allows only public preference reads and refuses an absent session as global proof', async () => {
    await languagePreferences(null);
    const preferences = lastOptions();
    expect(await preferences.authorize({ operation: 'read', scope: { type: 'app' } })).toBe(true);
    expect(await preferences.authorize({ operation: 'save', scope: { type: 'app' } })).toBe(false);
    expect(await applicationLanguagePermission({ ...tenantAdmin, sessionId: null } as never)).toBe(false);
  });
});

it('uses explicitly supplied native captions only at owned session/application denial choices',async()=>{
 const presentation={signInRequired:'Inicia sesión {raw}',accessDenied:'Acceso denegado',applicationAccessDenied:'Acceso de aplicación denegado'};
 await expect(languageSettings({} as never,true,presentation)).rejects.toMatchObject({status:401,message:presentation.signInRequired});
 await expect(languageSettings(tenantAdmin as never,true,presentation)).rejects.toMatchObject({status:403,message:presentation.applicationAccessDenied});
 await expect(languageSettings(tenantAdmin as never,true)).rejects.toMatchObject({status:403,message:'Application language settings access denied'});
 const raw=new Error('Application language settings access denied');fakes.create.mockRejectedValueOnce(raw as never);
 await expect(languageSettings({...tenantAdmin,sessionId:'application-owner'} as never,true,presentation)).rejects.toBe(raw);
});
