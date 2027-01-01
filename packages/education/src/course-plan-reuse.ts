import {
  createPageRead,
  hasPageReadScope,
  isDatabaseTransactionActive,
  ObjectRegistry,
} from '@happyvertical/smrt-core';
import { getCurrentTenant } from '@happyvertical/smrt-tenancy';
import type { DatabaseInterface } from '@happyvertical/sql';
import type { Course } from './catalog.js';
import type {
  CatalogPlanLesson,
  CatalogReadRequest,
} from './catalog-service.js';

export type PlanRow = Omit<CatalogPlanLesson, 'kind'> & {
  sectionId: string;
  _meta_type: string;
};
type Section = { lessons: { lesson: CatalogPlanLesson }[] };
type Entry = {
  executor: DatabaseInterface;
  owner: string | null;
  sections: string[];
  rows: PlanRow[];
  kinds: Map<string, string>;
  projection: Section[];
};

const maxCourses = 32;
const maxRows = 512;
const maxCharacters = 65536;
const stores = new WeakMap<CoursePlanReuse, Map<string, Entry>>();
const readPage = createPageRead<WeakSet<Entry>>();

/** Opaque, host-owned storage for verified course structure. */
export interface CoursePlanReuse {
  /** Discard all entries and detach any reads already in flight. */
  clear(): void;
}

export interface CoursePlanReuseOptions {
  /** Share one handle across read-only requests to the same database. */
  coursePlanReuse?: CoursePlanReuse;
  /** Trusted request-local diagnostics for completed structure reads. */
  coursePlanReuseObserver?: (
    outcome: 'hit' | 'build' | 'bypass' | 'page',
  ) => void;
}

/** Create a bounded in-memory store. No principal or permission is retained. */
export function createCoursePlanReuse(): CoursePlanReuse {
  const handle = Object.freeze({
    clear() {
      stores.set(handle, new Map());
    },
  });
  handle.clear();
  return handle;
}

function kindFor(name: string) {
  if (!name) return 'Lesson';
  return (
    ObjectRegistry.getClassByQualifiedName(name) ??
    ObjectRegistry.getClass(name)
  )?.constructor.name;
}

async function resolveKind(name: string) {
  let kind = kindFor(name);
  if (kind === undefined) {
    await ObjectRegistry.ensureManifestLoaded(name);
    kind = kindFor(name);
  }
  if (kind === undefined)
    throw new Error(
      `STI polymorphic query failed: Class '${name}' not found in ObjectRegistry.`,
    );
  return kind;
}

// Capture sanitized URLs only for nonempty values. A fresh public DTO can be
// edited, so never use its derivation after the source value changes.
const links = new WeakMap<object, { raw: string; safe?: string }>();

export function safePlanSource(lesson: Pick<CatalogPlanLesson, 'externalUrl'>) {
  const value = lesson.externalUrl;
  const known = links.get(lesson);
  if (known && known.raw === value) return known.safe;
  if (!value) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password
      ? url.href
      : undefined;
  } catch {
    return undefined;
  }
}

function matches(entry: Entry, sections: string[], rows: PlanRow[]) {
  if (
    entry.sections.length !== sections.length ||
    entry.rows.length !== rows.length
  )
    return false;
  for (let i = 0; i < sections.length; i++)
    if (entry.sections[i] !== sections[i]) return false;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const prior = entry.rows[i];
    if (
      row.id !== prior.id ||
      row.sectionId !== prior.sectionId ||
      row.title !== prior.title ||
      row.externalUrl !== prior.externalUrl ||
      row._meta_type !== prior._meta_type
    )
      return false;
  }
  for (const [name, kind] of entry.kinds)
    if (kindFor(name) !== kind) return false;
  return true;
}

