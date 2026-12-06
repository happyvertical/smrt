import { ObjectRegistry } from '@happyvertical/smrt-core';
import { describe, expect, it } from 'vitest';
import '../index.js';
import { messageCatalog } from './catalog.js';
import { fieldSpanishMessages } from './field-catalog.es.js';
import { fieldEnglishMessages } from './field-messages.js';

describe('concrete field policy presentation defaults', () => {
  it('ships exact Spanish captions and resolves every key to a real public registry field', async () => {
    expect(Object.keys(fieldSpanishMessages)).toEqual(
      Object.keys(fieldEnglishMessages),
    );
    const cache = new Map<
      string,
      Awaited<ReturnType<typeof ObjectRegistry.getAllFields>>
    >();
    for (const [key, source] of Object.entries(fieldEnglishMessages)) {
      expect(fieldSpanishMessages[key]?.trim()).toBeTruthy();
      const match =
        /^([a-z_]+)\.fields\.([^.]+)\.([^.]+)\.(label|description)$/.exec(key);
      if (!match) throw new Error(`Invalid identity: ${key}`);
      const objectRef = '@happyvertical/smrt-comments:' + match[2];
      let fields = cache.get(objectRef);
      if (!fields) {
        fields = await ObjectRegistry.getAllFields(objectRef);
        cache.set(objectRef, fields);
      }
      const field = fields.get(match[3]);
      if (!field) throw new Error(`Unknown field: ${objectRef}.${match[3]}`);
      if (match[4] === 'description') {
        expect(field.description).toBe(source);
        expect(field.descriptionKey).toBe(key);
      }
    }
  });
});

it('publishes qualified captions for the direct parent and original request digest', () => {
  for (const [field, english, spanish] of [
    ['parentCommentId', 'Parent comment ID', 'ID del comentario padre'],
    ['requestDigest', 'Request digest', 'Huella de la solicitud'],
  ]) {
    const key = `comments.fields.Comment.${field}.label`;
    expect(
      messageCatalog.messages.filter((message) => message.key === key),
    ).toEqual([
      {
        packageName: '@happyvertical/smrt-comments',
        key,
        locale: 'en',
        template: english,
      },
      {
        packageName: '@happyvertical/smrt-comments',
        key,
        locale: 'es',
        template: spanish,
      },
    ]);
  }
});
