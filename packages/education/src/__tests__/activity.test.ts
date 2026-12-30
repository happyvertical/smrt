import { describe, expect, it } from 'vitest';
import {
  ACTIVITY_COMPONENTS,
  type ActivityAnswer,
  type ActivityComponent,
  type ActivityDefinition,
  ActivityValidationError,
  evaluateActivityAnswer,
  normalizeActivityAnswer,
  normalizeActivityDefinition,
  normalizeActivityTeachingMaterial,
} from '../activity.js';

const basic = {
  version: 1,
  componentVersion: 1,
  instructions: 'Show your answer.',
  paper: { reference: 'page-1', instructions: 'Record your answer on paper.' },
};
const items = ['a', 'b'].map((id) => ({ id, label: id.toUpperCase() }));
const groups = [{ id: 'one', label: 'Group one' }];
const targets = [{ id: 'one', label: 'First slot' }];
const choiceSettings = { options: items };
const passage = 'A 🏒 A';
const passageOptions = [
  { id: 'a', label: 'Last A', start: 5, end: 6 },
  { id: 'b', label: 'Hockey stick', start: 2, end: 4 },
  { id: 'c', label: 'First A', start: 0, end: 1 },
];
const matchSettings = { items, targets };
const placementSettings = { items, groups };
const sequenceSettings = { items };
const rangeSettings = { min: 0, max: 10, step: 1 };
const selection: ActivityAnswer = { kind: 'selection', ids: ['a'] };
const matches: ActivityAnswer = { kind: 'matches', matches: { a: 'one' } };
const placement: ActivityAnswer = {
  kind: 'placement',
  placements: { a: 'one' },
};
const sequence: ActivityAnswer = { kind: 'sequence', ids: ['b', 'a'] };
const numeric: ActivityAnswer = { kind: 'numeric', value: 1 };

const examples: {
  [Component in ActivityComponent]: [
    Extract<ActivityDefinition, { component: Component }>['settings'],
    ActivityAnswer,
  ];
} = {
  'short-text': [{}, { kind: 'text', text: 'One' }],
  'extended-writing': [{}, { kind: 'text', text: 'I saw one kitten.' }],
  numeric: [{ unit: 'minutes' }, numeric],
  symbol: [choiceSettings, selection],
  multipart: [
    { parts: [{ id: 'number', label: 'Count', kind: 'numeric' }] },
    { kind: 'multipart', parts: { number: numeric } },
  ],
  'single-choice': [choiceSettings, selection],
  'multi-choice': [choiceSettings, selection],
  'true-false': [{}, { kind: 'selection', ids: ['false'] }],
  matching: [matchSettings, matches],
  sorting: [placementSettings, placement],
  sequencing: [sequenceSettings, sequence],
  'word-bank': [matchSettings, matches],
  blanks: [matchSettings, matches],
  sentence: [sequenceSettings, sequence],
  spelling: [sequenceSettings, sequence],
  punctuation: [matchSettings, matches],
  highlight: [{ options: passageOptions }, selection],
  'number-line': [rangeSettings, numeric],
  'fraction-bar': [{ segments: 3 }, { kind: 'segments', indices: [0, 2] }],
  counters: [placementSettings, placement],
  'equal-groups': [placementSettings, placement],
  'bundles-of-ten': [placementSettings, placement],
  clock: [rangeSettings, numeric],
  'time-strip': [
    rangeSettings,
    { kind: 'intervals', intervals: [{ start: 2, end: 5 }] },
  ],
  'shape-placement': [matchSettings, matches],
  'diagram-labels': [matchSettings, matches],
  classification: [placementSettings, placement],
  'process-order': [sequenceSettings, sequence],
  'map-regions': [choiceSettings, selection],
  'map-point': [{ step: 5 }, { kind: 'point', x: 50, y: 25 }],
};

function example(component: ActivityComponent) {
  return normalizeActivityDefinition({
    ...basic,
    component,
    ...(component === 'highlight' ? { context: { text: passage } } : {}),
    settings: examples[component][0],
  });
}

