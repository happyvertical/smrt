import type {
  ActivityAnswer,
  ActivityDefinition,
  ActivityItem,
  ActivityLocatedItem,
  ActivityNumericSettings,
  ActivityTeachingMaterial,
} from './activity.js';

const trueFalseOptions = [
  { id: 'true', label: 'True' },
  { id: 'false', label: 'False' },
];

function named(item: ActivityItem, index: number): string {
  return `${index + 1}. ${item.label}`;
}

function labelFor(items: ActivityItem[], id: string): string {
  const index = items.findIndex((item) => item.id === id);
  return index < 0 ? id : named(items[index], index);
}

function coordinate(x: number, y: number): string {
  return `x=${x}%, y=${y}%`;
}

function located(item: ActivityLocatedItem, index: number): string {
  return item.point
    ? `${named(item, index)} (${coordinate(item.point.x, item.point.y)})`
    : named(item, index);
}

function numericValue(
  value: number,
  settings: ActivityNumericSettings,
): string {
  return settings.unit ? `${value} ${settings.unit}` : String(value);
}

function numericInstructions(settings: ActivityNumericSettings): string[] {
  const lines: string[] = [];
  if (settings.min !== undefined && settings.max !== undefined)
    lines.push(`Scale: ${settings.min} to ${settings.max}`);
  else if (settings.min !== undefined) lines.push(`Minimum: ${settings.min}`);
  else if (settings.max !== undefined) lines.push(`Maximum: ${settings.max}`);
  if (settings.step !== undefined) lines.push(`Step: ${settings.step}`);
  if (settings.unit) lines.push(`Unit: ${settings.unit}`);
  return lines;
}

const coordinateInstructions =
  'Coordinates start at the top left. x increases to the right. y increases down.';
const minutesInstructions =
  'Clock values are minutes since midnight (0 is 00:00, 60 is 01:00).';

function locations(items: ActivityLocatedItem[]): string[] {
  return [
    ...(items.some((item) => item.point) ? [coordinateInstructions] : []),
    ...items.map(located),
  ];
}

/** The exercise data a learner needs to work the published activity on paper. */
export function activityExerciseLines(
  definition: ActivityDefinition,
): string[] {
  switch (definition.component) {
    case 'short-text':
    case 'extended-writing':
      return definition.settings.maxLength === undefined
        ? []
        : [`Maximum characters: ${definition.settings.maxLength}`];
    case 'numeric':
      return numericInstructions(definition.settings);
    case 'symbol':
    case 'single-choice':
    case 'multi-choice':
      return ['Options', ...definition.settings.options.map(named)];
    case 'true-false':
      return ['Options', ...trueFalseOptions.map(named)];
    case 'multipart':
      return definition.settings.parts.flatMap((part, index) => {
        const heading = named(part, index);
        if (part.kind === 'numeric')
          return [`${heading} _____`, ...numericInstructions(part)];
        if (part.kind === 'selection')
          return [`${heading} _____`, ...part.options.map(named)];
        return part.maxLength === undefined
          ? [`${heading} _____`]
          : [`${heading} (maximum ${part.maxLength} characters) _____`];
      });
    case 'matching':
    case 'word-bank':
    case 'blanks':
    case 'punctuation':
      return [
        'Pieces',
        ...definition.settings.items.map(named),
        'Targets',
        ...definition.settings.targets.map(
          (target, index) => `${named(target, index)} _____`,
        ),
      ];
    case 'shape-placement':
    case 'diagram-labels':
      return [
        'Pieces',
        ...definition.settings.items.map(named),
        'Positions',
        ...locations(definition.settings.targets),
      ];
    case 'sorting':
    case 'counters':
    case 'equal-groups':
    case 'bundles-of-ten':
    case 'classification':
      return [
        `Pieces (${definition.settings.items.length})`,
        ...definition.settings.items.map(named),
        'Groups',
        ...definition.settings.groups.map((group, index) =>
          group.capacity === undefined
            ? `${named(group, index)} _____`
            : `${named(group, index)} (capacity ${group.capacity}) _____`,
        ),
      ];
    case 'sequencing':
    case 'sentence':
    case 'spelling':
    case 'process-order':
      return [
        'Pieces to put in order',
        ...definition.settings.items.map(named),
      ];
    case 'highlight':
      return [
        'Passage selections',
        ...definition.settings.options.flatMap((option, index) => [
          `${named(option, index)} (passage positions ${option.start + 1}-${option.end})`,
          definition.context.text.slice(option.start, option.end),
        ]),
      ];
    case 'number-line':
    case 'time-strip': {
      const { min, max, step } = definition.settings;
      return [
        ...numericInstructions(definition.settings),
        `Divide the ${definition.component === 'number-line' ? 'number line' : 'time strip'} into ${Math.round((max - min) / step)} equal intervals.`,
        `${min} |----------------------------------------| ${max}`,
      ];
    }
    case 'clock':
      return [
        ...numericInstructions(definition.settings),
        minutesInstructions,
        'Draw the clock or record the time: _____',
      ];
    case 'fraction-bar': {
      const count = definition.settings.segments;
      const segments = [
        `Fraction bar: ${count} equal parts, numbered from the left.`,
      ];
      for (let start = 1; start <= count; start += 12) {
        const end = Math.min(count, start + 11);
        segments.push(`${start}-${end}: ${'[  ] '.repeat(end - start + 1)}`);
      }
      return segments;
    }
    case 'map-regions':
      return ['Map regions', ...locations(definition.settings.options)];
    case 'map-point':
      return [
        coordinateInstructions,
        `Both axes run from 0% to 100% in steps of ${definition.settings.step ?? 1}%.`,
        'Record the location: x=_____%, y=_____%',
      ];
  }
}

