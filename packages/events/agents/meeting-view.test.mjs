import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('../../../', import.meta.url));
let server;
let renderMeeting;
before(async () => {
  server = await createServer({
    configFile: false,
    root: fileURLToPath(new URL('..', import.meta.url)),
    plugins: [svelte({ configFile: false })],
    resolve: {
      alias: [
        {
          find: /^@happyvertical\/smrt-ui\/i18n$/,
          replacement: `${root}packages/smrt-ui/src/i18n/index.ts`,
        },
      ],
    },
    server: { host: '127.0.0.1', port: 0, fs: { allow: [root] } },
  });
  await server.listen();
  ({ renderMeeting } = await server.ssrLoadModule(
    fileURLToPath(new URL('meeting-view-render.ts', import.meta.url)),
  ));
});
after(async () => {
  await server?.close();
});

const hostZones = ['UTC', 'America/Los_Angeles', 'Asia/Tokyo'];
const displayZones = [
  ['UTC', 'America/Edmonton', 'UTC'],
  [undefined, 'America/Edmonton', 'America/Edmonton'],
  ['invalid-zone', 'America/Edmonton', 'America/Edmonton'],
  [undefined, 'invalid-zone', 'UTC'],
];
for (const locale of ['en', 'es']) {
  for (const [description, input, instant] of [
    ['offsetless seconds', '2026-03-18T19:00:00', '2026-03-18T19:00:00Z'],
    ['offsetless minutes', '2026-03-18T19:00', '2026-03-18T19:00:00Z'],
    [
      'offsetless fractional seconds',
      '2026-03-18T19:00:00.123',
      '2026-03-18T19:00:00.123Z',
    ],
    ['Z instant', '2026-03-18T19:00:00Z', '2026-03-18T19:00:00Z'],
    ['offset instant', '2026-03-18T19:00:00-06:00', '2026-03-19T01:00:00Z'],
    ['date only', '2026-03-18', '2026-03-18T00:00:00Z'],
    ['Date instance', new Date('2026-03-18T19:00:00Z'), '2026-03-18T19:00:00Z'],
  ]) {
    test(`${locale}: ${description} renders the same instant across host zones`, () => {
      const originalZone = process.env.TZ;
      try {
        for (const [timeZone, councilZone, displayZone] of displayZones) {
          const meeting = {
            id: 'raw-id',
            slug: 'raw-slug',
            name: 'Raw meeting',
            startDate: input,
            agendaUrl: 'https://example.test/raw-agenda',
            council: {
              id: 'council',
              slug: 'raw',
              name: 'Raw council',
              timezone: councilZone,
            },
          };
          const meetingBefore = JSON.stringify(meeting);
          const date = new Date(instant);
          const expectedDate = date.toLocaleDateString(locale, {
            timeZone: displayZone,
            weekday: 'long',
            year: 'numeric',
            month: 'long',
            day: 'numeric',
          });
          const expectedTime = date.toLocaleTimeString(locale, {
            timeZone: displayZone,
            hour: 'numeric',
            minute: '2-digit',
          });
          const results = hostZones.map((hostZone) => {
            process.env.TZ = hostZone;
            const html = renderMeeting(locale, meeting, timeZone);
            assert(html.includes(expectedDate), `${hostZone}: ${expectedDate}`);
            assert(html.includes(expectedTime), `${hostZone}: ${expectedTime}`);
            assert(html.includes('Raw meeting'));
            assert(html.includes('https://example.test/raw-agenda'));
            return html;
          });
          assert(results.every((html) => html === results[0]));
          assert.equal(JSON.stringify(meeting), meetingBefore);
        }
      } finally {
        if (originalZone === undefined) delete process.env.TZ;
        else process.env.TZ = originalZone;
      }
    });
  }
}
