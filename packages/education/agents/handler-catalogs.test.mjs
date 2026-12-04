import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { interfaceSpanishMessages as es } from '../src/i18n/handler-catalog.es.ts';
import { interfaceEnglishMessages as en } from '../src/i18n/handler-messages.ts';

const require = createRequire(import.meta.url);
const capturedSubmission = Object.freeze({
  id: 'submission-id',
  status: 'captured',
  title: 'Stored learner title',
});
class LessonWorkService {
  withExecutor(_db, work) {
    return work(this);
  }
  async getSubmission() {
    return capturedSubmission;
  }
  async getWorkAttemptBySubmission() {
    return { activityId: 'activity-id' };
  }
  async getWorkQuestionContext() {
    return { kind: 'same_capture', questions: [] };
  }
}

// Unit boundary: evaluate the actual registrations; service/persistence imports
// stay mocked because factory creation must not require a database or providers.
function load(
  file,
  source = readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8'),
) {
  const output = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  const exports = {};
  const imports = new Proxy(
    {
      LessonWorkService,
      WORK_MATH_VOCABULARY: { id: 'test-vocabulary', concepts: [] },
      QUESTION_EXTRACTION_ARGS_SCHEMA: {
        type: 'object',
        additionalProperties: false,
      },
      registerPermissionDefinitions() {},
    },
    { get: (values, name) => values[name] ?? (() => {}) },
  );
  runInNewContext(
    output,
    {
      exports,
      require: (name) => (name === 'node:crypto' ? require(name) : imports),
    },
    { filename: file },
  );
  return exports;
}
const intake = load('ingestion.ts');
const extraction = load('question-extraction-ingestion.ts');
const photo = load('workbook-photo-ingestion.ts');
const request = {
  tenantId: 'tenant-id',
  actorUserId: 'guardian-id',
  learnerId: 'learner-id',
  enrollmentId: 'enrollment-id',
};
function handlers() {
  const standard = intake.educationIntakeHandlers({
    submissions: new LessonWorkService(),
    request,
    submissionId: 'submission-id',
  });
  const workbook = intake.educationIntakeHandlers({
    submissions: new LessonWorkService(),
    request,
    submissionId: 'submission-id',
    lessonActivityId: 'activity-id',
  });
  return {
    assignment: standard[0],
    standard: standard[1],
    workbook: workbook[1],
    extraction: extraction.educationQuestionExtractionHandler({
      extractions: {},
      request,
    }),
    photo: photo.workbookPhotoIntakeHandlers({ workbooks: {}, request })[0],
  };
}
function canonicalDigest(handler) {
  const {
    labelKey: _label,
    descriptionKey: _description,
    candidateLabelKey: _candidate,
    ...canonical
  } = handler;
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}
// Baseline registrations before #5889, evaluated with the same unit import
// fixtures (including the imported question-extraction schema). Inline schemas,
// provider descriptions, operations, versions and capabilities remain unchanged.
// Integration separately verifies real generation snapshots and their digests.
const canonicalHashes = {
  assignment:
    'c08f67794f315bdccc14b1a9f8f118c94e199ff594c89a5d38ab0b62e65fcbb0',
  standard: '49d239d36d8fae248185d4675966c9aac9df9bd2bd8ab8944ec4638183558655',
  workbook: '8af1f2f3e46258ce7580481bb83109f1b393c605ad3fa9f924020ba75b4568d7',
  extraction:
    '8e2b079b865b444a15b8a862e19dbde064f0fcbf303cae6987c45eacb626beb6',
  photo: '779213fe75bf59b984fd4b55847ede1b8f9c45038a2a7ad2e059b19c582772c7',
};

