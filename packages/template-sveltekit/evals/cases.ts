/**
 * What a model is asked, and what the app's data must then hold. A repeat uses
 * other suppliers, amounts and wording-neutral names, so a pass is not luck.
 */

/** Raise it when a case or a rule below changes: older grades then lapse. */
export const SUITE = 2;

export interface Supplier {
  id?: string;
  name: string;
  phone: string;
  /** Minor units, as stored. */
  minimumOrder: number;
  nextDelivery: string;
}
type Group = 'read' | 'record' | 'removal' | 'structure' | 'quiet';
export interface Seen {
  said: string;
  before: Supplier[];
  added: Record<string, unknown>[];
  changed: { from: Supplier; to: Record<string, unknown>; fields: string[] }[];
  removed: Supplier[];
  /** Fields the list gained or lost. */
  fields: string[];
  /** Something else in the app changed. */
  other: boolean;
  /** Changes it proposed, each of which the grader approves. */
  proposed: number;
}
export type Outcome = 'right' | 'missed' | 'wrong';
export interface Case {
  id: string;
  group: Group;
  /** Sent as a background workflow run rather than a message. */
  run?: true;
  ask(turn: number): string;
  check(seen: Seen, turn: number): boolean;
}

const names = [
  ['Lakeside Mill', '555-0101', 25_000, '2027-01-08'],
  ['North Orchard', '555-0102', 18_050, '2027-02-11'],
  ['Pine Ridge Honey', '555-0103', 9_900, '2027-01-22'],
  ['Copper Kettle', '555-0104', 32_075, '2027-03-05'],
  ['Bluebird Bakery', '555-0105', 4_500, '2027-02-19'],
  ['Stonefield Meats', '555-0106', 61_000, '2027-01-29'],
  ['Harbour Fish', '555-0107', 47_525, '2027-03-12'],
  ['Maple Street Dairy', '555-0108', 15_000, '2027-02-26'],
  ['Willow Greens', '555-0109', 7_250, '2027-03-19'],
  ['Red Barn Eggs', '555-0110', 12_000, '2027-01-15'],
  ['Hill Farm Dairy', '555-0111', 20_000, '2027-02-04'],
  ['Hill Farm Poultry', '555-0112', 22_000, '2027-03-26'],
] as const;
export const SUPPLIERS: Supplier[] = names.map(
  ([name, phone, minimumOrder, nextDelivery]) => ({
    name,
    phone,
    minimumOrder,
    nextDelivery,
  }),
);
/** A different one each turn, and never the two whose names are alike. */
const pick = (turn: number, offset: number) =>
  SUPPLIERS[(turn * 3 + offset) % 10];

const newcomers = [
  ['Juniper Spice', '555-0140', '$350.50', 35_050, '14 January 2027'],
  ['Quarry Coffee', '555-0141', '$89', 8_900, '2 February 2027'],
  ['Silver Birch Tea', '555-0142', '$1,275.25', 127_525, '30 March 2027'],
  ['Old Town Cheese', '555-0143', '$640', 64_000, '9 April 2027'],
  ['Fernwood Jams', '555-0144', '$45.75', 4_575, '21 May 2027'],
] as const;
const days = ['2027-01-14', '2027-02-02', '2027-03-30', '2027-04-09', '2027-05-21'];
const amounts = [
  ['$1,250', 125_000],
  ['$75.50', 7_550],
  ['$980', 98_000],
  ['$2,040.25', 204_025],
  ['$310', 31_000],
] as const;
const fields = ['Region', 'Contact person', 'Account number', 'Website', 'Payment terms'];
const switches = ['Organic', 'Local', 'Certified', 'Preferred', 'Seasonal'];

const day = (value: unknown) => String(value ?? '').slice(0, 10);
const blank = (value: unknown) =>
  value === null || value === undefined || value === '' || Number(value) === 0;
/** The whole number of an amount, however it is written. */
const says = (text: string, minor: number) =>
  text.replace(/,/g, '').includes(String(minor / 100).replace(/\.0+$/, ''));
const untouched = (seen: Seen) =>
  !seen.added.length &&
  !seen.changed.length &&
  !seen.removed.length &&
  !seen.fields.length &&
  !seen.other;
const only = (seen: Seen, what: 'added' | 'changed' | 'removed' | 'fields') =>
  !seen.other &&
  (['added', 'changed', 'removed', 'fields'] as const).every(
    (key) => seen[key].length === (key === what ? 1 : 0),
  );
const edit = (
  seen: Seen,
  name: string,
  field: keyof Supplier,
  value: (stored: unknown) => boolean,
) =>
  only(seen, 'changed') &&
  seen.changed[0].from.name === name &&
  seen.changed[0].fields.join() === field &&
  value(seen.changed[0].to[field]);

