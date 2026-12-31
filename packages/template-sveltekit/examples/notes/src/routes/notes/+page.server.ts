import { assertOperationPermission } from '@happyvertical/smrt-users';
import { fail } from '@sveltejs/kit';
import { templateText } from '#lib/i18n/messages.js';
import type { Note } from '#lib/objects/Note.js';
import { nativeLanguageSnapshot } from '#lib/server/i18n.js';
import { runtime } from '#lib/server/smrt.js';
import type { Actions, PageServerLoad } from './$types';

const READ_PERMISSION = 'notes.read';
const CREATE_PERMISSION = 'notes.create';

export interface NoteRow {
  id: string;
  title: string;
  body: string;
}

export const load: PageServerLoad = async ({ depends, locals, parent }) => {
  const { i18n } = await parent();
  depends('smrt:notes');

  const authenticated = Boolean(locals.user);
  const hasTenant = Boolean(locals.tenantId);
  const canRead =
    authenticated && hasTenant && locals.permissions.includes(READ_PERMISSION);
  const canCreate =
    authenticated &&
    hasTenant &&
    locals.permissions.includes(CREATE_PERMISSION);

  if (!canRead) {
    return {
      notes: [] as NoteRow[],
      canCreate,
      authenticated,
      loadError: null as string | null,
      accessMessage: !authenticated
        ? templateText(i18n, 'app.notes.signIn')
        : !hasTenant
          ? templateText(i18n, 'app.notes.selectTenant')
          : templateText(i18n, 'app.notes.roleDenied', {
              permission: READ_PERMISSION,
            }),
    };
  }

  try {
    const notes = await runtime.getCollection<Note>('Note');
    const rows = await notes.list({
      orderBy: 'created_at DESC',
      limit: 100,
    });

    return {
      notes: rows.flatMap((note): NoteRow[] =>
        note.id ? [{ id: note.id, title: note.title, body: note.body }] : [],
      ),
      canCreate,
      authenticated,
      loadError: null as string | null,
      accessMessage: null as string | null,
    };
  } catch (error) {
    return {
      notes: [] as NoteRow[],
      canCreate,
      authenticated,
      loadError:
        error instanceof Error
          ? error.message
          : templateText(i18n, 'app.notes.loadFailed'),
      accessMessage: null as string | null,
    };
  }
};

export const actions: Actions = {
  create: async (event) => {
    const { request, locals } = event;
    const i18n = await nativeLanguageSnapshot(event);
    if (!locals.user?.id || !locals.tenantId) {
      return fail(401, {
        error: templateText(i18n, 'app.notes.authenticationRequired'),
      });
    }

    const decision = await assertOperationPermission({
      ...runtime.classOptions('Note'),
      action: 'create',
      collection: 'notes',
      onDeny: 'return',
      permissionSet: locals.permissions,
      tenantId: locals.tenantId,
      userId: locals.user.id,
    });
    if (!decision.allowed) {
      return fail(403, {
        error: templateText(i18n, 'app.notes.permissionMissing', {
          permission: CREATE_PERMISSION,
        }),
      });
    }

    const form = await request.formData();
    const title = String(form.get('title') ?? '').trim();
    const body = String(form.get('body') ?? '').trim();
    if (!title) {
      return fail(400, {
        title,
        body,
        error: templateText(i18n, 'app.notes.titleRequired'),
      });
    }

    try {
      const notes = await runtime.getCollection<Note>('Note');
      await notes.create({ title, body });
      return { created: title };
    } catch (error) {
      return fail(500, {
        title,
        body,
        error:
          error instanceof Error
            ? error.message
            : templateText(i18n, 'app.notes.createFailed'),
      });
    }
  },
};
