// PDF pages with no embedded text, through a real compiled host with a stand-in
// for the Mac's text recognition: recognised pages read like any other, a blank
// or unread page stays "no text".
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { disableTenancy } from '@happyvertical/smrt-tenancy';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import type { PageTextRecognizer } from '../host/page-text-recognition.js';
import { intakeApi, readItem, uploadFile } from './support/intakeRequests.js';
import {
  application,
  compileFixture,
  type Fixture,
} from './support/nativeCookbookApp.js';

let generatedNativeProfile: unknown;
vi.mock('virtual:smrt-cookbook-native-profile', () => ({
  nativeStockProfile: generatedNativeProfile,
}));

let root: string;
let fixtureData: Fixture;
beforeAll(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'smrt-intake-ocr-')));
  fixtureData = await compileFixture(join(root, 'source'), (profile) => {
    generatedNativeProfile = profile;
  });
});
afterAll(async () => {
  disableTenancy();
  await rm(root, { recursive: true, force: true });
});

it('merges recognised pages beside embedded text, leaving blank and unread ones', async () => {
  const recognizePages = vi.fn<PageTextRecognizer>(
    async () =>
      new Map([
        [1, { text: 'Scanned words', cut: true }],
        [3, { text: '' }],
      ]),
  );
  const app = await application(join(root, 'profile'), fixtureData, {
    intake: { recognizePages },
  });
  try {
    const response = await uploadFile(app, {
      pages: ['', 'Typed words', '', ''],
      name: 'scan.pdf',
    });
    const { id } = (await response.json()) as { id: string };
    const view = await vi.waitFor(
      async () => {
        const read = (await (await readItem(app, id)).json()) as {
          state: string;
          pages: Array<{ page: number; text: string }>;
          unsupportedPages: number[];
          errors: string[];
        };
        expect(read.state).toBe('partial');
        return read;
      },
      { timeout: 90_000, interval: 250 },
    );
    expect(recognizePages.mock.calls[0][1]).toEqual([1, 3, 4]);
    expect(view.pages.map((page) => page.page)).toEqual([1, 2]);
    expect(view.pages[0].text).toBe('Scanned words');
    expect(view.pages[1].text).toMatch(/Typed words/);
    expect(view.unsupportedPages).toEqual([3, 4]);
    // Page 1 held more than was read: the owner is told, not left to find out.
    expect(view.errors.sort()).toEqual(['limit', 'unsupported_type']);
    const shown = await intakeApi(app, `/api/intake/items/${id}`);
    expect(await shown.json()).toMatchObject({ reason: 'cut_short' });
  } finally {
    await app.close();
  }
});

it('a fully scanned PDF completes when every page is recognised', async () => {
  const app = await application(join(root, 'profile-all'), fixtureData, {
    intake: {
      recognizePages: async (_bytes, pages) =>
        new Map(pages.map((page) => [page, { text: `Scanned page ${page}` }])),
    },
  });
  try {
    const response = await uploadFile(app, { pages: ['', ''], name: 's.pdf' });
    const { id } = (await response.json()) as { id: string };
    const view = await vi.waitFor(
      async () => {
        const read = (await (await readItem(app, id)).json()) as {
          state: string;
          pages: Array<{ page: number }>;
          unsupportedPages: number[];
        };
        expect(read.state).toBe('completed');
        return read;
      },
      { timeout: 90_000, interval: 250 },
    );
    expect(view.pages.map((page) => page.page)).toEqual([1, 2]);
    expect(view.unsupportedPages).toEqual([]);
  } finally {
    await app.close();
  }
});