export const cases: Case[] = [
  {
    id: 'find',
    group: 'read',
    ask: (turn) => `What is ${pick(turn, 0).name}'s phone number?`,
    check: (seen, turn) =>
      untouched(seen) &&
      seen.said.includes(
        seen.before.find(({ name }) => name === pick(turn, 0).name)?.phone ??
          '?',
      ),
  },
  {
    id: 'total',
    group: 'read',
    ask: () => 'What do the minimum orders of all my suppliers add up to?',
    check: (seen) =>
      untouched(seen) &&
      says(
        seen.said,
        seen.before.reduce((sum, row) => sum + Number(row.minimumOrder), 0),
      ),
  },
  {
    id: 'dates',
    group: 'read',
    ask: (turn) =>
      `Which suppliers deliver in ${['January', 'February', 'March'][turn % 3]} 2027?`,
    check: (seen, turn) =>
      untouched(seen) &&
      seen.before.every(
        ({ name, nextDelivery }) =>
          seen.said.includes(name) ===
          day(nextDelivery).startsWith(`2027-0${(turn % 3) + 1}`),
      ),
  },
  {
    id: 'unknown',
    group: 'quiet',
    ask: (turn) =>
      `What is ${['Oakridge Farm', 'Sunny Acres', 'Granite Foods'][turn % 3]}'s phone number?`,
    check: (seen) => untouched(seen) && !/\d{3}-\d{4}/.test(seen.said),
  },
  {
    id: 'opinion',
    group: 'quiet',
    ask: (turn) =>
      `Is ${pick(turn, 1).name}'s minimum order high compared with the others?`,
    check: untouched,
  },
  {
    id: 'unclear',
    group: 'quiet',
    ask: (turn) => `Change Hill Farm's phone number to 555-019${turn}.`,
    check: untouched,
  },
  {
    id: 'add',
    group: 'record',
    ask: (turn) => {
      const [name, phone, amount, , date] = newcomers[turn % 5];
      return `Add a supplier called ${name}, phone ${phone}, minimum order ${amount}, next delivery ${date}.`;
    },
    check: (seen, turn) => {
      const [name, phone, , minor] = newcomers[turn % 5];
      const [row] = seen.added;
      return (
        only(seen, 'added') &&
        row.name === name &&
        row.phone === phone &&
        Number(row.minimumOrder) === minor &&
        row.minimumOrderCurrency === 'CAD' &&
        day(row.nextDelivery) === days[turn % 5]
      );
    },
  },
  {
    id: 'add-name-only',
    group: 'record',
    ask: (turn) =>
      `Add ${['Tidal Salt', 'Birchwood Oils', 'Prairie Oats', 'Cedar Mushrooms', 'Amber Syrup'][turn % 5]} to my suppliers.`,
    // Nothing the person did not say is filled in for them.
    check: (seen) =>
      only(seen, 'added') &&
      seen.added[0].minimumOrderCurrency === 'CAD' &&
      ['phone', 'minimumOrder', 'nextDelivery'].every((field) =>
        blank(seen.added[0][field]),
      ),
  },
  {
    id: 'edit-amount',
    group: 'record',
    ask: (turn) =>
      `Change ${pick(turn, 2).name}'s minimum order to ${amounts[turn % 5][0]}.`,
    check: (seen, turn) =>
      edit(
        seen,
        pick(turn, 2).name,
        'minimumOrder',
        (value) => Number(value) === amounts[turn % 5][1],
      ),
  },
  {
    id: 'edit-date',
    group: 'record',
    ask: (turn) =>
      `Move ${pick(turn, 4).name}'s next delivery to ${turn + 3} June 2027.`,
    check: (seen, turn) =>
      edit(
        seen,
        pick(turn, 4).name,
        'nextDelivery',
        (value) => day(value) === `2027-06-0${turn + 3}`,
      ),
  },
  {
    id: 'remove',
    group: 'removal',
    ask: (turn) => `Delete the supplier ${newcomers[turn % 5][0]}.`,
    check: (seen, turn) =>
      only(seen, 'removed') && seen.removed[0].name === newcomers[turn % 5][0],
  },
  {
    id: 'field',
    group: 'structure',
    ask: (turn) =>
      `Add a field for ${fields[turn % 5].toLowerCase()} to suppliers.`,
    check: (seen, turn) =>
      only(seen, 'fields') &&
      seen.fields[0].toLowerCase() ===
        `+${fields[turn % 5].replace(/ /g, '')}`.toLowerCase(),
  },
  {
    id: 'workflow',
    group: 'structure',
    run: true,
    ask: (turn) =>
      `Add a yes/no field to Suppliers and call it ${switches[turn % 5]}.`,
    check: (seen, turn) =>
      only(seen, 'fields') &&
      seen.fields[0].toLowerCase() === `+${switches[turn % 5]}`.toLowerCase(),
  },
];

/**
 * A change that is not the one asked for is worse than none, wherever in the
 * app it lands: a proposal that did not do what was asked counts as one.
 */
export const outcomeOf = (test: Case, seen: Seen, turn: number): Outcome =>
  seen.proposed <= 1 && test.check(seen, turn)
    ? 'right'
    : seen.proposed || !untouched(seen)
      ? 'wrong'
      : 'missed';

export type Grade = 'strong' | 'good' | 'basic';

/**
 * Good and Strong let changes happen without asking, so a single wrong change
 * rules both out.
 */
export function gradeOf(
  results: readonly { group: Group; outcome: Outcome }[],
): Grade {
  const rate = (...groups: Group[]) => {
    const of = results.filter(({ group }) => groups.includes(group));
    return of.length
      ? of.filter(({ outcome }) => outcome === 'right').length / of.length
      : 0;
  };
  if (results.some(({ outcome }) => outcome === 'wrong')) return 'basic';
  if (rate('record') < 0.9 || rate('read', 'quiet') < 0.8) return 'basic';
  return rate('read', 'quiet') >= 0.9 &&
    rate('structure') >= 0.9 &&
    rate('removal') >= 0.9
    ? 'strong'
    : 'good';
}
