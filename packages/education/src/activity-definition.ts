import type {
  ActivityComponent,
  ActivityDefinition,
  ActivityGroup,
  ActivityItem,
  ActivityNumericSettings,
  ActivityPart,
  ActivityRangeSettings,
  ActivityTextSettings,
} from './activity-types.js';
import {
  closeToInteger,
  id,
  integer,
  invalid,
  list,
  maxItems,
  maxTextLength,
  number,
  optional,
  record,
  text,
} from './activity-validation.js';

export const ACTIVITY_COMPONENTS = [
  'short-text',
  'extended-writing',
  'numeric',
  'symbol',
  'multipart',
  'single-choice',
  'multi-choice',
  'true-false',
  'matching',
  'sorting',
  'sequencing',
  'word-bank',
  'blanks',
  'sentence',
  'spelling',
  'punctuation',
  'highlight',
  'number-line',
  'fraction-bar',
  'counters',
  'equal-groups',
  'bundles-of-ten',
  'clock',
  'time-strip',
  'shape-placement',
  'diagram-labels',
  'classification',
  'process-order',
  'map-regions',
  'map-point',
] as const satisfies readonly ActivityComponent[];

const components = new Set<unknown>(ACTIVITY_COMPONENTS);
const numericFields = ['min', 'max', 'step', 'unit'];
function item(value: unknown, path: string): ActivityItem {
  const data = record(value, path, ['id', 'label']);
  return {
    id: id(data.id, `${path}.id`),
    label: text(data.label, `${path}.label`, 1000),
  };
}

function group(value: unknown, path: string): ActivityGroup {
  const data = record(value, path, ['id', 'label', 'capacity']);
  return {
    ...item({ id: data.id, label: data.label }, path),
    ...optional(data, 'capacity', path, (value, at) =>
      integer(value, at, 1, maxItems),
    ),
  };
}

function items<T extends ActivityItem>(
  value: unknown,
  path: string,
  parse: (value: unknown, at: string) => T,
) {
  const entries = list(value, path, parse, { min: 1, max: maxItems });
  const seen = new Set<string>();
  entries.forEach(({ id }, index) => {
    if (seen.has(id)) invalid(`${path}[${index}].id`, 'duplicate identifier');
    seen.add(id);
  });
  return entries;
}

function textSettings(
  data: Record<string, unknown>,
  path: string,
): ActivityTextSettings {
  return optional(data, 'maxLength', path, (value, at) =>
    integer(value, at, 1, maxTextLength),
  );
}

function numericSettings(
  data: Record<string, unknown>,
  path: string,
): ActivityNumericSettings {
  const min =
    data.min === undefined ? undefined : number(data.min, `${path}.min`);
  const max =
    data.max === undefined ? undefined : number(data.max, `${path}.max`);
  const step =
    data.step === undefined ? undefined : number(data.step, `${path}.step`);
  if (min !== undefined && max !== undefined && max < min)
    invalid(`${path}.max`, 'must be at least min');
  if (step !== undefined && step <= 0)
    invalid(`${path}.step`, 'must be greater than zero');
  return {
    ...(min === undefined ? {} : { min }),
    ...(max === undefined ? {} : { max }),
    ...(step === undefined ? {} : { step }),
    ...optional(data, 'unit', path, (value, at) => text(value, at, 80)),
  };
}

function rangeSettings(
  data: Record<string, unknown>,
  path: string,
  clock: boolean,
): ActivityRangeSettings {
  const parsed = numericSettings(data, path);
  const min = number(parsed.min, `${path}.min`);
  const max = number(parsed.max, `${path}.max`);
  const step = number(parsed.step, `${path}.step`);
  const ticks = (max - min) / step;
  if (ticks < 1 || ticks > 10_000 || !closeToInteger(ticks)) {
    invalid(
      `${path}.step`,
      'must divide the range into 1 to 10,000 equal steps',
    );
  }
  if (clock) {
    integer(min, `${path}.min`, 0, 1439);
    integer(max, `${path}.max`, 0, 1439);
    integer(step, `${path}.step`, 1, 1439);
  }
  return { ...parsed, min, max, step };
}

function part(value: unknown, path: string): ActivityPart {
  const data = record(value, path);
  const base = item({ id: data.id, label: data.label }, path);
  switch (data.kind) {
    case 'text':
      return {
        ...base,
        kind: data.kind,
        ...textSettings(
          record(value, path, ['id', 'label', 'kind', 'maxLength']),
          path,
        ),
      };
    case 'numeric':
      return {
        ...base,
        kind: data.kind,
        ...numericSettings(
          record(value, path, ['id', 'label', 'kind', ...numericFields]),
          path,
        ),
      };
    case 'selection': {
      record(value, path, ['id', 'label', 'kind', 'options']);
      return {
        ...base,
        kind: data.kind,
        options: items(data.options, `${path}.options`, item),
      };
    }
    default:
      return invalid(`${path}.kind`, 'expected text, numeric, or selection');
  }
}

