import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fieldSpanishMessages } from '../src/i18n/field-catalog.es.ts';
import { fieldEnglishMessages } from '../src/i18n/field-messages.ts';

const key = (model, field) => `education.fields.${model}.${field}.label`;

test('education field catalogs cover the same concrete stock identities', () => {
  const english = Object.keys(fieldEnglishMessages).sort();
  assert.deepEqual(Object.keys(fieldSpanishMessages).sort(), english);
  assert.equal(english.length, 959);
  assert.equal(new Set(english.map((value) => value.split('.')[2])).size, 99);
  for (const identity of english) {
    assert.match(identity, /^education\.fields\.[A-Z]\w*\.[a-z]\w*\.label$/);
    for (const catalog of [fieldEnglishMessages, fieldSpanishMessages]) {
      assert.equal(typeof catalog[identity], 'string');
      assert.ok(catalog[identity].trim());
      assert.notEqual(catalog[identity], identity);
    }
    assert.deepEqual(
      fieldSpanishMessages[identity].match(/\{[^{}]+\}/g) ?? [],
      fieldEnglishMessages[identity].match(/\{[^{}]+\}/g) ?? [],
    );
  }
});

test('labels distinguish school level, evaluation scores, and authoring content', () => {
  const expected = [
    ['CourseGenerationBriefRecord', 'grade', 'Grade level', 'Nivel escolar'],
    ['Grade', 'score', 'Score', 'Puntuación'],
    ['CatalogResource', 'grades', 'Grade levels', 'Niveles escolares'],
    ['QuestionRevision', 'prompt', 'Question prompt', 'Enunciado de la pregunta'],
    ['QuestionRevision', 'answerKeyJson', 'Answer key (JSON)', 'Solucionario (JSON)'],
    ['QuestionRevision', 'rubricJson', 'Rubric (JSON)', 'Rúbrica (JSON)'],
    ['GroupRevisionComment', 'body', 'Comment', 'Comentario'],
    ['Lesson', 'body', 'Body', 'Contenido'],
    ['TutorSession', 'voiceConsent', 'Voice consent', 'Consentimiento para el uso de voz'],
  ];
  for (const [model, field, english, spanish] of expected) {
    assert.equal(fieldEnglishMessages[key(model, field)], english);
    assert.equal(fieldSpanishMessages[key(model, field)], spanish);
  }
});

test('inherited fields remain addressable through each registered concrete class', () => {
  for (const model of ['Course', 'ExternalCourse', 'AuthoredCourse']) {
    assert.equal(fieldEnglishMessages[key(model, 'title')], 'Title');
    assert.equal(fieldSpanishMessages[key(model, 'title')], 'Título');
  }
  for (const model of ['Submission', 'ScannedSubmission', 'ExternalCompletion', 'Attestation']) {
    assert.equal(fieldSpanishMessages[key(model, 'submittedAt')], 'Fecha de entrega');
  }
  assert.equal(Object.hasOwn(fieldSpanishMessages, key('Course', 'videoUrl')), false);
  assert.equal(fieldSpanishMessages[key('Video', 'videoUrl')], 'URL del vídeo');
});

test('catalog membership does not claim host identities, machine values, or learning content', () => {
  for (const catalog of [fieldEnglishMessages, fieldSpanishMessages]) {
    for (const unknown of [
      'host.fields.Course.title.label',
      'education.fields.HostCourse.title.label',
      'education.fields.Course.hostField.label',
      'education.fields.Course.title.description',
      'short-answer',
      'personal-use-copy',
      'What is 2 + 2?',
      'The answer is four.',
    ]) {
      assert.equal(Object.hasOwn(catalog, unknown), false);
    }
  }
});
