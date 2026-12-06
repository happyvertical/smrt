// @vitest-environment jsdom
import { render, screen, userEvent } from '@happyvertical/smrt-vitest/svelte';
import { flushSync, mount, unmount } from 'svelte';
import { expect, it } from 'vitest';
import { messageCatalog } from '../i18n/catalog.js';
import Harness from './__tests__/people-locale-harness.svelte';
import {
  RecordComments,
  RecordCommentsPlayground,
  recordCommentsDemo,
} from './index.js';

it('renders exported fixtures, posts locally and resets without mutating the seed', async () => {
  const preview = render(RecordCommentsPlayground);
  expect(screen.getByText(recordCommentsDemo[0].body)).toBeTruthy();
  await userEvent.type(screen.getByLabelText('Add a comment'), 'Preview only');
  await userEvent.click(screen.getByRole('button', { name: 'Post comment' }));
  expect(screen.getByText('Preview only')).toBeTruthy();
  expect(recordCommentsDemo).toHaveLength(2);
  preview.unmount();
  render(RecordCommentsPlayground);
  expect(screen.queryByText('Preview only')).toBeNull();
  expect(screen.getByText(recordCommentsDemo[0].body)).toBeTruthy();
});

it('localizes only the preview-owned posting author across locale changes', async () => {
  function snapshot(locale: 'en' | 'es') {
    return {
      locale,
      messages: Object.fromEntries(
        messageCatalog.messages
          .filter((message) => message.locale === locale)
          .map(({ key, template }) => [key, template]),
      ),
    };
  }
  const preview = document.createElement('div');
  const host = document.createElement('div');
  document.body.append(preview, host);
  const demo = mount(Harness, {
    target: preview,
    props: {
      panel: RecordCommentsPlayground,
      snapshot: snapshot('es'),
    },
  });
  const authored = mount(Harness, {
    target: host,
    props: {
      panel: RecordComments,
      panelProps: {
        contextKey: 'host:record',
        comments: [
          {
            id: 'host-comment',
            authorLabel: 'You',
            body: 'Host body',
            createdAtLabel: 'Historical label',
          },
        ],
      },
      snapshot: snapshot('es'),
    },
  });
  function assertPreviewRow(
    row: Element | undefined,
    author: string,
    body: string,
  ) {
    expect(row?.querySelector('strong')?.textContent).toBe(author);
    expect(row?.querySelector('p')?.textContent).toBe(body);
  }
  try {
    flushSync();
    const body = 'Preview body / Cuerpo de prueba';
    await userEvent.type(screen.getByLabelText('Añadir un comentario'), body);
    await userEvent.click(
      screen.getByRole('button', { name: 'Publicar comentario' }),
    );
    const rows = () => [...preview.querySelectorAll('[data-smrt-part="row"]')];
    const newRow = rows()[2];
    for (const [locale, label] of [
      ['es', 'Tú'],
      ['en', 'You'],
      ['es', 'Tú'],
    ] as const) {
      demo.switchLocale(snapshot(locale));
      authored.switchLocale(snapshot(locale));
      flushSync();
      expect(rows()).toHaveLength(3);
      expect(rows()[2]).toBe(newRow);
      assertPreviewRow(rows()[2], label, body);
      for (const [index, seed] of recordCommentsDemo.entries()) {
        assertPreviewRow(rows()[index], seed.authorLabel, seed.body);
      }
      const hostRow = host.querySelector('[data-smrt-part="row"]');
      expect(hostRow?.querySelector('strong')?.textContent).toBe('You');
      expect(hostRow?.querySelector('p')?.textContent).toBe('Host body');
      expect(hostRow?.querySelector('small')?.textContent).toBe(
        'Historical label',
      );
    }
  } finally {
    await unmount(demo);
    await unmount(authored);
    preview.remove();
    host.remove();
  }
});
