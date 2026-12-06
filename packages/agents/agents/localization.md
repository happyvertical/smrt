## Interface localization

`./i18n/catalog` is a server-safe English/Spanish inventory, including lazy
components, module slots, and playground metadata. Regenerate English defaults with
`node scripts/generate-message-catalogs.mjs agents`; author exact Spanish in
`src/i18n/catalog.es.ts`. Components use request-local i18n context; preserve
host labels, identifiers, and user-authored content.

Stock field-policy labels use pure `src/i18n/field-messages.ts` and
`field-catalog.es.ts` maps, keyed by npm package, concrete declaring class, and
field identity. Only known public settings-catalog fields are included; source
property names, values, inherited metadata, and unknown host schemas stay intact.
