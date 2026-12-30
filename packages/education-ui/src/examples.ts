import type {
  ActivityAnswer,
  ActivityDefinition,
  ActivityItem,
  ActivityTeachingMaterial,
} from '@happyvertical/smrt-education/activity';
import type { ActivityDraft } from './activity-ui-types.js';

export interface ActivityExample {
  id: string;
  label: string;
  draft: ActivityDraft;
  sample: ActivityAnswer;
  incorrect?: ActivityAnswer;
}

function item(id: string, label: string): ActivityItem {
  return { id, label };
}

const pieceList = (count: number, noun: string) =>
  Array.from({ length: count }, (_, index) =>
    item(String(index + 1), `${noun} ${index + 1}`),
  );

function base(
  reference: string,
  instructions: string,
  paperInstructions: string,
) {
  return {
    version: 1 as const,
    componentVersion: 1 as const,
    instructions,
    paper: { reference, instructions: paperInstructions },
  };
}

function example(
  label: string,
  prompt: string,
  definition: ActivityDefinition,
  sample: ActivityAnswer,
  incorrect?: ActivityAnswer,
  teachingMaterial: ActivityTeachingMaterial = {
    marking: incorrect
      ? { kind: 'accepted', answers: [sample] }
      : { kind: 'manual' },
  },
): ActivityExample {
  return {
    id: definition.paper.reference,
    label,
    draft: {
      definition,
      prompt,
      teachingMaterial,
    },
    sample,
    incorrect,
  };
}

const text = (value: string): ActivityAnswer => ({ kind: 'text', text: value });
const number = (value: number): ActivityAnswer => ({ kind: 'numeric', value });
const choice = (...ids: string[]): ActivityAnswer => ({
  kind: 'selection',
  ids,
});
const sequence = (...ids: string[]): ActivityAnswer => ({
  kind: 'sequence',
  ids,
});
const matches = (values: Record<string, string>): ActivityAnswer => ({
  kind: 'matches',
  matches: values,
});
const place = (values: Record<string, string>): ActivityAnswer => ({
  kind: 'placement',
  placements: values,
});
const segment = (...indices: number[]): ActivityAnswer => ({
  kind: 'segments',
  indices,
});
const interval = (start: number, end: number): ActivityAnswer => ({
  kind: 'intervals',
  intervals: [{ start, end }],
});
const point = (x: number, y: number): ActivityAnswer => ({
  kind: 'point',
  x,
  y,
});
const words = [
  item('red', 'Red'),
  item('leaves', 'leaves'),
  item('fall', 'fall'),
];
const weather = [
  item('snow', 'Snow'),
  item('rain', 'Rain'),
  item('fog', 'Fog'),
];
const groups = [item('liquid', 'Liquid'), item('solid', 'Solid')];
const shapes = [item('square', 'Square'), item('circle', 'Circle')];
const locations = [
  { ...item('top', 'Top of page'), point: { x: 50, y: 23 } },
  { ...item('bottom', 'Bottom of page'), point: { x: 50, y: 77 } },
];
const mice = pieceList(16, 'Mouse');
const minutes = pieceList(12, 'Minute');
const lines = ['A', 'B', 'C'];

function allocate(items: ActivityItem[], groupIds: string[]) {
  return place(
    Object.fromEntries(
      items.flatMap((piece, index) =>
        groupIds[index] ? [[piece.id, groupIds[index]]] : [],
      ),
    ),
  );
}

const hockey = example(
  'Hockey: share ice time',
  'How can three groups share 12 minutes of ice time equally?',
  {
    ...base(
      'hockey',
      'Give each group the same number of one-minute blocks. Use all 12 blocks.',
      'Write A, B or C beside each minute to make three equal shares. Tally the minutes for each group.',
    ),
    component: 'equal-groups',
    settings: {
      items: minutes,
      groups: lines.map((id) => item(id, `Group ${id}`)),
    },
    theme: { id: 'hockey', revision: '1' },
  },
  allocate(minutes, [
    'A',
    'A',
    'A',
    'A',
    'B',
    'B',
    'B',
    'B',
    'C',
    'C',
    'C',
    'C',
  ]),
  allocate(minutes, [
    'A',
    'A',
    'A',
    'A',
    'A',
    'B',
    'B',
    'B',
    'B',
    'C',
    'C',
    'C',
  ]),
);
hockey.draft.teachingMaterial = {
  // biome-ignore lint/style/useNamingConvention: uppercase group IDs A/B/C match the hockey group configuration
  marking: { kind: 'group-counts', counts: { A: 4, B: 4, C: 4 } },
  hints: [
    'Give each group one minute. Repeat until no minutes are left.',
    'Count the blocks in each group.',
  ],
  workedSolution:
    'Each group gets 4 minutes. Three groups of 4 minutes use all 12 minutes.',
};

