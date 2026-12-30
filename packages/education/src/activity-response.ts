import type {
  ActivityAnswer,
  ActivityChoiceSettings,
  ActivityDefinition,
  ActivityEvaluation,
  ActivityItem,
  ActivityNumericSettings,
  ActivityPart,
  ActivityPartAnswer,
  ActivityPlacementSettings,
  ActivityRangeSettings,
  ActivityTeachingMaterial,
  ActivityTextSettings,
} from './activity-types.js';
import {
  closeToInteger,
  id,
  integer,
  invalid,
  list,
  maxTextLength,
  number,
  optional,
  record,
  text,
  unique,
} from './activity-validation.js';

const trueFalseOptions = [
  { id: 'true', label: 'True' },
  { id: 'false', label: 'False' },
];

function valueOnRange(
  value: unknown,
  path: string,
  { min, max, step }: ActivityNumericSettings,
) {
  const parsed = number(value, path);
  if (step === undefined) {
    assertRange(parsed, path, min, max);
    return parsed;
  }
  const origin = min ?? 0;
  const ticks = (parsed - origin) / step;
  if (!Number.isSafeInteger(Math.round(ticks)) || !closeToInteger(ticks)) {
    invalid(path, `must be a multiple of ${step} from ${origin}`);
  }
  const snapped = number(origin + Math.round(ticks) * step, path);
  // Tolerate only floating point rounding at a known grid boundary.
  const epsilon = Math.min(step / 4, Math.abs(snapped) * Number.EPSILON * 8);
  assertRange(snapped, path, min, max, epsilon);
  return Math.min(max ?? Infinity, Math.max(min ?? -Infinity, snapped));
}

function assertRange(
  value: number,
  path: string,
  min?: number,
  max?: number,
  epsilon = 0,
) {
  if (min !== undefined && min - value > epsilon)
    invalid(path, `must be at least ${min}`);
  if (max !== undefined && value - max > epsilon)
    invalid(path, `must be at most ${max}`);
}

function answerRecord(
  value: unknown,
  path: string,
  kind: ActivityAnswer['kind'],
  fieldNames: string[],
) {
  const data = record(value, path, ['kind', ...fieldNames]);
  if (data.kind !== kind) invalid(`${path}.kind`, `expected ${kind}`);
  return data;
}

function textAnswer(
  value: unknown,
  path: string,
  { maxLength = maxTextLength }: ActivityTextSettings,
): ActivityPartAnswer {
  const data = answerRecord(value, path, 'text', ['text']);
  return { kind: 'text', text: text(data.text, `${path}.text`, maxLength) };
}

function numericAnswer(
  value: unknown,
  path: string,
  settings: ActivityNumericSettings,
): ActivityPartAnswer {
  const data = answerRecord(value, path, 'numeric', ['value']);
  return {
    kind: 'numeric',
    value: valueOnRange(data.value, `${path}.value`, settings),
  };
}

function selectedIds(
  value: unknown,
  path: string,
  options: ActivityItem[],
  max = options.length,
) {
  const valid = new Set(options.map(({ id }) => id));
  const ids = list(
    value,
    path,
    (choice, at) => {
      const selected = id(choice, at);
      if (!valid.has(selected)) invalid(at, 'unknown identifier');
      return selected;
    },
    { max },
  );
  unique(ids, path);
  return ids;
}

function selectionAnswer(
  value: unknown,
  path: string,
  { options }: ActivityChoiceSettings,
  single: boolean,
): ActivityPartAnswer {
  const data = answerRecord(value, path, 'selection', ['ids']);
  const ids = new Set(
    selectedIds(data.ids, `${path}.ids`, options, single ? 1 : options.length),
  );
  return {
    kind: 'selection',
    ids: options.map(({ id }) => id).filter((id) => ids.has(id)),
  };
}

function partAnswer(
  value: unknown,
  path: string,
  part: ActivityPart,
): ActivityPartAnswer {
  switch (part.kind) {
    case 'text':
      return textAnswer(value, path, part);
    case 'numeric':
      return numericAnswer(value, path, part);
    case 'selection':
      return selectionAnswer(value, path, part, true);
  }
}

function mapping<T>(
  value: unknown,
  path: string,
  items: ActivityItem[],
  parse: (value: unknown, at: string, key: string) => T,
) {
  const ids = new Set(items.map(({ id }) => id));
  const data = record(value, path);
  for (const key of Object.keys(data)) {
    if (!ids.has(key)) invalid(`${path}.${key}`, 'unknown identifier');
  }
  return Object.fromEntries(
    items.flatMap(({ id }) =>
      Object.hasOwn(data, id)
        ? [[id, parse(data[id], `${path}.${id}`, id)] as const]
        : [],
    ),
  );
}

