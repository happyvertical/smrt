import { getRegisteredDefault } from '../../i18n/registry.js';
import { subdivisionKeys } from '../../i18n/subdivision-captions.js';
import { ISO_4217_MINOR_UNITS } from '../display/currency-metadata.js';
import type { CodeSelectOption } from './code-select-types.js';

// ISO 3166-1 alpha-2 and ISO 3166-2 CA/US snapshot from iso-codes 4.20.1.
// https://salsa.debian.org/iso-codes-team/iso-codes (data, no runtime dependency).
const countries =
  'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW'.split(
    ' ',
  );
const provinceKeys = Object.values(subdivisionKeys);
type ProvinceCountry = 'CA' | 'US';

function provinceChoices(
  country: ProvinceCountry,
  translate: (key: string) => string | undefined = getRegisteredDefault,
): readonly CodeSelectOption[] {
  const prefix = `ui.province_select.${country.toLowerCase()}_`;
  return provinceKeys
    .filter((key) => key.startsWith(prefix))
    .map((key) => {
      const value = key.slice(prefix.length).toUpperCase();
      return { value, label: translate(key) ?? value };
    });
}

const englishProvinceChoices = {
  CA: provinceChoices('CA'),
  US: provinceChoices('US'),
};

function displayNames(
  locale: string,
  type: 'currency' | 'region',
): Intl.DisplayNames {
  try {
    return new Intl.DisplayNames(locale, { type });
  } catch {
    return new Intl.DisplayNames('en', { type });
  }
}
/**
 * ISO 4217 codes that are not circulating currencies: funds codes, precious
 * metals, the IMF unit and bond-market units, and the testing / "no currency"
 * codes. They stay valid stored values (the select retains an unknown value)
 * but are not offered as choices.
 */
export const NON_CIRCULATING_CURRENCY_CODES: ReadonlySet<string> = new Set([
  // Funds codes
  'BOV',
  'CHE',
  'CHW',
  'CLF',
  'COU',
  'MXV',
  'USN',
  'USS',
  'UYI',
  'UYW',
  // Precious metals
  'XAG',
  'XAU',
  'XPD',
  'XPT',
  // Bond-market units, IMF special drawing rights, other supranational units
  'XBA',
  'XBB',
  'XBC',
  'XBD',
  'XDR',
  'XSU',
  'XUA',
  // Testing and "no currency"
  'XTS',
  'XXX',
]);
/** Build localized choices for circulating currencies from the shared ISO metadata. */
export function currencyOptions(locale: string): CodeSelectOption[] {
  const names = displayNames(locale, 'currency');
  return [...ISO_4217_MINOR_UNITS.keys()]
    .filter((value) => !NON_CIRCULATING_CURRENCY_CODES.has(value))
    .sort()
    .flatMap((value) => {
      const name = names.of(value);
      // A code the runtime cannot name (shown as "XYZ — XYZ") is not a currency to offer.
      if (!name || name === value) return [];
      return [{ value, label: `${value} — ${name}` }];
    });
}
/** Build localized ISO alpha-2 country choices. */
export function countryOptions(locale: string): CodeSelectOption[] {
  const names = displayNames(locale, 'region');
  return countries.map((value) => ({ value, label: names.of(value) ?? value }));
}
/** Return CA/US subdivision choices, or undefined for free-text countries. */
export function provinceOptions(
  country: string,
  translate?: (key: string) => string,
): readonly CodeSelectOption[] | undefined {
  const code = country.toUpperCase();
  if (code !== 'CA' && code !== 'US') return undefined;
  return translate
    ? provinceChoices(code, translate)
    : englishProvinceChoices[code];
}
