/** Generate the portable host catalog from the planner's curated documents. */
import { readFileSync, writeFileSync } from 'node:fs';

const source = new URL('../../planner/src/lib/library/library.json', import.meta.url);
const destination = new URL('../host/cookbook-library.generated.json', import.meta.url);
const { cookbooks } = JSON.parse(readFileSync(source, 'utf8'));
const library = cookbooks.map(({ id, name, document }) => ({ id, name, document }));
writeFileSync(destination, `${JSON.stringify(library, null, 2)}\n`);
