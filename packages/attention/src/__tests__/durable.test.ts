import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DURABLE_ATTENTION_ACTION_PREFIX,
  DURABLE_ATTENTION_MAX_FEED_BYTES,
  DURABLE_ATTENTION_MAX_ITEMS,
  DURABLE_ATTENTION_RESOURCE_PATH,
  DURABLE_ATTENTION_SCOPE,
  durableAttentionActionHref,
  externalProjectRefSchema,
  isDurableAttentionId,
  isDurableAttentionSourceId,
  parseDurableAttentionActionHref,
  parseDurableAttentionFeed,
  parseExternalProjectRef,
} from '../index.js';

const origin = 'https://product.example';
const config = { origin };
const projectlessConfig = { origin, allowProjectless: true };
const coordinates = {
  companyId: 'Company_1',
  projectId: 'project~1',
  id: '42',
};
const href = `${origin}/app/attention/open/Company_1/project~1/42`;
const authority = {
  subject: 'person.1',
  grantId: 'grant-1',
  expiresAt: '2028-02-29T12:00:00.000Z',
};
const company = { id: coordinates.companyId, name: 'Native company' };
const row = {
  sourceId: 'native.source_1',
  id: coordinates.id,
  projectId: coordinates.projectId,
  projectName: 'Native project',
  title: 'Review request',
  href,
};
const feed = { authority, company, items: [row] };

const projectlessCoordinates = { companyId: company.id, id: 'standalone-42' };
const projectlessHref = `${origin}/app/attention/open/${company.id}/standalone-42`;
const projectless = {
  sourceId: row.sourceId,
  id: projectlessCoordinates.id,
  title: row.title,
  href: projectlessHref,
};
const externalProjectRef = {
  product: 'consumer-app',
  tenantId: 'different-tenant',
  projectId: 'different-project',
  projectTypeKey: 'future-type',
};
const metadata = {
  externalProjectRef,
  kind: 'project-question',
  raisedAt: '2028-02-28T07:08:09.000Z',
  dueAt: '2028-02-29T08:09:10.123Z',
  urgency: 'high',
};