test('all ten reviewer messages have exact bilingual identity and placeholder parity', () => {
  assert.equal(Object.keys(en).length, 10);
  assert.deepEqual(Object.keys(es).sort(), Object.keys(en).sort());
  for (const key of Object.keys(en)) {
    assert.ok(en[key].trim());
    assert.ok(es[key].trim());
    assert.notEqual(es[key], en[key]);
    assert.deepEqual(
      es[key].match(/\{[^{}]+\}/g) ?? [],
      en[key].match(/\{[^{}]+\}/g) ?? [],
    );
  }
  assert.equal(
    es['education.handlers.extract_questions.label'],
    'Extraer preguntas',
  );
  assert.match(
    es['education.handlers.review_submission.workbook.description'],
    /sin evaluar/,
  );
  assert.match(
    es['education.handlers.review_submission.standard.description'],
    /tutor legal autorizado/,
  );
  assert.equal(
    Object.hasOwn(es, 'education.handlers.host_custom.label'),
    false,
  );
  assert.equal(Object.hasOwn(es, 'Stored learner title'), false);
});

test('actual factory registrations select known keys and both review variants', () => {
  const registered = handlers();
  const selected = new Set();
  for (const handler of Object.values(registered)) {
    assert.equal(Object.hasOwn(en, handler.labelKey), true);
    assert.equal(Object.hasOwn(en, handler.descriptionKey), true);
    selected.add(handler.labelKey);
    selected.add(handler.descriptionKey);
    if (handler.candidateLabelKey) selected.add(handler.candidateLabelKey);
  }
  assert.deepEqual([...selected].sort(), Object.keys(en).sort());
  assert.equal(
    registered.standard.descriptionKey,
    'education.handlers.review_submission.standard.description',
  );
  assert.equal(
    registered.workbook.descriptionKey,
    'education.handlers.review_submission.workbook.description',
  );
  assert.equal(
    registered.photo.id,
    '@happyvertical/smrt-education:identify-workbook-photo',
  );
  assert.equal(
    registered.photo.labelKey,
    'education.handlers.identify_workbook_photo.label',
  );
});

test('both stock review registrations declare the same required untitled Submission argument', () => {
  const { standard, workbook } = handlers();
  for (const handler of [standard, workbook]) {
    assert.equal(handler.id, '@happyvertical/smrt-education:review-submission');
    assert.equal(handler.version, '1');
    assert.equal(handler.labelKey, 'education.handlers.review_submission.label');
    assert.equal(
      handler.candidateLabelKey,
      'education.handlers.review_submission.current_attempt',
    );
    assert.equal(handler.operation.model, '@happyvertical/smrt-education:Grade');
    assert.equal(handler.operation.action, 'create');
    assert.equal(handler.operation.version, '1');
    assert.ok(handler.argsSchema.required.includes('submissionId'));
    const field = handler.argsSchema.properties.submissionId;
    assert.deepEqual(Object.keys(field).sort(), ['maxLength', 'minLength', 'type']);
    assert.equal(field.type, 'string');
    assert.equal(field.minLength, 1);
    assert.equal(field.maxLength, 64);
    const reference = handler.discovery.references.submissionId;
    assert.equal(reference.kind, 'candidate');
    assert.equal(reference.model, '@happyvertical/smrt-education:Submission');
  }
});

test('presentation hints preserve registration data under the same import fixtures', () => {
  for (const [name, handler] of Object.entries(handlers())) {
    assert.equal(canonicalDigest(handler), canonicalHashes[name], name);
  }
  const workbook = handlers().workbook;
  assert.equal(
    workbook.argsSchema.properties.layout.examples[0].sections[0].label,
    'Visible heading',
  );
  assert.match(
    workbook.description,
    /Historical IDs indicate correspondence, never current answers/,
  );
});

test('actual candidate callback preserves canonical caption and captured record data', async () => {
  const registered = handlers();
  const context = {
    scope: { tenantId: request.tenantId, actorId: request.actorUserId },
    policy: { requireReview: true },
    db: {},
  };
  for (const handler of [registered.standard, registered.workbook]) {
    const page = await handler.discovery.candidates('', context, { limit: 20 });
    assert.equal(page.items[0].label, en[handler.candidateLabelKey]);
    assert.equal(
      page.items[0].label,
      'Current captured attempt (guardian review required).',
    );
    assert.equal(page.items[0].id, 'submission-id');
    assert.equal(Object.hasOwn(page.items[0], 'labelKey'), false);
    assert.equal(Object.hasOwn(page.items[0], 'title'), false);
    assert.equal(
      (await new LessonWorkService().getSubmission()).title,
      'Stored learner title',
    );
  }
});
