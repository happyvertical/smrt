/** Private workbook lineage. Only the version store commits a receipt. */
import { createHash } from 'node:crypto';
import {
  type ImportPlan,
  type PlanField,
  validatePlan,
} from '@happyvertical/smrt-spreadsheets/import';
import { range, type Workbook } from '@happyvertical/spreadsheets';
import type { DatabaseInterface } from '@happyvertical/sql';
import { snake, tableFor } from '../../engine/definition.ts';
import type { RetainedImportPlan } from '../../engine/import-names.ts';
import type { PublishPreview, VersionRecord } from '../../engine/index.ts';
import type { WorkbookDesignReview } from '../../engine/workbook-design.ts';
import { AppApprovedImportCollection } from '../objects/AppApprovedImport.ts';
import { AppImportCollection } from '../objects/AppImport.ts';
import type { Principal } from './owner.ts';

const SHA256 = /^[0-9a-f]{64}$/;

/** A versioned header signature over the selected columns. No cell text leaves this function. */
export function workbookSourceSchemas(
  plan: ImportPlan,
  book: Workbook,
): Record<string, string> {
  return Object.fromEntries(
    plan.tables.map(({ key, source }) => {
      const sheet = book.sheets.find((s) => s.name === source.sheet);
      if (!sheet) throw new Error('A proven workbook sheet is missing');
      const { start, end } = range(source.range);
      const hash = createHash('sha256').update(
        JSON.stringify([1, source.sheet, source.headerRow, start.col, end.col]),
      );
      for (let col = start.col; col <= end.col; col++) {
        const cell = sheet.cells.get(source.headerRow, col);
        hash.update(
          JSON.stringify([cell?.type ?? 'empty', cell?.value ?? null]),
        );
      }
      return [key, hash.digest('hex')];
    }),
  );
}

export interface WorkbookRecipeRef {
  id: 'products.simple' | 'inventory.stock' | 'commerce.sales';
  version: 1;
  models: string[];
  postingModel?: string;
}

interface ImportProofDetail {
  sourceDigest?: string;
  sourceSchemas?: Record<string, string>;
  proof?: { ok?: boolean };
  plan?: RetainedImportPlan;
  proposal?: { recipeRefs?: WorkbookRecipeRef[] };
  revision?: string;
  design?: WorkbookDesignReview;
}

interface ImportCard {
  id: string;
  revision: number;
  draftVersions: number[];
  model?: string;
  report?: string;
  postingModel?: string;
  experience?: boolean;
}

export interface ImportPublication {
  owner: Principal;
  batchId: string;
  generation: number;
  digest: string;
  engineDigest: string;
  revisions?: Record<string, string>;
  versions: Pick<
    PublishPreview['versions'][number],
    'draftVersion' | 'version'
  >[];
  imports: Map<string, ImportCard[]>;
}

/** Literals, choice values and report filters live in the versioned app definition. */
function fieldMapping(field: PlanField, name: string) {
  return {
    key: field.key,
    type: field.type,
    column: field.column,
    cachedColumn: field.cachedColumn,
    required: field.required,
    reference: field.reference,
    money: field.money,
    calculated: field.calculated !== undefined ? true : undefined,
    engine: { field: name, column: snake(name) },
  };
}

const inconsistent = () =>
  new Error('The workbook mapping no longer matches the reviewed changes.');

function approvedRecipes(
  refs: WorkbookRecipeRef[] | undefined,
  cards: ImportCard[],
): WorkbookRecipeRef[] {
  const models = new Set(cards.map((c) => c.model));
  const postings = new Set(cards.map((c) => c.postingModel));
  return (refs ?? []).flatMap(
    ({ id, version, models: required, postingModel }) => {
      if (
        version !== 1 ||
        !['products.simple', 'inventory.stock', 'commerce.sales'].includes(
          id,
        ) ||
        !required.length ||
        !required.every((name) => models.has(name)) ||
        (id === 'commerce.sales' &&
          (!postingModel || !postings.has(postingModel)))
      )
        return [];
      return [{ id, version, models: required, postingModel }];
    },
  );
}

