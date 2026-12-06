# Education field labels

`src/i18n/field-messages.ts` and `field-catalog.es.ts` are pure English and Spanish
presentation dictionaries for stock field-policy settings. They contain no model,
UI, database, or locale-store imports. Keys follow
`education.fields.<ConcreteRegisteredClass>.<property>.label`.

The stock inventory contains 959 visible occurrences across 99 concrete classes:
842 declaring-class/property pairs and 117 inherited occurrences. Inferred keys
use the concrete registered identity. An explicit inherited metadata key, when
present, takes precedence in the shared selector. This inventory has no explicit
label keys or visible authored field descriptions; no help text is invented from
JSDoc, serialized data, or educational content.

The dictionaries name fields such as question prompts, answer keys, notes and
rubrics. They do not translate their stored values, course or question records,
enum identifiers, content defaults, or host overrides. Shared catalog composition,
known-key selection, unknown-key fallback and field-policy rendering belong to
the integration layer; dictionary membership alone does not prove rendering.

Run the dependency-free dictionary checks on the repository's Node 26 runtime:

```sh
hv-heavy --local -- node --test packages/education/agents/field-catalogs.test.mjs
```

These checks cover bilingual identity/placeholder parity, semantic education
labels, inherited concrete identities, and exclusion of host identities and
learning content from the dictionaries. Integrated validation must also exercise
`FieldPolicyControlPanel` through the shared catalog selector in both locales,
including unknown fields and custom labels/help text.
