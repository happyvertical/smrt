import { describe, expect, it } from 'vitest';
import { apiPrincipalFromLocals, authorize } from '../generators/route-authz';
import { createGuestRequestPrincipal } from '../guest-request';

const guestLocals = (permissions: string[]) => ({
  tenantId: 'tenant-a',
  permissions,
  guestPrincipal: createGuestRequestPrincipal({
    tenantId: 'tenant-a',
    permissions,
  }),
});

describe('a guest is the shared principal contract (#5196, #5195)', () => {
  it('apiPrincipalFromLocals gives a guest callerKind guest, unauthenticated', () => {
    const principal = apiPrincipalFromLocals(guestLocals(['widgets.read']));
    expect(principal.callerKind).toBe('guest');
    expect(principal.authenticated).toBe(false);
    expect(principal.userId).toBeUndefined();
    expect(principal.tenantId).toBe('tenant-a');
    expect(apiPrincipalFromLocals({ tenantId: 'tenant-a' }).callerKind).toBe(
      undefined,
    );
  });

  const base = {
    op: 'list',
    permissionCollection: 'widgets',
    publicAccess: false as const,
  };

  it('guestReadAllowed stands in for sign-in on a guest read only', () => {
    const principal = apiPrincipalFromLocals(guestLocals(['widgets.read']));
    expect(
      authorize({ ...base, principal, guestReadAllowed: true }).allow,
    ).toBe(true);
    expect(authorize({ ...base, principal }).allow).toBe(false);
    // Never for a write, even with the flag.
    const write = authorize({
      ...base,
      op: 'create',
      principal,
      guestReadAllowed: true,
    });
    expect(write.allow).toBe(false);
    // Never for a caller that is not a guest.
    const anon = apiPrincipalFromLocals({ tenantId: 'tenant-a' });
    expect(
      authorize({ ...base, principal: anon, guestReadAllowed: true }).allow,
    ).toBe(false);
  });

  it('refuses ungranted public reads and all public mutations for a guest while keeping anonymous public access', () => {
    const ungrantedGuest = apiPrincipalFromLocals(guestLocals([]));
    expect(
      authorize({ ...base, principal: ungrantedGuest, publicAccess: 'read' }),
    ).toMatchObject({ allow: false, status: 401 });
    expect(
      authorize({ ...base, principal: ungrantedGuest, publicAccess: true }),
    ).toMatchObject({ allow: false, status: 401 });

    // Even with a create grant, a guest never bypasses handleGuestCreate via publicAccess: true.
    const createGuest = apiPrincipalFromLocals(
      guestLocals(['widgets.create', 'widgets.update', 'widgets.delete']),
    );
    for (const op of ['create', 'update', 'delete', 'sync']) {
      expect(
        authorize({
          ...base,
          op,
          principal: createGuest,
          publicAccess: true,
        }),
      ).toMatchObject({ allow: false, status: 401 });
    }

    // Granted guestReadAllowed still admits a read on a public: 'read' model.
    const readGuest = apiPrincipalFromLocals(guestLocals(['widgets.read']));
    expect(
      authorize({
        ...base,
        principal: readGuest,
        publicAccess: 'read',
        guestReadAllowed: true,
      }).allow,
    ).toBe(true);

    // Ordinary anonymous callers (no guest principal / no bound tenant) keep public access.
    const anon = apiPrincipalFromLocals({});
    expect(
      authorize({ ...base, principal: anon, publicAccess: 'read' }).allow,
    ).toBe(true);
    expect(
      authorize({ ...base, op: 'create', principal: anon, publicAccess: true })
        .allow,
    ).toBe(true);

    // A signed-in caller tagged with `callerKind: 'guest'` (#5198/#5199 opaque
    // kind on an authenticated principal) is decided as signed-in, not guest.
    const signedInTagged = apiPrincipalFromLocals({
      user: { id: 'u1', tenantId: 'tenant-a' },
      permissions: ['widgets.create'],
      callerKind: 'guest',
    });
    expect(signedInTagged.authenticated).toBe(true);
    // A signed-in caller needs the read permission, as a guest does.
    expect(authorize({ ...base, principal: signedInTagged })).toMatchObject({
      allow: false,
      status: 403,
    });
    expect(
      authorize({
        ...base,
        principal: { ...signedInTagged, permissions: ['widgets.read'] },
      }).allow,
    ).toBe(true);
    expect(
      authorize({ ...base, op: 'create', principal: signedInTagged }).allow,
    ).toBe(true);
  });

  it('guestCreateAllowed stands in for sign-in on the generated create only, and the grant still counts', () => {
    const guest = apiPrincipalFromLocals(guestLocals(['widgets.create']));
    const create = { ...base, op: 'create', guestCreateAllowed: true };
    expect(authorize({ ...create, principal: guest }).allow).toBe(true);
    // Without the flag a guest create is an unauthenticated write.
    expect(
      authorize({ ...base, op: 'create', principal: guest }),
    ).toMatchObject({
      allow: false,
      status: 401,
    });
    // The flag never stands in for the permission itself.
    const noGrant = apiPrincipalFromLocals(guestLocals(['widgets.read']));
    expect(authorize({ ...create, principal: noGrant })).toMatchObject({
      allow: false,
      status: 403,
    });
    // Never for update, delete, sync or a custom action.
    for (const op of ['update', 'delete', 'sync', 'archive']) {
      const decision = authorize({
        ...base,
        op,
        principal: guest,
        guestCreateAllowed: true,
        mutating: true,
      });
      expect(decision).toMatchObject({ allow: false, status: 401 });
    }
    // Never for a caller that is not a guest.
    const anon = apiPrincipalFromLocals({ tenantId: 'tenant-a' });
    expect(authorize({ ...create, principal: anon })).toMatchObject({
      allow: false,
      status: 401,
    });
  });
});
