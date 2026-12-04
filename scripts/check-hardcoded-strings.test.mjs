import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';
import { applyBaseline, isInterfaceSource, findingKey, findViolations } from './check-hardcoded-strings.mjs';

for (const expression of [
  '{#each [{ key: "first" }, { key: "second", nested: { value: 1 } }] as field}',
  '{render({ nested: [{ label: "internal words" }] })}',
  '{#if value === "}" && other === "{ internal words"}',
  "{value === 'escaped \\' } internal words'}",
  '{`outer ${JSON.stringify({ label: `nested ${value}` })} internal words`}',
  '{render(/* } internal words */ { value: 1 })}',
  '{render(// } internal words\n { value: 1 })}',
  '{/}/.test(value) ? "internal words" : ""}',
  '{@const value = { label: "internal words" }}',
  '{:else if value === "} internal words"}',
  '{/each}',
  '{"<!-- } internal words -->"}',
]) {
  test(`ignores complete expression ${expression}`, () => {
    assert.deepEqual(
      findViolations(
        `<div>${expression}</div><p>Real nearby prose</p><input title="Actual title">`,
      ),
      [
        {
          line: expression.split('\n').length,
          kind: 'text',
          text: 'Real nearby prose',
        },
        {
          line: expression.split('\n').length,
          kind: 'title',
          text: 'Actual title',
        },
      ],
    );
  });
}

test('preserves lines around multiline expressions, comments, script and style', () => {
  const source =
    '<script>const x = "ignored words";</script>\n<style>/* ignored words */</style>\n<!-- ignored words { -->\n{#each [\n {key: "first"},\n {key: "second"}\n] as field}\n<p>Actual prose here</p>\n<input\n aria-label="Actual label"\n placeholder="Enter name"\n alt="Picture">';
  assert.deepEqual(findViolations(source), [
    { line: 8, kind: 'text', text: 'Actual prose here' },
    { line: 11, kind: 'placeholder', text: 'Enter name' },
    { line: 12, kind: 'alt', text: 'Picture' },
    { line: 10, kind: 'aria-label', text: 'Actual label' },
  ]);
});

test('retains real prose after malformed expressions', () => {
  for (const expression of ['{value', '{"unterminated']) {
    assert.ok(
      findViolations(`${expression}<p>Visible actual prose</p>`).some(
        (v) => v.text === 'Visible actual prose',
      ),
    );
  }
});

test('QuoteEditor nested field arrays are not prose', () => {
  const source = readFileSync(
    new URL(
      '../packages/commerce/src/svelte/components/QuoteEditor.svelte',
      import.meta.url,
    ),
    'utf8',
  );
  assert.deepEqual(findViolations(source), []);
});