describe('durable attention action links', () => {
  it('publishes the v2 resource, scope and default action route', () => {
    expect(DURABLE_ATTENTION_RESOURCE_PATH).toBe('/api/attention/v2');
    expect(DURABLE_ATTENTION_SCOPE).toBe('attention.read');
    expect(DEFAULT_DURABLE_ATTENTION_ACTION_PREFIX).toBe('/app/attention/open');
    expect(durableAttentionActionHref(config, coordinates)).toBe(href);
    expect(parseDurableAttentionActionHref(href, config)).toEqual(coordinates);
  });

  it('distinguishes projectless actions from project actions by path length', () => {
    expect(durableAttentionActionHref(config, projectlessCoordinates)).toBe(
      projectlessHref,
    );
    expect(
      parseDurableAttentionActionHref(projectlessHref, projectlessConfig),
    ).toStrictEqual(projectlessCoordinates);
    expect(parseDurableAttentionActionHref(projectlessHref, config)).toBeNull();
    expect(
      parseDurableAttentionActionHref(projectlessHref, {
        ...config,
        allowProjectless: false,
      }),
    ).toBeNull();
    expect(
      parseDurableAttentionActionHref(`${projectlessHref}/42`, config),
    ).toStrictEqual({
      companyId: company.id,
      projectId: projectless.id,
      id: '42',
    });
    expect(
      durableAttentionActionHref(config, {
        ...projectlessCoordinates,
        projectId: '',
      }),
    ).toBeNull();
  });

  it.each([
    (link: string) => `${link}?next=https://other.example`,
    (link: string) => `${link}#fragment`,
    (link: string) => `${link}/`,
    (link: string) => link.replace('standalone-42', '..'),
    (link: string) => link.replace('standalone-42', '%2e%2e'),
    (link: string) => link.replace('standalone-42', 'id%2fother'),
    (link: string) => link.replace('standalone-42', 'id\\other'),
    (link: string) => link.replace('standalone-42', 'id\n'),
    (link: string) =>
      link.replace('product.example', 'product.example@other.example'),
  ])('rejects unsafe projectless action URLs', (mutate) => {
    expect(
      parseDurableAttentionActionHref(
        mutate(projectlessHref),
        projectlessConfig,
      ),
    ).toBeNull();
  });

  it('uses an explicitly configured prefix and canonical origin with a port', () => {
    const custom = {
      origin: 'https://product.example:8081',
      actionPathPrefix: '/attention/items',
    };
    const customHref =
      'https://product.example:8081/attention/items/Company_1/project~1/42';
    expect(durableAttentionActionHref(custom, coordinates)).toBe(customHref);
    expect(parseDurableAttentionActionHref(customHref, custom)).toEqual(
      coordinates,
    );
    expect(parseDurableAttentionActionHref(customHref, config)).toBeNull();
    const customFeed = { ...feed, items: [{ ...row, href: customHref }] };
    expect(parseDurableAttentionFeed(customFeed, custom)).toEqual(customFeed);
    expect(() => parseDurableAttentionFeed(customFeed, config)).toThrow(
      TypeError,
    );
  });

  it.each([
    href.replace('https:', 'http:'),
    href.replace('product.example', 'other.example'),
    href.replace('product.example', 'PRODUCT.EXAMPLE'),
    href.replace('product.example', 'product.example:443'),
    href.replace('product.example', 'name@product.example'),
    href.slice(origin.length),
    href.replace('/open/', '/open-other/'),
    href.replace('/open/', '/open//'),
    href.replace('/open/', '/open/../open/'),
    href.replace('project~1', 'project%7E1'),
    href.replace('project~1', 'project%2F1'),
    href.replace('project~1', 'project\\1'),
    `${href}/`,
    `${href}/extra`,
    `${href}?`,
    `${href}#`,
    `${href}\n`,
  ])('rejects a noncanonical href %j', (invalidHref) => {
    expect(parseDurableAttentionActionHref(invalidHref, config)).toBeNull();
    expect(() =>
      parseDurableAttentionFeed(
        { ...feed, items: [{ ...row, href: invalidHref }] },
        config,
      ),
    ).toThrow('Invalid durable attention feed');
  });

  it.each([
    { origin: 'http://product.example' },
    { origin: 'https://product.example/' },
    { origin: 'https://product.example:443' },
    { origin: 'https://user@product.example' },
    { origin, actionPathPrefix: 'app/open' },
    { origin, actionPathPrefix: '/app/open/' },
    { origin, actionPathPrefix: '/app//open' },
    { origin, actionPathPrefix: '/app/../open' },
    { origin, actionPathPrefix: '/app/o%70en' },
  ])('rejects invalid action configuration %j', (badConfig) => {
    expect(durableAttentionActionHref(badConfig, coordinates)).toBeNull();
    expect(parseDurableAttentionActionHref(href, badConfig)).toBeNull();
    expect(() => parseDurableAttentionFeed(feed, badConfig)).toThrow(TypeError);
  });

  it('bounds the opaque native id and stable source id alphabets', () => {
    expect(isDurableAttentionId('A'.repeat(128))).toBe(true);
    for (const id of ['', '.', '..', 'a/b', ' a', 'a\n', 'a'.repeat(129)]) {
      expect(isDurableAttentionId(id)).toBe(false);
      expect(
        durableAttentionActionHref(config, { ...coordinates, id }),
      ).toBeNull();
    }
    expect(isDurableAttentionSourceId('a'.repeat(64))).toBe(true);
    for (const id of ['', 'Native', 'a/b', 'a~b', 'a\n', 'a'.repeat(65)]) {
      expect(isDurableAttentionSourceId(id)).toBe(false);
    }
  });
});

