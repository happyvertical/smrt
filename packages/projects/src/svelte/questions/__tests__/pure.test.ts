import { describe, expect, it } from 'vitest';
import { createAnswerKeys } from '../actions.js';
import { GLB_MAX_ELEMENTS, parseGltfOrGlbBuffer } from '../glb-parser.js';
import { buildReviewDeck, isEditableReviewTarget } from '../review-session.js';
import { safeQuestionHref, safeQuestionMediaUrl } from '../safe-url.js';

describe('question URL checks', () => {
  it('links only in-app paths and https', () => {
    expect(safeQuestionHref('/work/1?x=1')).toBe('/work/1?x=1');
    expect(safeQuestionHref('https://example.test/a')).toBe(
      'https://example.test/a',
    );
    for (const hostile of [
      'javascript:alert(1)',
      ' https://example.test',
      '//evil.test',
      '/\\evil.test',
      'data:text/html,x',
      'http://evil.test',
      'blob:https://host.test/1',
      '',
      null,
    ])
      expect(safeQuestionHref(hostile)).toBeNull();
  });

  it('loads media only from safe URLs', () => {
    const origin = 'http://localhost:3000';
    expect(safeQuestionMediaUrl('/assets/1', origin)).toBe('/assets/1');
    expect(safeQuestionMediaUrl('blob:abc', origin)).toBe('blob:abc');
    expect(safeQuestionMediaUrl(`${origin}/a`, origin)).toBe(`${origin}/a`);
    for (const hostile of [
      'data:image/svg+xml,<svg>',
      'javascript:alert(1)',
      '//evil.test/a.png',
      'http://evil.test/a.png',
      undefined,
    ])
      expect(safeQuestionMediaUrl(hostile, origin)).toBeNull();
  });
});

describe('review deck and answer keys', () => {
  it('separates skipped from resolved', () => {
    const deck = buildReviewDeck(
      [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
      new Set(['a']),
      new Set(['b']),
    );
    expect(deck.active.map((item) => item.id)).toEqual(['c']);
    expect(deck.skipped.map((item) => item.id)).toEqual(['b']);
    expect(
      isEditableReviewTarget({ tagName: 'textarea' } as unknown as EventTarget),
    ).toBe(true);
  });

  it('reuses a key for the same intent only', () => {
    const key = createAnswerKeys();
    const command = { questionId: 'q', expectedRevision: 1, answer: 'yes' };
    expect(key(command)).toBe(key({ ...command }));
    expect(key({ ...command, answer: 'no' })).not.toBe(key(command));
  });
});

/** A one-triangle GLB, optionally lying about its vertex count. */
function glb(count = 3): ArrayBuffer {
  const bin = new Uint8Array(
    new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer,
  );
  let json = JSON.stringify({
    accessors: [{ bufferView: 0, componentType: 5126, count, type: 'VEC3' }],
    bufferViews: [{ buffer: 0, byteLength: bin.length }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
  });
  json = json.padEnd(Math.ceil(json.length / 4) * 4, ' ');
  const total = 12 + 8 + json.length + 8 + bin.length;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, total, true);
  view.setUint32(12, json.length, true);
  view.setUint32(16, 0x4e4f534a, true);
  out.set(new TextEncoder().encode(json), 20);
  view.setUint32(20 + json.length, bin.length, true);
  view.setUint32(24 + json.length, 0x004e4942, true);
  out.set(bin, 28 + json.length);
  return out.buffer;
}

describe('glTF preview parser', () => {
  it('reads a triangle', () => {
    expect(parseGltfOrGlbBuffer(glb()).triangleCount).toBe(1);
  });

  it('refuses oversized, truncated and external models', () => {
    expect(() => parseGltfOrGlbBuffer(glb(GLB_MAX_ELEMENTS))).toThrow(
      /too large/,
    );
    expect(() => parseGltfOrGlbBuffer(glb(9))).toThrow();
    expect(() => parseGltfOrGlbBuffer(glb().slice(0, 16))).toThrow();
    const external = JSON.stringify({
      buffers: [{ uri: 'https://evil.test/a.bin' }],
    });
    expect(() =>
      parseGltfOrGlbBuffer(new TextEncoder().encode(external).buffer),
    ).toThrow(/self-contained/);
  });
});
