/**
 * Unit coverage for the client i18n core (S13 #1418): the message-default
 * registry, the reactive store's resolution order, and `{var}` interpolation.
 */
import { afterEach, describe, expect, it } from 'vitest';
import {
  clearRegisteredMessages,
  createI18nContext,
  defineMessages,
  getRegisteredDefault,
} from '../index.js';

afterEach(() => {
  clearRegisteredMessages();
});

describe('defineMessages', () => {
  it('registers English defaults and returns a typed key map', () => {
    const M = defineMessages({
      'ui.demo.hello': 'Hello',
      'ui.demo.bye': 'Goodbye',
    });
    expect(M['ui.demo.hello']).toBe('ui.demo.hello');
    expect(getRegisteredDefault('ui.demo.hello')).toBe('Hello');
    expect(getRegisteredDefault('ui.demo.bye')).toBe('Goodbye');
  });

  it('is idempotent for an identical default', () => {
    defineMessages({ 'ui.demo.hello': 'Hello' });
    expect(() => defineMessages({ 'ui.demo.hello': 'Hello' })).not.toThrow();
  });

  it('throws when a key is redefined with a different default', () => {
    defineMessages({ 'ui.demo.hello': 'Hello' });
    expect(() => defineMessages({ 'ui.demo.hello': 'Hi' })).toThrow(
      /already registered/,
    );
  });
});

describe('I18nStore.t resolution order', () => {
  it('falls back to the registered default when no snapshot has the key', () => {
    defineMessages({ 'ui.demo.empty': 'No data available' });
    const store = createI18nContext();
    expect(store.t('ui.demo.empty')).toBe('No data available');
    expect(store.locale).toBe('en');
  });

  it('prefers the snapshot template over the registered default', () => {
    defineMessages({ 'ui.demo.empty': 'No data available' });
    const store = createI18nContext({
      locale: 'fr',
      messages: { 'ui.demo.empty': 'Aucune donnée' },
    });
    expect(store.t('ui.demo.empty')).toBe('Aucune donnée');
    expect(store.locale).toBe('fr');
  });

  it('falls back to the key itself for an unknown message (never blank)', () => {
    const store = createI18nContext();
    expect(store.t('ui.demo.unknown')).toBe('ui.demo.unknown');
  });

  it('reflects a snapshot reassignment (locale switch)', () => {
    defineMessages({ 'ui.demo.empty': 'No data available' });
    const store = createI18nContext();
    expect(store.t('ui.demo.empty')).toBe('No data available');
    store.snapshot = {
      locale: 'es',
      messages: { 'ui.demo.empty': 'Sin datos' },
    };
    expect(store.locale).toBe('es');
    expect(store.t('ui.demo.empty')).toBe('Sin datos');
  });
});

describe('interpolation', () => {
  it('substitutes {var} placeholders from the snapshot template', () => {
    const store = createI18nContext({
      locale: 'en',
      messages: { 'ui.demo.range': 'Showing {count} of {total}' },
    });
    expect(store.t('ui.demo.range', { count: 3, total: 9 })).toBe(
      'Showing 3 of 9',
    );
  });

  it('collapses missing variables to empty strings', () => {
    defineMessages({ 'ui.demo.greet': 'Hi {name}{title}' });
    const store = createI18nContext();
    expect(store.t('ui.demo.greet', { name: 'Ada' })).toBe('Hi Ada');
  });
});

