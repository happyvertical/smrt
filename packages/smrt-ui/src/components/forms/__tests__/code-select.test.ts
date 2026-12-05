import { fireEvent, render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';
import { describe, expect, it } from 'vitest';
import { getRegisteredDefault } from '../../../i18n/registry.js';
import {
  subdivisionKeys,
  subdivisionSpanish,
} from '../../../i18n/subdivision-captions.js';
import CountrySelect from '../CountrySelect.svelte';
import CurrencySelect from '../CurrencySelect.svelte';
import { countryOptions, provinceOptions } from '../code-select-options.js';
import ProvinceSelect from '../ProvinceSelect.svelte';
import Fixture from './code-select.fixture.svelte';

const data = () => new FormData(document.querySelector('form')!);
const provinceSelect = () => screen.getByLabelText<HTMLSelectElement>('Code');
const englishSnapshot = { locale: 'en', messages: {} };
const spanishSnapshot = { locale: 'es', messages: subdivisionSpanish };
const optionPairs = () =>
  Array.from(provinceSelect().options)
    .filter(({ value }) => value !== '')
    .map(({ value, textContent }) => [value, textContent]);

const stockRegions = [
  {
    country: 'CA',
    selected: 'BC',
    spanish: 'Columbia Británica',
    codes: 'AB BC MB NB NL NS NT NU ON PE QC SK YT',
  },
  {
    country: 'US',
    selected: 'NY',
    spanish: 'Nueva York',
    codes:
      'AK AL AR AS AZ CA CO CT DC DE FL GA GU HI IA ID IL IN KS KY LA MA MD ME MI MN MO MP MS MT NC ND NE NH NJ NM NV NY OH OK OR PA PR RI SC SD TN TX UM UT VA VI VT WA WI WV WY',
  },
] as const;

describe('code selectors native form contract', () => {
  it.each([
    'currency',
    'country',
    'province',
  ] as const)('%s keeps blank required and binds user choices', async (kind) => {
    render(Fixture, { kind });
    const select = screen.getByLabelText('Code') as HTMLSelectElement;
    expect(select.value).toBe('');
    expect(select.checkValidity()).toBe(false);
    expect(data().get('code')).toBe('');
    const next = select.options[1].value;
    await fireEvent.change(select, { target: { value: next } });
    expect(screen.getByLabelText('Bound value').textContent).toBe(next);
    expect(data().get('code')).toBe(next);
    expect(select.checkValidity()).toBe(true);
    document.querySelector('form')!.reset();
    await tick();
    expect(select.value).toBe('');
  });
  it.each([
    'currency',
    'country',
    'province',
  ] as const)('%s retains exact unknown data and option changes', async (kind) => {
    const { rerender } = render(Fixture, { kind, initial: '  unknown raw  ' });
    expect(data().get('code')).toBe('  unknown raw  ');
    await rerender({
      kind,
      initial: '  unknown raw  ',
      options: [{ value: 'new' }],
    });
    expect(screen.getByLabelText('Bound value').textContent).toBe(
      '  unknown raw  ',
    );
    expect(data().get('code')).toBe('  unknown raw  ');
  });
  it('readonly submits exactly once to an external form, disabled and disabled fieldsets omit', async () => {
    const { rerender } = render(Fixture, { initial: 'RAW', readOnly: true });
    expect(screen.getByLabelText('Code')).toBeDisabled();
    expect(data().getAll('code')).toEqual(['RAW']);
    await rerender({ initial: 'RAW', readOnly: true, disabled: true });
    expect(data().has('code')).toBe(false);
    await rerender({ initial: 'RAW', readOnly: true, fieldsetDisabled: true });
    expect(data().has('code')).toBe(false);
  });
  it('preserves native disabled-option omission', () => {
    render(Fixture, {
      initial: 'CAD',
      options: [{ value: 'CAD', disabled: true }],
    });
    expect((screen.getByLabelText('Code') as HTMLSelectElement).value).toBe(
      'CAD',
    );
    expect(
      (screen.getByLabelText('Code') as HTMLSelectElement).selectedOptions[0]
        .disabled,
    ).toBe(true);
    // Native omission is verified in Chromium: jsdom includes disabled options.
  });
  it('country changes preserve province and unsupported countries allow free text', async () => {
    const { rerender } = render(Fixture, { kind: 'province', initial: 'ON' });
    await rerender({ kind: 'province', initial: 'ON', country: 'US' });
    expect(data().get('code')).toBe('ON');
    await rerender({ kind: 'province', initial: 'ON', country: 'GB' });
    const input = screen.getByLabelText('Code');
    expect(input.tagName).toBe('INPUT');
    await fireEvent.input(input, { target: { value: 'Greater London' } });
    expect(data().get('code')).toBe('Greater London');
    await rerender({
      kind: 'province',
      initial: 'ON',
      country: 'GB',
      options: [],
    });
    expect(screen.getByLabelText('Code').tagName).toBe('SELECT');
    expect(data().get('code')).toBe('Greater London');
  });
  it.each(
    stockRegions,
  )('reactively localizes every $country subdivision while submitting the same code', async ({
    country,
    selected,
    spanish,
    codes,
  }) => {
    const base = { kind: 'province' as const, country, initial: selected };
    const { rerender } = render(Fixture, {
      ...base,
      snapshot: englishSnapshot,
    });
    const expected = codes
      .split(' ')
      .map((code) => [
        code,
        subdivisionKeys[
          `ui.province_select.${country.toLowerCase()}_${code.toLowerCase()}` as keyof typeof subdivisionKeys
        ],
      ]);
    expect(optionPairs()).toEqual(
      expected.map(([value, key]) => [value, getRegisteredDefault(key)]),
    );
    expect(data().get('code')).toBe(selected);

    await rerender({ ...base, snapshot: spanishSnapshot });
    expect(provinceSelect().selectedOptions[0].textContent).toBe(spanish);
    expect(optionPairs()).toEqual(
      expected.map(([value, key]) => [
        value,
        subdivisionSpanish[key as keyof typeof subdivisionSpanish],
      ]),
    );
    expect(data().get('code')).toBe(selected);

    await rerender({ ...base, snapshot: englishSnapshot });
    expect(optionPairs()).toEqual(
      expected.map(([value, key]) => [value, getRegisteredDefault(key)]),
    );
    expect(data().get('code')).toBe(selected);
  });

  it('keeps the stock and custom option channels distinct across country and locale changes', async () => {
    const base = { kind: 'province' as const, initial: 'BC' };
    const { rerender } = render(Fixture, {
      ...base,
      country: 'ca',
      snapshot: spanishSnapshot,
    });
    expect(provinceSelect().selectedOptions[0].textContent).toBe(
      'Columbia Británica',
    );

    await rerender({
      ...base,
      country: 'us',
      snapshot: {
        locale: 'es',
        messages: {
          ...subdivisionSpanish,
          'ui.province_select.us_ny': 'Nueva York del anfitrión',
        },
      },
    });
    expect(data().get('code')).toBe('BC');
    expect(provinceSelect().selectedOptions[0].textContent).toBe('BC');
    expect(optionPairs()).toContainEqual(['NY', 'Nueva York del anfitrión']);

    const options = [
      { value: 'BC', label: 'British Columbia' },
      { value: 'NY', label: 'ui.province_select.us_ny' },
      { value: 'empty', label: '' },
    ];
    await rerender({
      ...base,
      country: 'GB',
      snapshot: spanishSnapshot,
      options,
    });
    expect(optionPairs()).toEqual(
      options.map(({ value, label }) => [value, label]),
    );
    expect(data().get('code')).toBe('BC');

    await rerender({
      ...base,
      country: 'GB',
      snapshot: englishSnapshot,
      options,
    });
    expect(optionPairs()).toEqual(
      options.map(({ value, label }) => [value, label]),
    );
    await rerender({
      ...base,
      country: 'GB',
      snapshot: spanishSnapshot,
      options: [],
    });
    expect(provinceSelect().tagName).toBe('SELECT');
    expect(data().get('code')).toBe('BC');
    await rerender({
      ...base,
      country: 'GB',
      snapshot: spanishSnapshot,
      options: undefined,
    });
    expect(screen.getByLabelText('Code').tagName).toBe('INPUT');
    expect(data().get('code')).toBe('BC');
  });

  it('keeps the ProvinceSelect bare locale prop separate from active caption snapshots', () => {
    render(Fixture, { kind: 'province', initial: 'BC', locale: 'es' });
    expect(provinceSelect().selectedOptions[0].textContent).toBe(
      'British Columbia',
    );
    expect(data().get('code')).toBe('BC');
  });

  it('uses localized labels and safe locale fallback without changing codes', () => {
    expect(
      countryOptions('fr').find((option) => option.value === 'US')?.label,
    ).toBe('États-Unis');
    expect(
      countryOptions('not_a_locale').find((option) => option.value === 'US')
        ?.label,
    ).toBe('United States');
    expect(countryOptions('en')).toHaveLength(249);
    expect(provinceOptions('CA')).toHaveLength(13);
    expect(provinceOptions('ca')).toContainEqual({
      value: 'BC',
      label: 'British Columbia',
    });
    expect(provinceOptions('GB')).toBeUndefined();
    expect(provinceOptions('constructor')).toBeUndefined();
    expect(provinceOptions('US')).toHaveLength(57);
  });
  it.each([
    CurrencySelect,
    CountrySelect,
    ProvinceSelect,
  ])('exposes native focus and element methods', (component) => {
    const { component: control } = render(component, { 'aria-label': 'Code' });
    control.focus();
    expect(control.getElement()).toBe(document.activeElement);
  });
});