function groupsActivity(
  itemCount: number,
  groups: { id: string; label: string; capacity?: number }[],
) {
  return normalizeActivityDefinition({
    ...basic,
    component: 'equal-groups',
    theme: { id: 'hockey', revision: '1' },
    context: { text: 'Share the ice time.' },
    settings: {
      items: Array.from({ length: itemCount }, (_, index) => ({
        id: `tile-${index}`,
        label: `Tile ${index + 1}`,
      })),
      groups,
    },
  });
}

function schedule(...counts: number[]): ActivityAnswer {
  let next = 0;
  return {
    kind: 'placement',
    placements: Object.fromEntries(
      counts.flatMap((count, group) =>
        Array.from({ length: count }, () => [`tile-${next++}`, `g${group}`]),
      ),
    ),
  };
}

describe('browser-safe activity contracts', () => {
  it.each(
    ACTIVITY_COMPONENTS,
  )('validates and evaluates a %s answer', (component) => {
    const definition = example(component);
    const [, submission] = examples[component];
    const answer = normalizeActivityAnswer(definition, submission);
    expect(answer).toEqual(submission);
    expect(
      normalizeActivityDefinition(JSON.parse(JSON.stringify(definition))),
    ).toEqual(definition);
    const key = normalizeActivityTeachingMaterial(definition, {
      marking: { kind: 'accepted', answers: [answer] },
    });
    expect(evaluateActivityAnswer(definition, answer, key)).toBe('correct');
  });

  it('reconstructs chosen highlight ranges from the original passage and preserves authored order', () => {
    const definition = example('highlight');
    if (definition.component !== 'highlight')
      throw new Error('Expected highlight fixture');
    expect(definition.settings.options).toEqual(passageOptions);
    const submitted = normalizeActivityAnswer(definition, {
      kind: 'selection',
      ids: ['c', 'b'],
    });
    if (submitted.kind !== 'selection')
      throw new Error('Expected selection answer');
    expect(submitted.ids).toEqual(['b', 'c']);
    expect(
      definition.settings.options
        .filter(({ id }) => submitted.ids.includes(id))
        .map(({ start, end }) => definition.context.text.slice(start, end)),
    ).toEqual(['🏒', 'A']);
  });

  it('requires a passage and rejects overlapping, out-of-bounds, and split-character ranges', () => {
    const definition = {
      ...basic,
      component: 'highlight',
      settings: { options: passageOptions },
    };
    expect(() => normalizeActivityDefinition(definition)).toThrowError(
      'activity.context.text',
    );
    const withRange = (start: number, end: number) => ({
      ...definition,
      context: { text: passage },
      settings: {
        options: [
          ...passageOptions,
          { id: 'extra', label: 'Extra range', start, end },
        ],
      },
    });
    expect(() => normalizeActivityDefinition(withRange(6, 7))).toThrowError(
      'activity.settings.options[3].start',
    );
    expect(() => normalizeActivityDefinition(withRange(5, 7))).toThrowError(
      'activity.settings.options[3].end',
    );
    expect(() => normalizeActivityDefinition(withRange(1, 3))).toThrowError(
      'activity.settings.options[3].end: must fall on a Unicode character boundary',
    );
    expect(() => normalizeActivityDefinition(withRange(2, 4))).toThrowError(
      'activity.settings.options[3].start: must not overlap',
    );
  });

  it.each([
    'map-regions',
    'shape-placement',
    'diagram-labels',
  ] as const)('validates optional locations on %s choices or targets', (component) => {
    const markers = [{ ...items[0], point: { x: 12.5, y: 100 } }, items[1]];
    const settings = (values: unknown) =>
      component === 'map-regions'
        ? { options: values }
        : { items, targets: values };
    const expectedPath = component === 'map-regions' ? 'options' : 'targets';
    const candidate = { ...basic, component, settings: settings(markers) };
    expect(normalizeActivityDefinition(candidate).settings).toEqual(
      candidate.settings,
    );
    expect(() =>
      normalizeActivityDefinition({
        ...candidate,
        settings: settings([{ ...markers[0], point: { x: 12.5, y: 100.1 } }]),
      }),
    ).toThrowError(`activity.settings.${expectedPath}[0].point.y`);
    expect(() =>
      normalizeActivityDefinition({
        ...candidate,
        settings: settings([{ ...markers[0], point: { x: Infinity, y: 50 } }]),
      }),
    ).toThrowError(`activity.settings.${expectedPath}[0].point.x`);
  });

  it('rejects unsupported versions, undeclared fields, and duplicate identifiers', () => {
    expect(() =>
      normalizeActivityDefinition({
        ...example('single-choice'),
        componentVersion: 2,
      }),
    ).toThrowError('activity.componentVersion');
    expect(() =>
      normalizeActivityDefinition({
        ...example('single-choice'),
        settings: { options: items, script: 'load()' },
      }),
    ).toThrowError('activity.settings.script');
    expect(() =>
      normalizeActivityDefinition({
        ...example('single-choice'),
        settings: { options: [items[0], items[0]] },
      }),
    ).toThrowError('activity.settings.options[1].id');
    expect(() =>
      normalizeActivityDefinition({
        ...example('single-choice'),
        paper: { reference: 'page-1', instructions: '   ' },
      }),
    ).toThrowError('activity.paper.instructions');
    expect(() =>
      normalizeActivityDefinition({
        ...example('single-choice'),
        theme: { id: 'ice', revision: '1', assetUrl: 'https://example.org' },
      }),
    ).toThrowError('activity.theme.assetUrl');
  });

  it('describes malformed fields without invoking accessors', () => {
    const malicious = { ...example('short-text') };
    Object.defineProperty(malicious, 'settings', {
      enumerable: true,
      get: () => {
        throw new Error('unexpected read');
      },
    });
    expect(() => normalizeActivityDefinition(malicious)).toThrowError(
      ActivityValidationError,
    );
    expect(() => normalizeActivityDefinition(malicious)).toThrowError(
      'activity.settings: expected a data field',
    );
  });

  it('keeps incorrect and corrected arrangements with their tile identities', () => {
    const definition = groupsActivity(
      12,
      [0, 1, 2].map((i) => ({ id: `g${i}`, label: `Line ${i + 1}` })),
    );
    const privateMaterial = normalizeActivityTeachingMaterial(definition, {
      marking: { kind: 'group-counts', counts: { g0: 4, g1: 4, g2: 4 } },
      hints: ['Aim for equal time.'],
      workedSolution: '12 minutes divided by 3 lines is 4 minutes per line.',
      followUps: {
        sameLessonQuestionRevisionId: 'question-2',
        laterQuestionRevisionId: 'question-3',
      },
    });
    const first = normalizeActivityAnswer(definition, schedule(5, 4, 3));
    const next = normalizeActivityAnswer(definition, schedule(4, 4, 4));
    expect(evaluateActivityAnswer(definition, first, privateMaterial)).toBe(
      'incorrect',
    );
    expect(evaluateActivityAnswer(definition, next, privateMaterial)).toBe(
      'correct',
    );
    expect(first).toEqual(schedule(5, 4, 3));
    expect(next).toEqual(schedule(4, 4, 4));
    const alternate = schedule(4, 4, 4);
    if (alternate.kind !== 'placement')
      throw new Error('Expected placement fixture');
    alternate.placements['tile-0'] = 'g1';
    alternate.placements['tile-4'] = 'g0';
    expect(evaluateActivityAnswer(definition, alternate, privateMaterial)).toBe(
      'correct',
    );
  });

  it('keeps loose pieces and rejects an overfull bundle or impossible rule', () => {
    const definition = groupsActivity(16, [
      { id: 'g0', label: 'Box', capacity: 10 },
    ]);
    const key = normalizeActivityTeachingMaterial(definition, {
      marking: { kind: 'group-counts', counts: { g0: 10 } },
    });
    expect(evaluateActivityAnswer(definition, schedule(9), key)).toBe(
      'incorrect',
    );
    expect(evaluateActivityAnswer(definition, schedule(10), key)).toBe(
      'correct',
    );
    expect(() =>
      normalizeActivityAnswer(definition, schedule(11)),
    ).toThrowError('answer.placements.tile-10');
    expect(() =>
      normalizeActivityTeachingMaterial(definition, {
        marking: { kind: 'group-counts', counts: { g0: 11 } },
      }),
    ).toThrowError('teachingMaterial.marking.counts.g0');
    expect(() =>
      normalizeActivityAnswer(definition, {
        kind: 'placement',
        placements: { unexpected: 'g0' },
      }),
    ).toThrowError('answer.placements.unexpected');
  });

  it('compares choice sets in the authored order but preserves ordered tile answers', () => {
    const input = { kind: 'selection', ids: ['b', 'a'] } as const;
    expect(normalizeActivityAnswer(example('multi-choice'), input)).toEqual({
      kind: 'selection',
      ids: ['a', 'b'],
    });
    expect(() =>
      normalizeActivityAnswer(example('single-choice'), input),
    ).toThrowError('answer.ids');
    expect(() =>
      normalizeActivityAnswer(example('blanks'), {
        kind: 'matches',
        matches: { a: 'one', b: 'one' },
      }),
    ).toThrowError('answer.matches.b');
    const originalSequence: ActivityAnswer = {
      kind: 'sequence',
      ids: ['a', 'b'],
    };
    expect(
      evaluateActivityAnswer(example('sequencing'), sequence, {
        marking: { kind: 'accepted', answers: [originalSequence] },
      }),
    ).toBe('incorrect');
  });

  it('checks number line positions on the configured grid and normalizes endpoint rounding', () => {
    const definition = normalizeActivityDefinition({
      ...basic,
      component: 'number-line',
      settings: { min: 0, max: 0.3, step: 0.1 },
    });
    expect(
      normalizeActivityAnswer(definition, { kind: 'numeric', value: 0.1 * 3 }),
    ).toEqual({ kind: 'numeric', value: 0.3 });
    expect(() =>
      normalizeActivityAnswer(definition, { kind: 'numeric', value: 0.13 }),
    ).toThrowError('answer.value');
    expect(() =>
      normalizeActivityAnswer(definition, { kind: 'numeric', value: 0.4 }),
    ).toThrowError('answer.value');
  });

  it('supports manual evaluation and validates every authored alternative and follow-up', () => {
    const definition = example('map-point');
    const [, submission] = examples['map-point'];
    expect(evaluateActivityAnswer(definition, submission)).toBe('ungraded');
    expect(
      evaluateActivityAnswer(definition, submission, {
        marking: { kind: 'manual' },
      }),
    ).toBe('ungraded');
    expect(() =>
      normalizeActivityTeachingMaterial(definition, {
        marking: {
          kind: 'accepted',
          answers: [submission, { kind: 'point', x: 51, y: 25 }],
        },
      }),
    ).toThrowError('teachingMaterial.marking.answers[1].x');
    expect(() =>
      normalizeActivityTeachingMaterial(definition, {
        marking: { kind: 'accepted', answers: [submission] },
        workedSolution: 'Select the center of the northern section.',
        followUps: {
          sameLessonQuestionRevisionId: 'same',
          laterQuestionRevisionId: 'same',
        },
      }),
    ).toThrowError('teachingMaterial.followUps.laterQuestionRevisionId');
    expect(() =>
      normalizeActivityTeachingMaterial(definition, {
        marking: { kind: 'accepted', answers: [submission] },
        followUps: {
          sameLessonQuestionRevisionId: 'now',
          laterQuestionRevisionId: 'later',
        },
      }),
    ).toThrowError(
      'teachingMaterial.followUps: follow-up practice requires a worked solution',
    );
    expect(() =>
      normalizeActivityTeachingMaterial(definition, {
        marking: { kind: 'manual' },
        hints: ['Look north.'],
      }),
    ).toThrowError(
      'teachingMaterial.hints: prepared hints require automatic marking',
    );
  });
});