/** Runs on the exact transaction that points the app to the committed versions. */
export async function saveApprovedImports(
  db: DatabaseInterface,
  publication: ImportPublication,
  draftId: string,
  records: VersionRecord[],
  current: number,
): Promise<void> {
  const { owner, batchId, generation, digest, engineDigest, versions } =
    publication;
  if (
    versions.length !== records.length ||
    records.at(-1)?.version !== current ||
    !versions.every(({ version }, i) => version === records[i].version)
  )
    throw inconsistent();
  const byDraft = new Map(
    versions.map(({ draftVersion }, i) => [draftVersion, records[i]]),
  );
  const imports = await AppImportCollection.create({ db });
  const receipts = await AppApprovedImportCollection.create({ db });
  for (const [id, cards] of publication.imports) {
    const row = await imports.get(id);
    if (
      !row ||
      row.ownerId !== owner.id ||
      row.tenantId !== owner.tenantId ||
      row.draftId !== draftId ||
      row.status !== 'review'
    )
      throw inconsistent();
    const {
      sourceDigest,
      sourceSchemas,
      proof,
      plan,
      proposal,
      revision,
      design,
    } = JSON.parse(row.detail) as ImportProofDetail;
    if (revision !== publication.revisions?.[id] || (revision && !design))
      throw inconsistent();
    // Older waiting imports predate source descriptors and can still publish.
    if (!revision && sourceDigest === undefined && sourceSchemas === undefined)
      continue;
    if (
      !sourceDigest ||
      !SHA256.test(sourceDigest) ||
      !sourceSchemas ||
      !proof?.ok ||
      !plan?.engineNames
    )
      throw inconsistent();
    const { engineNames, ...rawPlan } = plan;
    const checked = validatePlan(rawPlan);
    const applied = new Map(
      cards.map((card) => {
        const committed = [...new Set(card.draftVersions)].map((v) =>
          byDraft.get(v),
        );
        if (!committed.length || committed.some((rec) => !rec))
          throw inconsistent();
        return [card, committed as VersionRecord[]];
      }),
    );
    const tables = checked.tables.flatMap(
      ({ key, source, fields, lookupKey, titleField }) => {
        const names = engineNames.tables[key];
        const card = cards.find((c) => c.model === names?.model);
        if (!names || !card) return [];
        const version = applied.get(card)?.at(-1);
        const name = names.model;
        const model = version?.definition.models[name];
        const schemaDigest = sourceSchemas[key];
        if (!model || !version || !schemaDigest || !SHA256.test(schemaDigest))
          throw inconsistent();
        return [
          {
            key,
            source,
            schemaDigest,
            lookupKey,
            titleField,
            engine: {
              model: name,
              table: tableFor(name, model),
              version: version.version,
            },
            fields: fields.map((field) => {
              const target = names.fields[field.key];
              if (!target || model.fields[target]?.type !== field.type)
                throw inconsistent();
              return fieldMapping(field, target);
            }),
          },
        ];
      },
    );
    const reports = (checked.reports ?? []).flatMap(({ key }) => {
      const name = engineNames.reports[key];
      const card = cards.find((c) => c.report === name);
      if (!name || !card) return [];
      const version = applied.get(card)?.at(-1);
      if (!version?.definition.reports?.[name]) throw inconsistent();
      return [{ key, engine: { report: name, version: version.version } }];
    });
    const experienceCard = cards.find((card) => card.experience);
    const experienceVersion = experienceCard
      ? applied.get(experienceCard)?.at(-1)
      : undefined;
    const experience = experienceVersion?.definition.experience;
    if (experienceCard && (!design || !experience)) throw inconsistent();
    const mapping = JSON.stringify({
      format: 1,
      planVersion: checked.version,
      source: { type: 'xlsx', digest: sourceDigest },
      revision,
      design: experienceCard &&
        design && {
          proposal: design.design,
          history: design.history,
          experience: records.at(-1)?.definition.experience,
          cardId: experienceCard.id,
          version: experienceVersion?.version,
        },
      tables,
      reports,
      recipeRefs: approvedRecipes(proposal?.recipeRefs, cards),
      publication: {
        draftId,
        batchId,
        generation,
        digest,
        engineDigest,
        current,
        cards: [...applied].map(([card, versions]) => ({
          id: card.id,
          revision: card.revision,
          versions: versions.map((v) => v.version),
        })),
      },
    });
    const existing = await receipts.get(id);
    if (existing) {
      if (
        existing.ownerId !== owner.id ||
        existing.tenantId !== owner.tenantId ||
        existing.mapping !== mapping
      )
        throw inconsistent();
      continue;
    }
    const receipt = await receipts.create({
      id,
      ownerId: owner.id,
      tenantId: owner.tenantId,
      mapping,
    });
    await receipt.save();
  }
}
