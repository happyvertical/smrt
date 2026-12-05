import type { Cookbook } from '@happyvertical/smrt-types';
import { createDefinitionFetchers } from '@happyvertical/smrt-web';
import { cleanup, render, screen, waitFor } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { messageCatalog } from '../../../i18n/catalog.js';
import { createCollectionImportExport } from '../../import-export/collection-adapter.js';
import { parseTable } from '../../import-export/csv.js';
import type { ExportFile, ImportRunResult } from '../../import-export/types.js';
import Harness from './import-export-harness.svelte';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
beforeAll(() => {
  if (typeof Blob.prototype.text !== 'function')
    Blob.prototype.text = function (this: Blob) {
      return new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsText(this);
      });
    };
});
const definition = {
  objectRef: '@host/app:Item',
  className: 'Item',
  name: 'items',
  endpoint: '/items',
  fields: { name: { type: 'text' as const, required: true } },
};
const cookbook: Cookbook = {
  $schema: 'https://happyvertical.com/schemas/smrt/cookbook/v1.json',
  version: 1,
  recipes: [],
  features: [],
  policies: [],
};
const requestId = 'a94aca10-d898-4dc6-beb8-973a5f632655';
const publicMessage = 'Mensaje literal del usuario';
for (const locale of ['en', 'es'])
  for (const mode of ['export', 'import'] as const)
    for (const failure of [
      '500',
      'unexpected-shape',
      'typed-422',
      'custom-literal',
    ] as const) {
      it(`presents ${locale} ${mode} public collection failures by typed provenance: ${failure}`, async () => {
        vi.stubGlobal('matchMedia', () => ({
          matches: false,
          addEventListener() {},
          removeEventListener() {},
        }));
        const calls: {
          url: string;
          method?: string;
          body?: BodyInit | null;
        }[] = [];
        const fetchFn: typeof fetch = async (input, init) => {
          calls.push({
            url: String(input),
            method: init?.method,
            body: init?.body,
          });
          if (failure === 'custom-literal') throw new Error('Unknown item');
          return new Response(
            JSON.stringify(
              failure === '500'
                ? {
                    error: {
                      code: 'private_code',
                      message: 'SERVER_PRIVATE_FIXTURE',
                    },
                    requestId,
                  }
                : failure === 'typed-422'
                  ? { error: { code: 'invalid_input', message: publicMessage } }
                  : 'not-an-item',
            ),
            {
              status:
                failure === '500' ? 500 : failure === 'typed-422' ? 422 : 200,
            },
          );
        };
        const adapter = createCollectionImportExport({
          definition,
          fetchers: createDefinitionFetchers(
            { name: 'items', endpoint: '/items' },
            '/api/v1',
            fetchFn,
          ),
        });
        const messages: Record<string, string> = Object.fromEntries(
          messageCatalog.messages
            .filter((message) => message.locale === locale)
            .map((message) => [message.key, message.template]),
        );
        const files: ExportFile[] = [];
        const onimported = vi.fn<(result: ImportRunResult) => void>();
        const view = render(Harness, {
          catalog: { models: [], recipes: [] },
          cookbook,
          snapshot: { locale, messages },
          io: {
            ...adapter,
            definition,
            mode,
            ondownload: (file: ExportFile) => files.push(file),
            onimported,
          },
        });
        const reason =
          failure === '500'
            ? locale === 'es'
              ? `La solicitud falló. Referencia: ${requestId}.`
              : `The request failed. Reference: ${requestId}.`
            : failure === 'unexpected-shape'
              ? locale === 'es'
                ? 'La solicitud falló. Inténtalo de nuevo.'
                : 'The request failed. Please try again.'
              : failure === 'typed-422'
                ? publicMessage
                : 'Unknown item';
        if (mode === 'export') {
          await userEvent.click(
            screen.getByRole('button', {
              name: messages['ui.importExport.export.run'].replace(
                '{count}',
                '2',
              ),
            }),
          );
          await waitFor(() =>
            expect(screen.getByRole('alert').textContent?.trim()).toBe(
              messages['ui.importExport.export.failed'].replace(
                '{reason}',
                reason,
              ),
            ),
          );
          expect(files).toHaveLength(0);
        } else {
          const input =
            view.container.querySelector<HTMLInputElement>(
              'input[type="file"]',
            );
          if (!input) throw new Error('Expected public file picker');
          await userEvent.upload(
            input,
            new File(['name\nFixture value\n'], 'rows.csv', {
              type: 'text/csv',
            }),
          );
          await userEvent.click(
            await screen.findByRole('button', {
              name: messages['ui.importExport.run.import'].replace(
                '{count}',
                '1',
              ),
            }),
          );
          await screen.findByText(
            messages['ui.importExport.run.failed'].replace('{count}', '1'),
          );
          expect(view.container.textContent).not.toContain('[smrt-web]');
          await userEvent.click(
            screen.getByRole('button', {
              name: messages['ui.importExport.run.report'],
            }),
          );
          expect(files).toHaveLength(1);
          const report = parseTable(files[0].content);
          expect(report.headers).toEqual([
            'line',
            'column',
            'field',
            'value',
            'problem',
          ]);
          expect(report.rows[0]).toEqual([
            '2',
            '',
            '',
            '',
            `${messages['ui.importExport.issue.import-failed']} (${reason})`,
          ]);
          expect(onimported).toHaveBeenCalledOnce();
          expect(onimported.mock.calls[0][0].created).toBe(0);
          expect(onimported.mock.calls[0][0].failed[0].code).toBe(
            'import-failed',
          );
          expect(calls[0].body).toBe(JSON.stringify({ name: 'Fixture value' }));
          expect(calls[0].method).toBe('POST');
        }
        expect(calls[0].url).toContain('/api/v1/items');
        expect(view.container.textContent).not.toContain(
          'SERVER_PRIVATE_FIXTURE',
        );
        expect(view.container.textContent).not.toContain('[smrt-web]');
        for (const file of files) {
          expect(file.content).not.toContain('SERVER_PRIVATE_FIXTURE');
          expect(file.content).not.toContain('[smrt-web]');
        }
      });
    }
