import assert from 'node:assert/strict';
import test from 'node:test';
import { validateEqualTemplates } from './check-equal-message-templates.mjs';
const row = { package: 'example', key: 'example.brand', en: 'SMRT', es: 'SMRT', classification: 'locale-neutral', rationale: 'The displayed registered product brand retains its exact name in both locales.' };
test('equal-template evidence must cover exact tuples without stale or duplicate dispositions', () => {
  const check = (rows, actual = [row]) => validateEqualTemplates(actual, { schemaVersion: 1, rows });
  assert.equal(check([row]), 1);
  assert.throws(() => check([]), /Unreviewed/);
  assert.throws(() => check([row, row]), /Duplicate/);
  assert.throws(() => check([{ ...row, es: 'Changed' }]), /Unknown or changed/);
  assert.throws(() => check([{ ...row, package: 'other' }]), /Unknown or changed/);
  assert.throws(() => check([{ ...row, rationale: 'same' }]), /Incomplete/);
  assert.throws(() => check([{ ...row, classification: 'translated' }]), /Incomplete/);
  assert.throws(() => check([row], [row, row]), /Duplicate actual/);
});
