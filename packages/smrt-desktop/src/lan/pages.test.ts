import { describe, expect, it } from 'vitest';
import { isPhonePage, phonePages } from './pages.js';

const LIST = [
  '/',
  '/approvals',
  '/settings',
  '/m/',
  '/report.html',
  '/api/events',
  '/api/shell/records/',
  '/_app/immutable/',
];

describe('isPhonePage', () => {
  it.each([
    '/',
    '/?lang=es',
    '/__data.json?x-sveltekit-invalidated=01',
    '/approvals',
    '/approvals/__data.json',
    '/approvals/__route.js',
    '/report.html__data.json',
    '/report.html/__data.json',
    '/m/Chore',
    '/m/Chore/__data.json',
    '/m/Chore/new?x=/../setup',
    '/m/Caf%C3%A9/50%25',
    '/m/Chore/',
    '/api/events',
    '/api/shell/records/Chore/1',
    '/_app/immutable/chunks/a-b_c.js',
  ])('serves %s', (target) => {
    expect(isPhonePage(target, LIST)).toBe(true);
  });

  it.each([
    // Not on the list, and neighbours of what is.
    '/m',
    '/m/',
    '/m/__data.json',
    '/mcp',
    '/approvals/x',
    '/approvals/',
    '/approvalsx',
    '/approvals.html__data.json',
    '/settings/backup',
    '/settings/phone-access/__data.json',
    '/api/shell/phone-access/ticket',
    '/api/shell/records',
    '/_app/remote/abc/run',
    '/_app/env.js',
    '/__data.json/x',
    // Case.
    '/Approvals',
    '/M/Chore',
    '/API/events',
    // Dot segments, plain and encoded, once and twice.
    '/m/../setup',
    '/m/..',
    '/m/./Chore',
    '/m/%2e%2e/setup',
    '/m/%2E./setup',
    '/m/%252e%252e/setup',
    '/m/%25252e%25252e/setup',
    '/m/..%2fsetup',
    '/m/..%252fsetup',
    // Separators.
    '//approvals',
    '/m//Chore',
    '/m/Chore//',
    '/m\\Chore',
    '/m/..\\..\\setup',
    '/m/a%5cb',
    '/m/a%2Fb',
    '/m/a%252Fb',
    // Needless encoding of plain characters.
    '/%6d/Chore',
    '/m/%43hore',
    '/approval%73',
    // Control characters, malformed encoding, not a path.
    '/m/a%00b',
    '/m/a%0d%0ab',
    '/m/a%',
    '/m/a%zz',
    '/m/%ff',
    '/m/a b',
    '/m/Café',
    '/m/x#y',
    'approvals',
    'https://desktop.lan/approvals',
    '*',
    '',
    undefined,
  ])('refuses %s', (target) => {
    expect(isPhonePage(target, LIST)).toBe(false);
  });

  it('serves nothing without a list', () => {
    expect(isPhonePage('/', [])).toBe(false);
  });
});

describe('phonePages', () => {
  it('takes plain entries', () => {
    expect(phonePages(LIST)).toEqual(LIST);
  });

  it.each([
    '',
    'approvals',
    '/m//',
    '/m/../x',
    '/m/%2e%2e/',
    '/x?y',
    '/x#y',
    '/x\\y',
    '//',
    // Reach what is never served: named, inside it, or containing it.
    '/setup',
    '/Setup',
    '/setup/',
    '/mcp',
    '/api/',
    '/api/_runtime/',
    '/api/_runtime/owner-link',
    '/_app/',
    '/_app/remote/x',
  ])('refuses the entry %j', (entry) => {
    expect(() => phonePages([entry])).toThrow(TypeError);
  });
});