describe('durable attention feed', () => {
  it('returns a copy and preserves order and source/project-local identities', () => {
    const input = {
      ...feed,
      items: [
        row,
        {
          ...row,
          projectId: 'another-project',
          href: href.replace(coordinates.projectId, 'another-project'),
        },
        {
          ...row,
          sourceId: 'another-source',
          projectId: 'third-project',
          href: href.replace(coordinates.projectId, 'third-project'),
        },
      ],
    };
    const parsed = parseDurableAttentionFeed(input, config);
    expect(parsed).toEqual(input);
    expect(parsed.authority).not.toBe(input.authority);
    expect(parsed.company).not.toBe(input.company);
    expect(parsed.items[0]).not.toBe(input.items[0]);
    expect(
      parseDurableAttentionFeed({ ...feed, items: [] }, config).items,
    ).toEqual([]);
  });

  it('copies valid correlation metadata without changing local coordinates', () => {
    const input = { ...feed, items: [row, { ...projectless, ...metadata }] };
    const parsed = parseDurableAttentionFeed(input, config);
    expect(parsed).toStrictEqual(input);
    expect(parsed.items[1].externalProjectRef).not.toBe(externalProjectRef);
    expect(
      parseDurableAttentionActionHref(parsed.items[1].href, projectlessConfig),
    ).toStrictEqual(projectlessCoordinates);
  });

  it.each([
    { ...projectless, projectId: 'only-id' },
    { ...projectless, projectName: 'Name without an ID' },
    { ...projectless, projectId: null, projectName: null },
    { ...projectless, href },
    {
      ...projectless,
      href: projectlessHref.replace(company.id, externalProjectRef.tenantId),
    },
    { ...projectless, kind: 'Invalid Kind' },
    { ...projectless, kind: 'a'.repeat(65) },
    { ...projectless, raisedAt: '2028-02-29T12:00:00Z' },
    { ...projectless, dueAt: '2027-02-29T12:00:00.000Z' },
    { ...projectless, urgency: 'urgent' },
    { ...projectless, externalProjectRef: null },
    {
      ...projectless,
      externalProjectRef: { ...externalProjectRef, projectType: 'legacy-name' },
    },
  ])('fails closed when an extended item is malformed', (item) => {
    expect(() =>
      parseDurableAttentionFeed({ ...feed, items: [row, item] }, config),
    ).toThrow(TypeError);
  });

  it('rejects a repeated projectless action across registered sources', () => {
    expect(() =>
      parseDurableAttentionFeed(
        {
          ...feed,
          items: [
            row,
            projectless,
            { ...projectless, sourceId: 'another-source' },
          ],
        },
        config,
      ),
    ).toThrow(TypeError);
  });

  it('accepts exactly the item and display text limits', () => {
    expect(DURABLE_ATTENTION_MAX_FEED_BYTES).toBe(1_048_576);
    expect(DURABLE_ATTENTION_MAX_ITEMS).toBe(500);
    const items = Array.from(
      { length: DURABLE_ATTENTION_MAX_ITEMS },
      (_, index) => {
        const id = `item-${index}`;
        return {
          ...row,
          id,
          href: `${href.slice(0, href.lastIndexOf('/'))}/${id}`,
        };
      },
    );
    expect(
      parseDurableAttentionFeed({ ...feed, items }, config).items,
    ).toHaveLength(DURABLE_ATTENTION_MAX_ITEMS);
    expect(() =>
      parseDurableAttentionFeed({ ...feed, items: [...items, row] }, config),
    ).toThrow(TypeError);
    expect(
      parseDurableAttentionFeed(
        {
          ...feed,
          company: { ...company, name: 'n'.repeat(512) },
          items: [
            { ...row, projectName: 'n'.repeat(512), title: 't'.repeat(1024) },
          ],
        },
        config,
      ).items,
    ).toHaveLength(1);
  });

  it.each([
    '2027-02-29T12:00:00.000Z',
    '2028-02-30T12:00:00.000Z',
    '2028-02-29T24:00:00.000Z',
    '2028-02-29T12:00:00Z',
    '2028-02-29T12:00:00.000+00:00',
    'not a date',
  ])('rejects an invalid or noncanonical expiry %j', (expiresAt) => {
    expect(() =>
      parseDurableAttentionFeed(
        { ...feed, authority: { ...authority, expiresAt } },
        config,
      ),
    ).toThrow(TypeError);
  });

  it('separates validation of the expiry format from authorization', () => {
    const expired = { ...authority, expiresAt: '2000-01-01T00:00:00.000Z' };
    expect(
      parseDurableAttentionFeed({ ...feed, authority: expired }, config)
        .authority,
    ).toEqual(expired);
  });

  it.each([
    ['null input', null],
    ['unknown top-level field', { ...feed, debug: true }],
    [
      'unknown authority field',
      { ...feed, authority: { ...authority, token: 'opaque' } },
    ],
    ['unknown item field', { ...feed, items: [{ ...row, body: 'private' }] }],
    ['missing item field', { ...feed, items: [{ ...row, href: undefined }] }],
    [
      'unknown company field',
      { ...feed, company: { ...company, tenant: company.id } },
    ],
    ['non-array items', { ...feed, items: { 0: row } }],
    ['sparse items', { ...feed, items: Array(1) }],
    [
      'duplicate identity',
      { ...feed, items: [row, { ...row, title: 'Other' }] },
    ],
    [
      'duplicate action URL across sources',
      { ...feed, items: [row, { ...row, sourceId: 'another-source' }] },
    ],
    [
      'invalid subject',
      { ...feed, authority: { ...authority, subject: ' person' } },
    ],
    ['empty grant id', { ...feed, authority: { ...authority, grantId: '' } }],
    ['blank company name', { ...feed, company: { ...company, name: '  ' } }],
    [
      'overlong company name',
      { ...feed, company: { ...company, name: 'n'.repeat(513) } },
    ],
    [
      'overlong project name',
      { ...feed, items: [{ ...row, projectName: 'n'.repeat(513) }] },
    ],
    [
      'overlong title',
      { ...feed, items: [{ ...row, title: 't'.repeat(1025) }] },
    ],
    [
      'wrong company href',
      { ...feed, items: [{ ...row, href: href.replace(company.id, 'other') }] },
    ],
    [
      'wrong project href',
      {
        ...feed,
        items: [{ ...row, href: href.replace(row.projectId, 'other') }],
      },
    ],
    [
      'wrong item href',
      { ...feed, items: [{ ...row, href: href.replace('/42', '/43') }] },
    ],
  ])('rejects %s without returning a partial feed', (_description, input) => {
    expect(() => parseDurableAttentionFeed(input, config)).toThrow(
      'Invalid durable attention feed',
    );
  });
});