function settings(
  component: ActivityComponent,
  value: unknown,
  path: string,
): ActivityDefinition['settings'] {
  switch (component) {
    case 'short-text':
    case 'extended-writing':
      return textSettings(record(value, path, ['maxLength']), path);
    case 'numeric':
      return numericSettings(record(value, path, numericFields), path);
    case 'symbol':
    case 'single-choice':
    case 'multi-choice':
    case 'highlight':
    case 'map-regions': {
      const data = record(value, path, ['options']);
      return { options: items(data.options, `${path}.options`, item) };
    }
    case 'true-false':
      record(value, path, []);
      return {};
    case 'multipart': {
      const data = record(value, path, ['parts']);
      return { parts: items(data.parts, `${path}.parts`, part) };
    }
    case 'matching':
    case 'word-bank':
    case 'blanks':
    case 'punctuation':
    case 'shape-placement':
    case 'diagram-labels': {
      const data = record(value, path, ['items', 'targets']);
      return {
        items: items(data.items, `${path}.items`, item),
        targets: items(data.targets, `${path}.targets`, item),
      };
    }
    case 'sorting':
    case 'counters':
    case 'equal-groups':
    case 'bundles-of-ten':
    case 'classification': {
      const data = record(value, path, ['items', 'groups']);
      return {
        items: items(data.items, `${path}.items`, item),
        groups: items(data.groups, `${path}.groups`, group),
      };
    }
    case 'sequencing':
    case 'sentence':
    case 'spelling':
    case 'process-order': {
      const data = record(value, path, ['items']);
      return { items: items(data.items, `${path}.items`, item) };
    }
    case 'number-line':
    case 'clock':
    case 'time-strip':
      return rangeSettings(
        record(value, path, numericFields),
        path,
        component === 'clock',
      );
    case 'fraction-bar': {
      const data = record(value, path, ['segments']);
      return {
        segments: integer(data.segments, `${path}.segments`, 1, maxItems),
      };
    }
    case 'map-point': {
      const data = record(value, path, ['step']);
      return optional(data, 'step', path, (value, at) => {
        const step = integer(value, at, 1, 100);
        if (100 % step !== 0) invalid(at, 'must divide 100 evenly');
        return step;
      });
    }
  }
}

function context(
  value: unknown,
  path: string,
): NonNullable<ActivityDefinition['context']> {
  const data = record(value, path, ['text', 'figure']);
  if (data.text === undefined && data.figure === undefined)
    invalid(path, 'expected text or a figure');
  return {
    ...optional(data, 'text', path, text),
    ...optional(data, 'figure', path, (value, at) => {
      const figure = record(value, at, ['assetId', 'alt']);
      return {
        assetId: id(figure.assetId, `${at}.assetId`),
        alt: text(figure.alt, `${at}.alt`),
      };
    }),
  };
}

/** Validate an author-supplied activity and return a detached, JSON-compatible value. */
export function normalizeActivityDefinition(
  input: unknown,
): ActivityDefinition {
  const path = 'activity';
  const data = record(input, path, [
    'version',
    'component',
    'componentVersion',
    'instructions',
    'theme',
    'context',
    'paper',
    'settings',
  ]);
  if (data.version !== 1)
    invalid(`${path}.version`, 'unsupported activity format version');
  if (!components.has(data.component))
    invalid(`${path}.component`, 'unsupported activity component');
  if (data.componentVersion !== 1)
    invalid(`${path}.componentVersion`, 'unsupported component version');
  const component = data.component as ActivityComponent;
  const paper = record(data.paper, `${path}.paper`, [
    'reference',
    'instructions',
  ]);
  return {
    version: 1,
    component,
    componentVersion: 1,
    instructions: text(data.instructions, `${path}.instructions`),
    ...optional(data, 'theme', path, (value, at) => {
      const theme = record(value, at, ['id', 'revision']);
      return {
        id: id(theme.id, `${at}.id`),
        revision: id(theme.revision, `${at}.revision`),
      };
    }),
    ...optional(data, 'context', path, context),
    paper: {
      reference: text(paper.reference, `${path}.paper.reference`, 1000),
      instructions: text(paper.instructions, `${path}.paper.instructions`),
    },
    settings: settings(component, data.settings, `${path}.settings`),
  } as ActivityDefinition;
}
