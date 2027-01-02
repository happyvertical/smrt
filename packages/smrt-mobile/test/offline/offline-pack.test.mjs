import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import fixture from './offline-pack.json' with { type: 'json' };

// These portable cases document the inputs and expected output for a pack
// loader. Verify their consistency without shipping an implementation.
test('pack integrity covers the exact received manifest bytes', () => {
  const digest = (text) => createHash('sha256').update(text).digest('hex');
  assert.equal(digest(fixture.manifest), fixture.sha256);
  assert.notEqual(digest(`${fixture.manifest} `), fixture.sha256);
});

test('requested, fallback and original text retain review provenance', () => {
  const { language, bundles, cases } = fixture;
  const requested = language.requestedLocales[0];
  const fallback = language.fallbackLocale;
  const byLocale = new Map(bundles.map((bundle) => [bundle.locale, bundle]));
  assert.deepEqual(cases.map(({ key }) => key), ['title', 'warning', 'note']);
  for (const { key, sourceText, ...expected } of cases) {
    const bundle = [byLocale.get(requested), byLocale.get(fallback)].find(
      (candidate) => candidate?.strings[key],
    );
    const ref = bundle?.sourceRefs?.[key];
    assert.deepEqual(
      {
        text: bundle?.strings[key] ?? sourceText,
        locale: bundle?.locale ?? language.defaultLocale ?? fallback,
        reviewState: ref?.reviewState ?? bundle?.reviewState ?? 'missing',
        fallbackReason: ref?.fallbackReason ?? (bundle ? '' : 'source_text'),
        safetyCritical: ref?.safetyCritical ?? false,
        usedFallback: bundle?.locale !== requested || ref?.reviewState === 'source_fallback',
      },
      expected,
      key,
    );
  }
});