describe('scoped inherited contexts', () => {
  it('follows parent switches, isolates explicit overrides, then restores inheritance', () => {
    defineMessages({
      'ui.demo.hello': 'Hello {name}',
      'ui.demo.default': 'Default',
    });
    const parent = createI18nContext({
      locale: 'es',
      messages: { 'ui.demo.hello': 'Hola {name}' },
    });
    const child = createI18nContext(undefined, parent);
    expect(child.locale).toBe('es');
    expect(child.t('ui.demo.hello', { name: 'Ada' })).toBe('Hola Ada');
    parent.snapshot = {
      locale: 'fr',
      messages: { 'ui.demo.hello': 'Bonjour {name}' },
    };
    expect(child.locale).toBe('fr');
    expect(child.t('ui.demo.hello', { name: 'Ada' })).toBe('Bonjour Ada');
    child.snapshot = {
      locale: 'de',
      messages: { 'ui.demo.hello': 'Hallo {name}' },
    };
    expect(child.locale).toBe('de');
    expect(parent.locale).toBe('fr');
    expect(parent.t('ui.demo.hello', { name: 'Ada' })).toBe('Bonjour Ada');
    expect(child.t('ui.demo.default')).toBe('Default');
    parent.snapshot = {
      locale: 'es',
      messages: { 'ui.demo.hello': 'Hola {name}' },
    };
    expect(child.t('ui.demo.hello', { name: 'Ada' })).toBe('Hallo Ada');
    child.snapshot = undefined;
    expect(child.locale).toBe('es');
    expect(child.t('ui.demo.hello', { name: 'Ada' })).toBe('Hola Ada');
  });

  it('keeps root resets and unrelated request parents isolated', () => {
    defineMessages({ 'ui.demo.hello': 'Hello' });
    const root = createI18nContext({
      locale: 'es',
      messages: { 'ui.demo.hello': 'Hola' },
    });
    const other = createI18nContext({
      locale: 'de',
      messages: { 'ui.demo.hello': 'Hallo' },
    });
    const child = createI18nContext(undefined, other);
    root.snapshot = undefined;
    expect(root.locale).toBe('en');
    expect(root.t('ui.demo.hello')).toBe('Hello');
    expect(child.locale).toBe('de');
    expect(child.t('ui.demo.hello')).toBe('Hallo');
  });
});

describe('untrusted message lookup', () => {
  it('ignores inherited and non-string dictionary values without hiding unknown keys', () => {
    const messages = Object.assign(
      Object.create({ inherited: 'Prototype value' }),
      {
        object: { invalid: true },
        known: '<img src=x onerror=alert(1)>',
      },
    );
    const store = createI18nContext({ locale: 'es', messages });
    const inherited = createI18nContext(undefined, store);
    for (const key of [
      '__proto__',
      'constructor',
      'toString',
      'inherited',
      'object',
      'unknown',
    ]) {
      expect(store.t(key), key).toBe(key);
      expect(inherited.t(key), key).toBe(key);
    }
    expect(store.t('known')).toBe('<img src=x onerror=alert(1)>');
  });
  it('accepts explicit own prototype-like keys and registered fallbacks', () => {
    defineMessages({ object: 'Registered default' });
    const store = createI18nContext({
      locale: 'es',
      messages: JSON.parse(
        '{"__proto__":"Texto propio","constructor":"Constructor propio","object":null}',
      ),
    });
    expect(store.t('__proto__')).toBe('Texto propio');
    expect(store.t('constructor')).toBe('Constructor propio');
    expect(store.t('object')).toBe('Registered default');
  });
});

it('reports exact own-string and inherited availability while isolating explicit children', () => {
  defineMessages({ 'app.default': 'Default' });
  const parent = createI18nContext({
    locale: 'es',
    messages: JSON.parse(
      '{"app.parent":"Padre","__proto__":"Propio","object":{}}',
    ),
  });
  const child = createI18nContext(undefined, parent);
  expect(Reflect.apply(child.hasMessage, child, [123])).toBe(false);
  let coerced = false;
  expect(
    Reflect.apply(child.hasMessage, child, [
      {
        toString() {
          coerced = true;
          return 'app.parent';
        },
      },
    ]),
  ).toBe(false);
  expect(coerced).toBe(false);
  expect(child.hasMessage('app.parent')).toBe(true);
  expect(child.hasMessage('__proto__')).toBe(true);
  expect(child.hasMessage('app.default')).toBe(true);
  expect(child.hasMessage('constructor')).toBe(false);
  expect(child.hasMessage('object')).toBe(false);
  expect(child.hasMessage('unknown')).toBe(false);
  child.snapshot = { locale: 'en', messages: { 'app.child': 'Child' } };
  expect(child.hasMessage('app.child')).toBe(true);
  expect(child.hasMessage('app.parent')).toBe(false);
  expect(child.hasMessage('__proto__')).toBe(false);
  expect(parent.hasMessage('app.parent')).toBe(true);
  child.snapshot = undefined;
  expect(child.hasMessage('app.parent')).toBe(true);
});