for (const externalAcorn of [false, true]) {
  test(`CLI retains strict enforcement with ${externalAcorn ? 'external' : 'workspace'} Acorn`, () => {
    const root = mkdtempSync(
      join(process.env.CI_TEST_TMPDIR ?? tmpdir(), 'scanner-'),
    );
    try {
      mkdirSync(join(root, 'scripts'));
      mkdirSync(join(root, 'packages/commerce/src'), { recursive: true });
      copyFileSync(
        new URL('./check-hardcoded-strings.mjs', import.meta.url),
        join(root, 'scripts/check-hardcoded-strings.mjs'),
      );
      if (!externalAcorn) {
        symlinkSync(
          new URL('../node_modules', import.meta.url).pathname,
          join(root, 'node_modules'),
          'dir',
        );
      }
      writeFileSync(join(root, 'scripts/hardcoded-strings-baseline.json'), '{}');
      const fixture = join(root, 'packages/commerce/src/+page.svelte');
      const expression =
        '{#each [{key: "a"}, {key: "b"}] as field}{field.key}{/each}';
      writeFileSync(fixture, expression + '<p>Actual visible prose</p>');
      const canonicalRoot = realpathSync(root);
      const aliasRoot = join(root, 'symlinked-root');
      symlinkSync(canonicalRoot, aliasRoot, 'dir');
      const run = (invocationRoot) =>
        spawnSync(
          process.execPath,
          [join(invocationRoot, 'scripts/check-hardcoded-strings.mjs')],
          {
            encoding: 'utf8',
            env: {
              ...process.env,
              SMRT_ACORN_PATH: externalAcorn
                ? fileURLToPath(import.meta.resolve('acorn'))
                : '',
            },
          },
        );
      for (const invocationRoot of [canonicalRoot, aliasRoot]) {
        const result = run(invocationRoot);
        assert.equal(result.status, 1, invocationRoot);
        assert.match(result.stderr, /Actual visible prose/);
        assert.doesNotMatch(result.stderr, /as field/);
      }
      const imported = spawnSync(
        process.execPath,
        [
          '--input-type=module',
          '-e',
          `const { findViolations } = await import(${JSON.stringify(pathToFileURL(join(aliasRoot, 'scripts/check-hardcoded-strings.mjs')).href)}); console.log(JSON.stringify(findViolations('<p>Imported visible prose</p>')));`,
        ],
        {
          encoding: 'utf8',
          env: {
            ...process.env,
            SMRT_ACORN_PATH: externalAcorn
              ? fileURLToPath(import.meta.resolve('acorn'))
              : '',
          },
        },
      );
      assert.equal(imported.status, 0);
      assert.equal(imported.stderr, '');
      assert.deepEqual(JSON.parse(imported.stdout), [
        { line: 1, kind: 'text', text: 'Imported visible prose' },
      ]);
      writeFileSync(fixture, expression);
      for (const invocationRoot of [canonicalRoot, aliasRoot]) {
        const result = run(invocationRoot);
        assert.equal(result.status, 0, invocationRoot);
        assert.match(result.stdout, /no new hardcoded UI strings found/);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
}


test('detects single-word actions, Unicode text and both accessible-attribute quotes', () => {
  assert.deepEqual(findViolations(`<button>Save</button><p>Guardar</p><span>保存</span><input aria-label='Nombre' ariaLabel="Nombre completo" title="Hola > aquí">`), [
    { line: 1, kind: 'text', text: 'Save' },
    { line: 1, kind: 'text', text: 'Guardar' },
    { line: 1, kind: 'text', text: '保存' },
    { line: 1, kind: 'title', text: 'Hola > aquí' },
    { line: 1, kind: 'aria-label', text: 'Nombre' },
    { line: 1, kind: 'ariaLabel', text: 'Nombre completo' },
  ]);
  assert.deepEqual(findViolations('<input data-title="internal" aria-labelledby="name"><span>{t(M.save)}</span>'), []);
});

test('legacy budget cannot hide new copy, new files or additional occurrences', () => {
  const old = { rel: 'packages/users/src/old.svelte', kind: 'text', text: 'Legacy' };
  const baseline = { [findingKey(old)]: 1 };
  const fresh = [{ ...old, text: 'New' }, { ...old, rel: 'packages/users/src/+page.svelte' }, old];
  assert.deepEqual(applyBaseline([old, ...fresh], baseline), { fresh, stale: [] });
  assert.deepEqual(applyBaseline([], baseline).stale, [findingKey(old)]);
});

test('attribute delimiters preserve apostrophes and opposite quotes', () => {
  assert.deepEqual(findViolations(`<input title="L'utilisateur" aria-label='Say "hello"'>`), [
    { line: 1, kind: 'title', text: "L'utilisateur" },
    { line: 1, kind: 'aria-label', text: 'Say "hello"' },
  ]);
});

test('moving or reformatting markup never gives an extra legacy allowance', () => {
  const rel = 'packages/example/src/+page.svelte';
  const original = findViolations('<button>Legacy action</button>').map((hit) => ({ rel, ...hit }));
  const baseline = { [findingKey(original[0])]: 1 };
  const duplicated = findViolations('\n\n<button>Legacy action</button>\n<button>Legacy action</button>').map((hit) => ({ rel, ...hit }));
  assert.equal(applyBaseline(duplicated, baseline).fresh.length, 1);
  const edited = findViolations('<button>Legacy   action</button>').map((hit) => ({ rel, ...hit }));
  assert.equal(applyBaseline(edited, baseline).fresh.length, 1);
  assert.equal(applyBaseline(edited, baseline).stale.length, 1);
  assert.deepEqual(applyBaseline(original, { ...baseline, unknown: 1 }).stale, ['unknown']);
});

test('checks component label, empty-state and accessible-description props', () => {
  assert.deepEqual(findViolations('<Input label="Nombre" emptyMessage="Vacío" ariaDescription="Ayuda">'), [
    { line: 1, kind: 'ariaDescription', text: 'Ayuda' },
    { line: 1, kind: 'label', text: 'Nombre' },
    { line: 1, kind: 'emptyMessage', text: 'Vacío' },
  ]);
});

test('decorative icon parts are graphics while hidden prose and visible icons stay in copy scope', () => {
  assert.deepEqual(findViolations('<span data-smrt-part="icon" aria-hidden="true">S</span>'), []);
  assert.deepEqual(findViolations('<span aria-hidden={true} data-smrt-part="icon">S</span>'), []);
  assert.ok(findViolations('<span aria-hidden="true">Upload a file</span>').some((hit) => hit.text === 'Upload a file'));
  assert.ok(findViolations('<span data-smrt-part="icon">S</span>').some((hit) => hit.text === 'S'));
  assert.deepEqual(findViolations('<span data-smrt-part="icon" aria-hidden="true">S</span>\n<p>Actual interface copy</p>'), [{ line: 2, kind: 'text', text: 'Actual interface copy' }]);
});

test('published playground and copied framework chrome remain in the zero-budget ratchet', () => {
  for (const file of ['packages/smrt-playground/src/svelte/PlaygroundHost.svelte', 'packages/template-sveltekit/template/src/routes/+layout.svelte', 'packages/template-site-static-json/template/src/lib/components/WeatherHeader.svelte', 'packages/template-site-static-json/template/src/routes/+layout.svelte', 'packages/template-site-static-json/template/src/routes/+page.svelte']) assert.equal(isInterfaceSource(file), true, file);
  assert.equal(isInterfaceSource('packages/template-site-static-json/template/src/routes/about/+page.svelte'), false);
  assert.equal(isInterfaceSource('packages/template-site-static-json/template/src/routes/contact/+page.svelte'), false);
  assert.equal(isInterfaceSource('packages/smrt-playground/host/src/routes/+page.svelte'), false);
});