const kittens = example(
  'Kittens: pack toy mice',
  'How many loose toy mice are left after you fill one box of ten?',
  {
    ...base(
      'kittens',
      'Pack ten mice in the box. Leave the rest loose.',
      'Cross off one mouse for each box space you fill. Count the loose mice and write how many tens and ones you made.',
    ),
    component: 'bundles-of-ten',
    settings: {
      items: mice,
      groups: [{ ...item('box', 'Box of ten'), capacity: 10 }],
    },
    theme: { id: 'kittens', revision: '1' },
  },
  allocate(mice, Array(10).fill('box')),
  allocate(mice, Array(9).fill('box')),
);
kittens.draft.teachingMaterial = {
  marking: { kind: 'group-counts', counts: { box: 10 } },
  hints: [
    'Count the empty spaces in the box.',
    'Fill every space in the box and count the mice that remain.',
  ],
  workedSolution:
    'One box holds 10 mice and 6 mice are loose. That is 1 ten and 6 ones.',
};

const examples: ActivityExample[] = [
  example(
    'Short text',
    'What is the name for a young cat?',
    {
      ...base('short-text', 'Write one word.', 'Write one word on the line.'),
      component: 'short-text',
      settings: { maxLength: 30 },
    },
    text('kitten'),
    text('puppy'),
  ),
  example(
    'Extended writing',
    'What changes do you notice outdoors in autumn?',
    {
      ...base(
        'extended-writing',
        'Describe two observations.',
        'Write two observations on the lines.',
      ),
      component: 'extended-writing',
      settings: { maxLength: 500 },
    },
    text('Leaves change color. It gets dark earlier.'),
  ),
  example(
    'Numeric entry',
    'How many legs do three cats have in all?',
    {
      ...base(
        'numeric',
        'Enter the total number of legs.',
        'Write the total number of legs.',
      ),
      component: 'numeric',
      settings: { min: 0, max: 36, step: 1, unit: 'legs' },
    },
    number(12),
    number(14),
  ),
  example(
    'Symbol choice',
    'Which symbol makes 4 __ 9 true?',
    {
      ...base(
        'symbol',
        'Choose the comparison symbol.',
        'Circle the comparison symbol.',
      ),
      component: 'symbol',
      settings: {
        options: [item('less', '<'), item('equal', '='), item('greater', '>')],
      },
    },
    choice('less'),
    choice('greater'),
  ),
  example(
    'Multipart',
    'What can you say about the number 12?',
    {
      ...base(
        'multipart',
        'Complete both answers.',
        'Write the number of tens and circle whether 12 is even or odd.',
      ),
      component: 'multipart',
      settings: {
        parts: [
          {
            ...item('tens', 'Number of tens'),
            kind: 'numeric',
            min: 0,
            step: 1,
          },
          {
            ...item('parity', 'Even or odd'),
            kind: 'selection',
            options: [item('even', 'Even'), item('odd', 'Odd')],
          },
        ],
      },
    },
    {
      kind: 'multipart',
      parts: {
        tens: { kind: 'numeric', value: 1 },
        parity: { kind: 'selection', ids: ['even'] },
      },
    },
    {
      kind: 'multipart',
      parts: {
        tens: { kind: 'numeric', value: 2 },
        parity: { kind: 'selection', ids: ['even'] },
      },
    },
  ),
  example(
    'Single choice',
    'Which kind of precipitation is liquid water?',
    {
      ...base('single-choice', 'Choose one answer.', 'Circle one answer.'),
      component: 'single-choice',
      settings: { options: weather },
    },
    choice('rain'),
    choice('snow'),
  ),
  example(
    'Multiple choice',
    'Which kinds of weather contain drops of liquid water?',
    {
      ...base(
        'multi-choice',
        'Choose all that apply.',
        'Circle every answer that applies.',
      ),
      component: 'multi-choice',
      settings: { options: weather },
    },
    choice('rain', 'fog'),
    choice('rain', 'snow'),
  ),
  example(
    'True or false',
    'A square has four sides.',
    {
      ...base('true-false', 'Choose true or false.', 'Circle True or False.'),
      component: 'true-false',
      settings: {},
    },
    choice('true'),
    choice('false'),
  ),
  example(
    'Matching',
    'Which animal belongs with each habitat?',
    {
      ...base(
        'matching',
        'Match an animal to each habitat.',
        'Write one animal next to each habitat.',
      ),
      component: 'matching',
      settings: {
        items: [item('camel', 'Camel'), item('trout', 'Trout')],
        targets: [item('river', 'River'), item('desert', 'Desert')],
      },
    },
    matches({ trout: 'river', camel: 'desert' }),
    matches({ camel: 'river', trout: 'desert' }),
  ),
  example(
    'Sorting',
    'Sort the shapes by number of corners.',
    {
      ...base(
        'sorting',
        'Place each shape in its group.',
        'Write each shape in its matching group.',
      ),
      component: 'sorting',
      settings: {
        items: shapes,
        groups: [item('four', 'Four corners'), item('zero', 'No corners')],
      },
    },
    place({ square: 'four', circle: 'zero' }),
    place({ square: 'zero', circle: 'four' }),
  ),
  example(
    'Sequencing',
    'Put the numbers in order from least to greatest.',
    {
      ...base(
        'sequencing',
        'Order the number tiles.',
        'Write the numbers from least to greatest.',
      ),
      component: 'sequencing',
      settings: { items: [item('4', '4'), item('1', '1'), item('7', '7')] },
    },
    sequence('1', '4', '7'),
    sequence('7', '4', '1'),
  ),
  example(
    'Word bank',
    'Complete the sentence: A cat has __ legs.',
    {
      ...base(
        'word-bank',
        'Pick a word for the blank.',
        'Write the missing word beside the blank.',
      ),
      component: 'word-bank',
      settings: {
        items: [item('six', 'six'), item('four', 'four')],
        targets: [item('blank', 'Number of legs')],
      },
    },
    matches({ four: 'blank' }),
    matches({ six: 'blank' }),
  ),
  example(
    'Blanks',
    'Complete the sentence: __ come after __.',
    {
      ...base(
        'blanks',
        'Use the two words to describe the order of the seasons.',
        'Write a season in each blank.',
      ),
      component: 'blanks',
      settings: {
        items: [item('winter', 'Winters'), item('autumn', 'autumn')],
        targets: [item('first', 'First blank'), item('second', 'Second blank')],
      },
    },
    matches({ winter: 'first', autumn: 'second' }),
    matches({ autumn: 'first', winter: 'second' }),
  ),
  example(
    'Sentence building',
    'Make a sentence that starts with “Red”.',
    {
      ...base(
        'sentence',
        'Use the three word tiles.',
        'Write the three words in sentence order.',
      ),
      component: 'sentence',
      settings: { items: words },
    },
    sequence('red', 'leaves', 'fall'),
    sequence('red', 'fall', 'leaves'),
  ),
  example(
    'Spelling tiles',
    'Spell the name of this animal: cat.',
    {
      ...base(
        'spelling',
        'Put the letters in order.',
        'Write the letters in order.',
      ),
      component: 'spelling',
      settings: { items: [item('a', 'a'), item('t', 't'), item('c', 'c')] },
    },
    sequence('c', 'a', 't'),
    sequence('t', 'a', 'c'),
  ),
  example(
    'Punctuation',
    'Finish the sentence: Where are the kittens',
    {
      ...base(
        'punctuation',
        'Pick the punctuation for the end.',
        'Write the punctuation mark beside the blank.',
      ),
      component: 'punctuation',
      settings: {
        items: [item('period', '.'), item('question', '?')],
        targets: [item('end', 'End of sentence')],
      },
    },
    matches({ question: 'end' }),
    matches({ period: 'end' }),
  ),
  example(
    'Highlighting',
    'Which part of the passage gives a color?',
    {
      ...base(
        'highlight',
        'Select the passage part that gives a color.',
        'Underline the passage part that gives a color.',
      ),
      component: 'highlight',
      context: { text: 'Two gray kittens chased a ball.' },
      settings: {
        options: [
          { ...item('two', 'Two'), start: 0, end: 3 },
          { ...item('gray', 'gray'), start: 4, end: 8 },
          { ...item('kittens', 'kittens'), start: 9, end: 16 },
          { ...item('ball', 'ball'), start: 26, end: 30 },
        ],
      },
    },
    choice('gray'),
    choice('two'),
  ),
  example(
    'Number line',
    'Where is the number halfway between 0 and 10?',
    {
      ...base(
        'number-line',
        'Mark a number on the line.',
        'Divide the line into ten equal intervals and mark the halfway point.',
      ),
      component: 'number-line',
      settings: { min: 0, max: 10, step: 1 },
    },
    number(5),
    number(6),
  ),
  example(
    'Fraction bar',
    'Show one fourth by marking part of the bar.',
    {
      ...base(
        'fraction-bar',
        'Mark one of the four equal parts.',
        'Shade one of the four equal parts.',
      ),
      component: 'fraction-bar',
      settings: { segments: 4 },
    },
    segment(0),
    segment(0, 1),
    {
      marking: {
        kind: 'accepted',
        answers: [segment(0), segment(1), segment(2), segment(3)],
      },
    },
  ),
  example(
    'Counters',
    'Move two counters to the tray.',
    {
      ...base(
        'counters',
        'Put two counters into the tray and leave the other counters loose.',
        'Circle two counters and record them on the tray line.',
      ),
      component: 'counters',
      settings: {
        items: pieceList(4, 'Counter'),
        groups: [item('tray', 'Tray')],
      },
    },
    place({ '1': 'tray', '2': 'tray' }),
    place({ '1': 'tray' }),
    { marking: { kind: 'group-counts', counts: { tray: 2 } } },
  ),
  hockey,
  kittens,
  example(
    'Clock',
    'Show 30 minutes past the hour.',
    {
      ...base(
        'clock',
        'Set the minute hand 30 minutes past the hour.',
        'Draw a clock with the minute hand at 30 minutes past the hour.',
      ),
      component: 'clock',
      settings: { min: 0, max: 55, step: 5, unit: 'minutes' },
    },
    number(30),
    number(25),
  ),
  example(
    'Time strip',
    'Mark the first three minutes of a twelve-minute session.',
    {
      ...base(
        'time-strip',
        'Choose the start and end of the first three minutes.',
        'Mark the interval from the start of the strip through minute 3.',
      ),
      component: 'time-strip',
      settings: { min: 0, max: 12, step: 1, unit: 'minutes' },
    },
    interval(0, 3),
    interval(0, 4),
  ),
  example(
    'Shape placement',
    'Place the circle above the square.',
    {
      ...base(
        'shape-placement',
        'Choose a location for each shape.',
        'Draw each shape beside its position.',
      ),
      component: 'shape-placement',
      settings: { items: shapes, targets: locations },
    },
    matches({ circle: 'top', square: 'bottom' }),
    matches({ square: 'top', circle: 'bottom' }),
  ),
  example(
    'Diagram labels',
    'Label the top and bottom parts of a basic plant diagram.',
    {
      ...base(
        'diagram-labels',
        'Use the passage to label the two positions.',
        'Write a plant part beside each position.',
      ),
      component: 'diagram-labels',
      context: {
        text: 'A plant has leaves above the soil and roots below the soil.',
      },
      settings: {
        items: [item('leaf', 'Leaves'), item('roots', 'Roots')],
        targets: locations,
      },
    },
    matches({ leaf: 'top', roots: 'bottom' }),
    matches({ roots: 'top', leaf: 'bottom' }),
  ),
  example(
    'Classifying observations',
    'Classify snow and rain by their state of matter.',
    {
      ...base(
        'classification',
        'Put each observation in the matching category.',
        'Write each observation in its category.',
      ),
      component: 'classification',
      settings: { items: weather.slice(0, 2), groups },
    },
    place({ rain: 'liquid', snow: 'solid' }),
    place({ rain: 'solid', snow: 'liquid' }),
  ),
  example(
    'Ordering processes',
    'Put three points in a bean plant’s life in order.',
    {
      ...base(
        'process-order',
        'Start with planting the bean.',
        'Write the steps in time order.',
      ),
      component: 'process-order',
      settings: {
        items: [
          item('leaf', 'Leaves open'),
          item('seed', 'Plant the seed'),
          item('sprout', 'Sprout appears'),
        ],
      },
    },
    sequence('seed', 'sprout', 'leaf'),
    sequence('sprout', 'seed', 'leaf'),
  ),
  example(
    'Map regions',
    'Which map region is north of the river?',
    {
      ...base(
        'map-regions',
        'Use the map description to choose a region.',
        'Circle the region located north of the river.',
      ),
      component: 'map-regions',
      context: {
        text: 'The river separates a forest to the north from a field to the south.',
      },
      settings: {
        options: [
          { ...item('forest', 'Forest'), point: { x: 33, y: 28 } },
          { ...item('field', 'Field'), point: { x: 67, y: 72 } },
        ],
      },
    },
    choice('forest'),
    choice('field'),
  ),
  example(
    'Map point',
    'Mark the crossing of the two paths.',
    {
      ...base(
        'map-point',
        'Place a point where the paths meet.',
        'Draw two paths that cross in the center of a square. Mark the crossing.',
      ),
      component: 'map-point',
      context: {
        text: 'One path runs from the center of the top edge to the center of the bottom edge. Another runs across the center from left to right.',
      },
      settings: { step: 25 },
    },
    point(50, 50),
    point(50, 25),
  ),
];

export const activityExamples: readonly Pick<
  ActivityExample,
  'id' | 'label'
>[] = examples.map(({ id, label }) => ({ id, label }));

/** A fresh, offline draft suitable for visual or programmatic authoring. */
export function createActivityExample(id: string): ActivityExample {
  const chosen = examples.find((entry) => entry.id === id);
  if (!chosen) throw new RangeError(`Unknown activity example "${id}".`);
  return structuredClone(chosen);
}