function answerLines(
  answer: ActivityAnswer,
  definition: ActivityDefinition,
): string[] {
  switch (answer.kind) {
    case 'text':
      return [answer.text];
    case 'numeric':
      if (definition.component === 'clock') {
        const hours = String(Math.floor(answer.value / 60)).padStart(2, '0');
        const minutes = String(answer.value % 60).padStart(2, '0');
        return [`${hours}:${minutes} (${answer.value} minutes since midnight)`];
      }
      if (
        definition.component === 'numeric' ||
        definition.component === 'number-line'
      )
        return [numericValue(answer.value, definition.settings)];
      return [String(answer.value)];
    case 'selection': {
      const options =
        definition.component === 'true-false'
          ? trueFalseOptions
          : 'options' in definition.settings
            ? definition.settings.options
            : [];
      return answer.ids.map((id) => labelFor(options, id));
    }
    case 'multipart': {
      if (definition.component !== 'multipart') return [];
      return definition.settings.parts.flatMap((part, index) => {
        if (!Object.hasOwn(answer.parts, part.id)) return [];
        const value = answer.parts[part.id];
        const heading = named(part, index);
        if (value.kind === 'text') return [heading, value.text];
        if (value.kind === 'numeric') {
          return [
            heading,
            numericValue(value.value, part.kind === 'numeric' ? part : {}),
          ];
        }
        const options = part.kind === 'selection' ? part.options : [];
        return [heading, ...value.ids.map((id) => labelFor(options, id))];
      });
    }
    case 'matches': {
      const { settings } = definition;
      if (!('targets' in settings)) return [];
      return Object.entries(answer.matches).map(
        ([piece, target]) =>
          `${labelFor(settings.items, piece)} -> ${labelFor(settings.targets, target)}`,
      );
    }
    case 'placement': {
      const { settings } = definition;
      if (!('groups' in settings)) return [];
      return Object.entries(answer.placements).map(
        ([piece, group]) =>
          `${labelFor(settings.items, piece)} -> ${labelFor(settings.groups, group)}`,
      );
    }
    case 'sequence': {
      const { settings } = definition;
      if (!('items' in settings)) return [];
      return answer.ids.map(
        (id, index) => `Position ${index + 1}: ${labelFor(settings.items, id)}`,
      );
    }
    case 'segments':
      return answer.indices.length
        ? [`Segments: ${answer.indices.map((index) => index + 1).join(', ')}`]
        : ['No segments marked'];
    case 'intervals':
      return answer.intervals.map(({ start, end }) =>
        definition.component === 'time-strip'
          ? `${numericValue(start, definition.settings)} to ${numericValue(end, definition.settings)}`
          : `${start} to ${end}`,
      );
    case 'point':
      return [coordinate(answer.x, answer.y)];
  }
}

/** Private marking information for the guardian printable. */
export function activityMarkingLines(
  definition: ActivityDefinition,
  marking: ActivityTeachingMaterial['marking'],
): string[] {
  switch (marking.kind) {
    case 'manual':
      return ['Manual review'];
    case 'accepted':
      return marking.answers.flatMap((answer, index) => {
        const lines = answerLines(answer, definition);
        return [
          marking.answers.length === 1
            ? 'Accepted answer'
            : `Accepted answer ${index + 1}`,
          ...(lines.length ? lines : ['No entries']),
        ];
      });
    case 'group-counts':
      return 'groups' in definition.settings
        ? [
            'Expected group counts',
            ...definition.settings.groups.map(
              (group, index) =>
                `${named(group, index)}: ${marking.counts[group.id]}`,
            ),
            'Pieces outside the listed counts stay unassigned.',
          ]
        : [];
  }
}