describe('external project reference', () => {
  it('accepts opaque bounded coordinates and an optional unknown type key', () => {
    const reference = {
      product: 'p'.repeat(64),
      tenantId: 'T'.repeat(128),
      projectId: 'P.1_~-',
    };
    expect(parseExternalProjectRef(reference)).toStrictEqual(reference);
    expect(parseExternalProjectRef(externalProjectRef)).toStrictEqual(
      externalProjectRef,
    );
    expect(parseExternalProjectRef(externalProjectRef)).not.toBe(
      externalProjectRef,
    );
    expect(externalProjectRefSchema.required).toStrictEqual([
      'product',
      'tenantId',
      'projectId',
    ]);
    expect(externalProjectRefSchema.additionalProperties).toBe(false);
  });

  it.each([
    null,
    [],
    { ...externalProjectRef, product: 'https://other.example' },
    { ...externalProjectRef, tenantId: 'T'.repeat(129) },
    { ...externalProjectRef, projectId: 'project%2fother' },
    { ...externalProjectRef, projectTypeKey: 'P'.repeat(65) },
    { ...externalProjectRef, projectTypeKey: undefined },
    { ...externalProjectRef, projectId: undefined },
    { ...externalProjectRef, secret: true },
  ])('rejects a malformed destination reference', (value) => {
    expect(() => parseExternalProjectRef(value)).toThrow(TypeError);
  });
});
