// @vitest-environment jsdom
import { ObjectRegistry } from '@happyvertical/smrt-core';
import { screen } from '@happyvertical/smrt-vitest/svelte';
import { flushSync, mount, unmount } from 'svelte';
import { expect, it, vi } from 'vitest';
import { messageCatalog as fieldsCatalog } from '../../../fields/src/i18n/catalog.js';
import { resolveFieldPolicyLayers } from '../../../fields/src/policy.js';
import FieldPolicyEditor from '../../../fields/src/svelte/components/FieldPolicyEditor.svelte';
import type { FieldPolicyEditorAdapter } from '../../../fields/src/svelte/field-policy-editor.js';
import type { FieldPolicyEditorState } from '../../../fields/src/types.js';
import { messageCatalog as commentsCatalog } from '../i18n/catalog.js';
import Harness from './__tests__/people-locale-harness.svelte';

it('renders stock Comment captions in an explicitly configured Fields policy editor', async () => {
  const objectRef = '@happyvertical/smrt-comments:Comment';
  expect(ObjectRegistry.getConfig(objectRef)).toMatchObject({
    api: false,
    mcp: false,
    cli: false,
  });
  const definitions = await ObjectRegistry.getAllFields(objectRef);
  const selected = new Map(
    [...definitions].filter(
      ([field]) => field === 'parentCommentId' || field === 'requestDigest',
    ),
  );
  expect(selected.get('parentCommentId')?.type).toBe('foreignKey');
  expect(selected.get('requestDigest')?.type).toBe('text');
  const policy = resolveFieldPolicyLayers(objectRef, selected, []);
  expect(policy.fields.parentCommentId.labelKey).toBe(
    'comments.fields.Comment.parentCommentId.label',
  );
  expect(policy.fields.requestDigest.labelKey).toBe(
    'comments.fields.Comment.requestDigest.label',
  );
  const state: FieldPolicyEditorState = {
    capabilities: { manage: true, personalize: false },
    personalLowerDefaultUsable: {},
    policy,
    rows: { app: [], tenant: [], user: [] },
  };
  const adapter = {
    load: vi.fn(async () => state),
    create: vi.fn(async () => undefined),
    update: vi.fn(async () => undefined),
    delete: vi.fn(async () => undefined),
  } satisfies FieldPolicyEditorAdapter;
  function snapshot(locale: 'en' | 'es') {
    return {
      locale,
      messages: Object.fromEntries(
        [fieldsCatalog, commentsCatalog].flatMap((catalog) =>
          catalog.messages
            .filter((message) => message.locale === locale)
            .map(({ key, template }) => [key, template]),
        ),
      ),
    };
  }
  const target = document.createElement('div');
  document.body.append(target);
  const harness = mount(Harness, {
    target,
    props: {
      panel: FieldPolicyEditor,
      panelProps: {
        adapter,
        state,
        fields: {
          parentCommentId: { type: 'foreignKey' },
          requestDigest: { type: 'text' },
        },
        onclose: () => undefined,
        onmutated: vi.fn(async () => undefined),
      },
      snapshot: snapshot('en'),
    },
  });
  try {
    for (const [locale, parent, digest] of [
      ['en', 'Parent comment ID', 'Request digest'],
      ['es', 'ID del comentario padre', 'Huella de la solicitud'],
      ['en', 'Parent comment ID', 'Request digest'],
    ] as const) {
      harness.switchLocale(snapshot(locale));
      flushSync();
      expect(
        [...document.querySelectorAll('fieldset legend')].map(
          (legend) => legend.textContent,
        ),
      ).toEqual([parent, digest]);
      for (const name of [parent, digest]) {
        const fieldset = screen.getByRole('group', { name });
        expect(fieldset.querySelector('legend')?.textContent).toBe(name);
      }
    }
    for (const callback of Object.values(adapter))
      expect(callback).not.toHaveBeenCalled();
  } finally {
    await unmount(harness);
    target.remove();
  }
});