function assignments(
  value: unknown,
  path: string,
  settings: ActivityPlacementSettings,
) {
  const counts = new Map<string, number>();
  const groups = new Map(settings.groups.map((group) => [group.id, group]));
  return mapping(value, path, settings.items, (assigned, at) => {
    const group = groups.get(id(assigned, at));
    if (!group) invalid(at, 'unknown group');
    const count = (counts.get(group.id) ?? 0) + 1;
    if (group.capacity !== undefined && count > group.capacity)
      invalid(at, `group ${group.id} is full`);
    counts.set(group.id, count);
    return group.id;
  });
}

function matches(
  value: unknown,
  path: string,
  items: ActivityItem[],
  targets: ActivityItem[],
) {
  const targetIds = new Set(targets.map(({ id }) => id));
  const occupied = new Set<string>();
  return mapping(value, path, items, (matched, at) => {
    const target = id(matched, at);
    if (!targetIds.has(target)) invalid(at, 'unknown target');
    if (occupied.has(target))
      invalid(at, `target ${target} is already occupied`);
    occupied.add(target);
    return target;
  });
}

function intervals(value: unknown, path: string, range: ActivityRangeSettings) {
  const ordered = list(value, path, (value, at) => {
    const data = record(value, at, ['start', 'end']);
    const start = valueOnRange(data.start, `${at}.start`, range);
    const end = valueOnRange(data.end, `${at}.end`, range);
    if (end <= start) invalid(`${at}.end`, 'must be after start');
    return { start, end };
  }).sort((a, b) => a.start - b.start);
  ordered.forEach(({ start }, i) => {
    if (i > 0 && start < ordered[i - 1].end)
      invalid(path, 'intervals must not overlap');
  });
  return ordered;
}

function answer(
  definition: ActivityDefinition,
  value: unknown,
  path: string,
): ActivityAnswer {
  switch (definition.component) {
    case 'short-text':
    case 'extended-writing':
      return textAnswer(value, path, definition.settings);
    case 'numeric':
    case 'number-line':
    case 'clock':
      return numericAnswer(value, path, definition.settings);
    case 'multipart': {
      const data = answerRecord(value, path, 'multipart', ['parts']);
      const partsById = new Map(
        definition.settings.parts.map((part) => [part.id, part]),
      );
      const parts = mapping(
        data.parts,
        `${path}.parts`,
        definition.settings.parts,
        (value, at, key) => {
          const part = partsById.get(key);
          if (!part) invalid(at, 'unknown part');
          return partAnswer(value, at, part);
        },
      );
      return { kind: 'multipart', parts };
    }
    case 'true-false':
      return selectionAnswer(value, path, { options: trueFalseOptions }, true);
    case 'symbol':
    case 'single-choice':
      return selectionAnswer(value, path, definition.settings, true);
    case 'multi-choice':
    case 'highlight':
    case 'map-regions':
      return selectionAnswer(value, path, definition.settings, false);
    case 'matching':
    case 'word-bank':
    case 'blanks':
    case 'punctuation':
    case 'shape-placement':
    case 'diagram-labels': {
      const data = answerRecord(value, path, 'matches', ['matches']);
      const { items, targets } = definition.settings;
      return {
        kind: 'matches',
        matches: matches(data.matches, `${path}.matches`, items, targets),
      };
    }
    case 'sorting':
    case 'counters':
    case 'equal-groups':
    case 'bundles-of-ten':
    case 'classification': {
      const data = answerRecord(value, path, 'placement', ['placements']);
      return {
        kind: 'placement',
        placements: assignments(
          data.placements,
          `${path}.placements`,
          definition.settings,
        ),
      };
    }
    case 'sequencing':
    case 'sentence':
    case 'spelling':
    case 'process-order': {
      const data = answerRecord(value, path, 'sequence', ['ids']);
      return {
        kind: 'sequence',
        ids: selectedIds(data.ids, `${path}.ids`, definition.settings.items),
      };
    }
    case 'fraction-bar': {
      const data = answerRecord(value, path, 'segments', ['indices']);
      const { segments } = definition.settings;
      const indices = list(
        data.indices,
        `${path}.indices`,
        (index, at) => integer(index, at, 0, segments - 1),
        { max: segments },
      );
      unique(indices, `${path}.indices`);
      return { kind: 'segments', indices: indices.sort((a, b) => a - b) };
    }
    case 'time-strip': {
      const data = answerRecord(value, path, 'intervals', ['intervals']);
      return {
        kind: 'intervals',
        intervals: intervals(
          data.intervals,
          `${path}.intervals`,
          definition.settings,
        ),
      };
    }
    case 'map-point': {
      const data = answerRecord(value, path, 'point', ['x', 'y']);
      const range = { min: 0, max: 100, step: definition.settings.step ?? 1 };
      return {
        kind: 'point',
        x: valueOnRange(data.x, `${path}.x`, range),
        y: valueOnRange(data.y, `${path}.y`, range),
      };
    }
  }
}

/** Validate against an already-normalized definition, preserving submitted identities. */
export function normalizeActivityAnswer(
  definition: ActivityDefinition,
  input: unknown,
): ActivityAnswer {
  return answer(definition, input, 'answer');
}

