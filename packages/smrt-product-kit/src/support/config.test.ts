import { describe, expect, it } from 'vitest';
import { resolveSupportConfig, SUPPORT_ENV } from './config.js';

const full = {
  WORK_SUPPORT_URL: 'https://work.example.test/',
  WORK_SUPPORT_PRODUCT_KEY: 'example-product',
  WORK_SUPPORT_SECRET: 'fake-secret-value',
};

describe('resolveSupportConfig', () => {
  it('is disabled when none of the three variables is set', () => {
    expect(resolveSupportConfig({})).toBeUndefined();
    expect(
      resolveSupportConfig({ WORK_SUPPORT_URL: '  ', WORK_SUPPORT_SECRET: '' }),
    ).toBeUndefined();
  });

  it('reads exactly the three binding variables and nothing else', () => {
    const read: string[] = [];
    const env = new Proxy(full as Record<string, string>, {
      get(target, key) {
        read.push(String(key));
        return target[key as string];
      },
    });
    expect(resolveSupportConfig(env)).toBeDefined();
    expect(new Set(read)).toEqual(new Set(Object.values(SUPPORT_ENV)));
    expect(Object.values(SUPPORT_ENV).sort()).toEqual([
      'WORK_SUPPORT_PRODUCT_KEY',
      'WORK_SUPPORT_SECRET',
      'WORK_SUPPORT_URL',
    ]);
  });

  it('trims, strips trailing slashes and has no product key default', () => {
    expect(resolveSupportConfig(full)).toEqual({
      baseUrl: 'https://work.example.test',
      productKey: 'example-product',
      secret: 'fake-secret-value',
    });
    const { WORK_SUPPORT_PRODUCT_KEY: _omit, ...withoutKey } = full;
    expect(() => resolveSupportConfig(withoutKey)).toThrow(
      /WORK_SUPPORT_PRODUCT_KEY/,
    );
  });

  it('fails closed on a partial configuration without echoing values', () => {
    let message = '';
    try {
      resolveSupportConfig({ WORK_SUPPORT_SECRET: 'fake-secret-value' });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toMatch(/WORK_SUPPORT_URL/);
    expect(message).not.toContain('fake-secret-value');
  });

  it('rejects a URL that is not http or https', () => {
    expect(() =>
      resolveSupportConfig({ ...full, WORK_SUPPORT_URL: 'ftp://work.test' }),
    ).toThrow(/http or https/);
    expect(() =>
      resolveSupportConfig({ ...full, WORK_SUPPORT_URL: 'not a url' }),
    ).toThrow(/Invalid WORK_SUPPORT_URL/);
  });
});