function fits(course: Course, sections: string[], rows: PlanRow[]) {
  if (
    typeof course.id !== 'string' ||
    (course.tenantId !== null && typeof course.tenantId !== 'string') ||
    sections.length + rows.length > maxRows
  )
    return false;
  let size = course.id.length + (course.tenantId?.length ?? 0);
  for (const section of sections) size += section.length;
  for (const row of rows) {
    for (const value of [
      row.id,
      row.sectionId,
      row.title,
      row.externalUrl,
      row._meta_type,
    ]) {
      if (typeof value !== 'string') return false;
      size += value.length;
    }
  }
  return size <= maxCharacters;
}

// Every outward result is fresh. A caller may edit even a nested lesson.
function copy(projection: Section[]) {
  return projection.map(({ lessons }) => ({
    lessons: lessons.map(({ lesson }) => {
      const fresh = { ...lesson };
      const known = links.get(lesson);
      if (known) links.set(fresh, known);
      return { lesson: fresh };
    }),
  }));
}

/** Capture the store before admission so clear() fences even a delayed read. */
export function coursePlanStore(options: CoursePlanReuseOptions) {
  if (options.coursePlanReuse && hasPageReadScope())
    return stores.get(options.coursePlanReuse);
}

/** Call only after visibility and both scoped child lists have succeeded. */
export async function projectPlanSections(
  options: CoursePlanReuseOptions,
  store: ReturnType<typeof coursePlanStore>,
  executor: DatabaseInterface,
  request: CatalogReadRequest,
  course: Course,
  sections: string[],
  rows: PlanRow[],
) {
  const actor = store && getCurrentTenant();
  const active = () =>
    hasPageReadScope() && !isDatabaseTransactionActive(executor);
  const eligible =
    store &&
    actor &&
    actor.tenantId === request.tenantId &&
    actor.userId === request.actorUserId &&
    !actor.superAdminBypass &&
    active() &&
    fits(course, sections, rows);
  const page =
    eligible &&
    (await readPage(executor, [], async () => new WeakSet<Entry>()));
  const id = String(course.id);
  const entry = page && active() && store?.get(id);
  if (
    page &&
    entry &&
    entry.executor === executor &&
    entry.owner === course.tenantId &&
    matches(entry, sections, rows)
  ) {
    const result = copy(entry.projection);
    const outcome = page.has(entry) ? 'page' : 'hit';
    page.add(entry);
    options.coursePlanReuseObserver?.(outcome);
    return result;
  }

  // Snapshot all projected primitives before resolving any lazy manifest.
  // The stored dependency list and projection must come from the same values.
  const snapshot = page
    ? rows.map(({ id, title, sectionId, externalUrl, _meta_type }) => ({
        id,
        title,
        sectionId,
        externalUrl,
        _meta_type,
      }))
    : rows;
  const bySection = new Map<string, Section['lessons']>(
    sections.map((id) => [id, []]),
  );
  const kinds = new Map<string, string>();
  for (const row of snapshot) {
    const name = String(row._meta_type || '');
    let kind = kinds.get(name);
    if (kind === undefined) {
      kind = await resolveKind(name);
      kinds.set(name, kind);
    }
    const lesson = {
      id: row.id,
      title: row.title,
      externalUrl: row.externalUrl,
      kind,
    };
    if (page && lesson.externalUrl)
      links.set(lesson, {
        raw: lesson.externalUrl,
        safe: safePlanSource(lesson),
      });
    bySection.get(row.sectionId)?.push({ lesson });
  }
  const projection = sections.map((id) => ({
    lessons: bySection.get(id) ?? [],
  }));
  if (!store || !page || !active()) {
    if (options.coursePlanReuse) options.coursePlanReuseObserver?.('bypass');
    return projection;
  }

  store.delete(id);
  if (store.size >= maxCourses) {
    const oldest = store.keys().next().value;
    if (oldest !== undefined) store.delete(oldest);
  }
  const built = {
    executor,
    owner: course.tenantId,
    sections,
    rows: snapshot,
    kinds,
    projection,
  };
  store.set(id, built);
  page.add(built);
  const result = copy(projection);
  options.coursePlanReuseObserver?.('build');
  return result;
}