function groupCounts(
  value: unknown,
  path: string,
  { items, groups }: ActivityPlacementSettings,
) {
  const data = record(
    value,
    path,
    groups.map(({ id }) => id),
  );
  const counts = Object.fromEntries(
    groups.map(
      ({ id, capacity }) =>
        [
          id,
          integer(
            data[id],
            `${path}.${id}`,
            0,
            Math.min(capacity ?? items.length, items.length),
          ),
        ] as const,
    ),
  );
  if (
    Object.values(counts).reduce((sum, count) => sum + count, 0) > items.length
  ) {
    invalid(path, 'cannot place more items than are available');
  }
  return counts;
}

function marking(
  definition: ActivityDefinition,
  value: unknown,
  path: string,
): ActivityTeachingMaterial['marking'] {
  const data = record(value, path);
  switch (data.kind) {
    case 'manual':
      record(value, path, ['kind']);
      return { kind: data.kind };
    case 'accepted':
      record(value, path, ['kind', 'answers']);
      return {
        kind: data.kind,
        answers: list(
          data.answers,
          `${path}.answers`,
          (value, at) => answer(definition, value, at),
          { min: 1, max: 50 },
        ),
      };
    case 'group-counts':
      record(value, path, ['kind', 'counts']);
      if (
        definition.component !== 'equal-groups' &&
        definition.component !== 'bundles-of-ten' &&
        definition.component !== 'counters'
      ) {
        invalid(
          `${path}.kind`,
          'group counts require counters, equal groups, or bundles of ten',
        );
      }
      return {
        kind: data.kind,
        counts: groupCounts(data.counts, `${path}.counts`, definition.settings),
      };
    default:
      return invalid(
        `${path}.kind`,
        'expected manual, accepted, or group-counts',
      );
  }
}

/** Validate private marking and help against the authored activity. */
export function normalizeActivityTeachingMaterial(
  definition: ActivityDefinition,
  input: unknown,
): ActivityTeachingMaterial {
  const path = 'teachingMaterial';
  const data = record(input, path, [
    'marking',
    'hints',
    'workedSolution',
    'followUps',
  ]);
  const material: ActivityTeachingMaterial = {
    marking: marking(definition, data.marking, `${path}.marking`),
    ...optional(data, 'hints', path, (value, at) =>
      list(value, at, text, { max: 20 }),
    ),
    ...optional(data, 'workedSolution', path, text),
    ...optional(data, 'followUps', path, (value, at) => {
      const data = record(value, at, [
        'sameLessonQuestionRevisionId',
        'laterQuestionRevisionId',
      ]);
      const sameLessonQuestionRevisionId = id(
        data.sameLessonQuestionRevisionId,
        `${at}.sameLessonQuestionRevisionId`,
      );
      const laterQuestionRevisionId = id(
        data.laterQuestionRevisionId,
        `${at}.laterQuestionRevisionId`,
      );
      if (sameLessonQuestionRevisionId === laterQuestionRevisionId)
        invalid(
          `${at}.laterQuestionRevisionId`,
          'must refer to a different question revision',
        );
      return { sameLessonQuestionRevisionId, laterQuestionRevisionId };
    }),
  };
  if (material.marking.kind === 'manual') {
    if (material.hints?.length)
      invalid(`${path}.hints`, 'prepared hints require automatic marking');
    if (material.workedSolution)
      invalid(
        `${path}.workedSolution`,
        'a worked solution requires automatic marking',
      );
  }
  if (material.followUps && !material.workedSolution) {
    invalid(
      `${path}.followUps`,
      'follow-up practice requires a worked solution',
    );
  }
  return material;
}

/** Evaluate a submitted answer without modifying it or exposing the private material. */
export function evaluateActivityAnswer(
  definition: ActivityDefinition,
  submission: ActivityAnswer,
  teachingMaterial?: ActivityTeachingMaterial | null,
): ActivityEvaluation {
  const normalized = normalizeActivityAnswer(definition, submission);
  if (!teachingMaterial) return 'ungraded';
  const { marking } = normalizeActivityTeachingMaterial(
    definition,
    teachingMaterial,
  );
  switch (marking.kind) {
    case 'manual':
      return 'ungraded';
    case 'accepted': {
      const submitted = JSON.stringify(normalized);
      return marking.answers.some(
        (accepted) => JSON.stringify(accepted) === submitted,
      )
        ? 'correct'
        : 'incorrect';
    }
    case 'group-counts': {
      if (normalized.kind !== 'placement')
        invalid('answer.kind', 'group counts require a placement answer');
      const actual = new Map<string, number>();
      for (const groupId of Object.values(normalized.placements)) {
        actual.set(groupId, (actual.get(groupId) ?? 0) + 1);
      }
      return Object.entries(marking.counts).every(
        ([groupId, count]) => (actual.get(groupId) ?? 0) === count,
      )
        ? 'correct'
        : 'incorrect';
    }
  }
}
