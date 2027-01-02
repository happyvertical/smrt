/** Validate archive declarations against published and current table ownership. */
export function validateRetainedSources(
  entries,
  { snapshots, owners, registry, systemTables, workspaceNames },
) {
  if (!Array.isArray(entries))
    throw new Error('retained-source-tables.json must be an array');

  const active = registry.getAllSchemasAsDefinitions();
  const retired = new Set(
    (registry.getRetiredTables?.() ?? []).map(({ table }) => table),
  );
  const tableName = /^[a-z][a-z0-9_]{0,62}$/;
  const qualifiedClass = /^@[^/:\s]+\/[^/:\s]+:[A-Za-z_$][\w$]*$/;
  const sources = new Set();
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry))
      throw new Error('Invalid retained source declaration');
    const { table, packageName, publishedOwners, targets, removedPackage, reason, ...extra } =
      entry;
    const ownsModel = (name) =>
      typeof name === 'string' &&
      qualifiedClass.test(name) &&
      name.startsWith(`${packageName}:`);
    const error = (reason) =>
      new Error(`Retained source ${String(table)}: ${reason}`);
    if (
      Object.keys(extra).length ||
      typeof table !== 'string' ||
      !tableName.test(table) ||
      typeof packageName !== 'string' ||
      typeof reason !== 'string' ||
      !reason.trim() ||
      !Array.isArray(publishedOwners) ||
      !publishedOwners.length ||
      !publishedOwners.every(ownsModel) ||
      new Set(publishedOwners).size !== publishedOwners.length ||
      (removedPackage === true
        ? Object.hasOwn(entry, 'targets')
        : Object.hasOwn(entry, 'removedPackage') || !Array.isArray(targets) || !targets.length)
    )
      throw error('invalid declaration');
    if (sources.has(table)) throw error('duplicate declaration');
    sources.add(table);
    if (
      Object.hasOwn(active, table) ||
      systemTables.has(table) ||
      retired.has(table)
    )
      throw error('source is still active, system-owned, or declared retired');

    // A removed package leaves its published tables in the operator's care.
    // A package still in the workspace must identify active backfill targets.
    if (removedPackage === true) {
      if (!workspaceNames?.size || workspaceNames.has(packageName))
        throw error('removed package must be absent from the workspace inventory');
      if (publishedOwners.some((owner) => registry.getClassByQualifiedName(owner)))
        throw error('a published owner is still registered');
    }

    const targetTables = new Set();
    for (const target of targets ?? []) {
      if (
        !target ||
        typeof target.table !== 'string' ||
        !tableName.test(target.table) ||
        !ownsModel(target.model) ||
        Object.keys(target).length !== 2 ||
        targetTables.has(target.table)
      )
        throw error('invalid or duplicate target');
      targetTables.add(target.table);
      const model = registry.getClassByQualifiedName(target.model);
      if (
        model?.qualifiedName !== target.model ||
        registry.isCollectionClass(target.model) ||
        registry.getTableName(target.model) !== target.table ||
        !Object.hasOwn(active, target.table) ||
        systemTables.has(target.table) ||
        retired.has(target.table)
      )
        throw error(
          `target ${target.model} does not own active table ${target.table}`,
        );
    }

    const holding = snapshots.filter((snapshot) =>
      Object.hasOwn(snapshot.tables, table),
    );
    if (!holding.length)
      throw error(
        'stale declaration: no supported release contains the source',
      );
    for (const snapshot of holding) {
      const physical = snapshot.tables[table];
      if (
        !snapshot.modelTables?.includes(table) ||
        !Object.keys(physical.columns ?? {}).length
      )
        throw error(
          `smrt ${snapshot.release} does not record a published model table with columns`,
        );
      const published = owners.get(snapshot.release)?.owners?.[table];
      if (
        !published ||
        JSON.stringify([...published].sort()) !==
          JSON.stringify([...publishedOwners].sort())
      )
        throw error(
          `smrt ${snapshot.release} published owners do not match ${publishedOwners.join(', ')}`,
        );
    }
  }
  return entries;
}
