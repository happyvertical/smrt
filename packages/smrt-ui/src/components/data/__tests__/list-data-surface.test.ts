import { describe, expect, it, vi } from 'vitest';
import { createDataTableController } from '../DataTableController.js';
import {
  createDataSurfaceRegistry,
  type DataSurfaceDescriptor,
  type DataSurfaceIdentity,
} from '../data-surface.js';
import {
  type ListDataSurfaceContext,
  mountListDataSurface,
} from '../list-data-surface.js';

const identity: DataSurfaceIdentity = {
  surfaceId: 'custom-list',
  kind: 'list',
};

function descriptor(
  overrides: Partial<DataSurfaceDescriptor> = {},
): DataSurfaceDescriptor {
  return {
    version: 1,
    identity,
    schemaVersion: 1,
    label: 'Custom list',
    rowKey: 'id',
    columns: [
      { id: 'id', label: 'ID', capabilities: ['read', 'project'] },
      {
        id: 'title',
        label: 'Title',
        capabilities: ['read', 'search', 'filter', 'sort', 'project'],
        operators: { filter: ['contains'] },
      },
    ],
    query: {
      modes: ['rows', 'count'],
      projectableColumnIds: ['id', 'title'],
      filterableColumnIds: ['title'],
      sortableColumnIds: ['title'],
    },
    controls: [
      { id: 'set-filters', label: 'Filter' },
      { id: 'refresh', label: 'Refresh' },
      { id: 'retry', label: 'Retry' },
      { id: 'focus', label: 'Focus' },
      { id: 'reveal', label: 'Reveal' },
      { id: 'highlight', label: 'Highlight' },
      { id: 'star', label: 'Star selected' },
    ],
    actions: [],
    limits: { maxQueryRows: 50, maxQueryBytes: 10_000, maxSelectionSize: 2 },
    ...overrides,
  };
}

function context(
  overrides: Partial<ListDataSurfaceContext> = {},
): ListDataSurfaceContext {
  return {
    totalRows: 2,
    queryFingerprint: 'query-1',
    ...overrides,
  };
}

describe('mountListDataSurface', () => {
  it('registers a custom list, mirrors controller commands, and unregisters on destroy', async () => {
    const registry = createDataSurfaceRegistry();
    const controller = createDataTableController();
    const handle = mountListDataSurface({
      registry,
      descriptor: descriptor(),
      controller,
      context: context(),
    });

    const before = registry.inspect(identity);
    expect(before?.state.totalRows).toBe(2);

    const result = await registry.execute({
      version: 1,
      commandId: 'set-filter-1',
      identity,
      expectedRevision: before?.revision ?? 0,
      controlId: 'set-filters',
      payload: {
        filters: [{ columnId: 'title', operator: 'contains', value: 'x' }],
      },
    });
    expect(result.ok).toBe(true);
    expect(controller.getState().filters).toEqual([
      { columnId: 'title', operator: 'contains', value: 'x' },
    ]);
    expect(result.revision).toBeGreaterThan(before?.revision ?? -1);

    handle.destroy();
    expect(registry.inspect(identity)).toBeUndefined();
  });

  it('maintains monotonic revisions across unmount/remount and initialRevision/onRevision', () => {
    const registry = createDataSurfaceRegistry();
    const controller = createDataTableController();
    const onRevision = vi.fn();
    const first = mountListDataSurface({
      registry,
      descriptor: descriptor(),
      controller,
      context: context(),
      initialRevision: 10,
      onRevision,
    });
    expect(registry.inspect(identity)?.revision).toBe(10);
    expect(onRevision).toHaveBeenCalledWith(10);
    first.destroy();

    const second = mountListDataSurface({
      registry,
      descriptor: descriptor(),
      controller,
      context: context(),
    });
    expect(registry.inspect(identity)?.revision).toBe(11);
    second.destroy();
  });

  it('routes fixed refresh/retry/focus/reveal/highlight controls and respects boolean returns', async () => {
    const registry = createDataSurfaceRegistry();
    const controller = createDataTableController();
    const refresh = vi
      .fn()
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false);
    const retry = vi
      .fn()
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false);
    const focus = vi.fn();
    const reveal = vi.fn();
    const highlight = vi.fn();
    const handle = mountListDataSurface({
      registry,
      descriptor: descriptor(),
      controller,
      context: context(),
      refresh,
      retry,
      focus,
      reveal,
      highlight,
    });

    const rev = () => registry.inspect(identity)?.revision ?? 0;

    await expect(
      registry.execute({
        version: 1,
        commandId: 'do-refresh-ok',
        identity,
        expectedRevision: rev(),
        controlId: 'refresh',
      }),
    ).resolves.toMatchObject({ ok: true });
    await expect(
      registry.execute({
        version: 1,
        commandId: 'do-refresh-deny',
        identity,
        expectedRevision: rev(),
        controlId: 'refresh',
      }),
    ).resolves.toMatchObject({ ok: false });
    expect(refresh).toHaveBeenCalledTimes(2);

    await expect(
      registry.execute({
        version: 1,
        commandId: 'do-retry-ok',
        identity,
        expectedRevision: rev(),
        controlId: 'retry',
      }),
    ).resolves.toMatchObject({ ok: true });
    await expect(
      registry.execute({
        version: 1,
        commandId: 'do-retry-deny',
        identity,
        expectedRevision: rev(),
        controlId: 'retry',
      }),
    ).resolves.toMatchObject({ ok: false });
    expect(retry).toHaveBeenCalledTimes(2);

    await expect(
      registry.execute({
        version: 1,
        commandId: 'do-focus',
        identity,
        expectedRevision: rev(),
        controlId: 'focus',
      }),
    ).resolves.toMatchObject({ ok: true });
    expect(focus).toHaveBeenCalledOnce();

    await expect(
      registry.execute({
        version: 1,
        commandId: 'do-reveal',
        identity,
        expectedRevision: rev(),
        controlId: 'reveal',
      }),
    ).resolves.toMatchObject({ ok: true });
    expect(reveal).toHaveBeenCalledOnce();

    await expect(
      registry.execute({
        version: 1,
        commandId: 'do-highlight',
        identity,
        expectedRevision: rev(),
        controlId: 'highlight',
      }),
    ).resolves.toMatchObject({ ok: true });
    expect(highlight).toHaveBeenCalledOnce();

    handle.destroy();
  });

  it('denies a fixed control with no callback even when onControl is supplied', async () => {
    const registry = createDataSurfaceRegistry();
    const controller = createDataTableController();
    const onControl = vi.fn().mockResolvedValue(true);
    const handle = mountListDataSurface({
      registry,
      descriptor: descriptor(),
      controller,
      context: context(),
      onControl,
    });

    await expect(
      registry.execute({
        version: 1,
        commandId: 'retry-no-callback',
        identity,
        expectedRevision: registry.inspect(identity)?.revision ?? 0,
        controlId: 'retry',
      }),
    ).resolves.toMatchObject({ ok: false });
    expect(onControl).not.toHaveBeenCalled();

    handle.destroy();
  });

  it('supports onControl outcomes (boolean, object, void) and denies by default', async () => {
    const registry = createDataSurfaceRegistry();
    const controller = createDataTableController();
    const onControl = vi
      .fn()
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce({ ok: true })
      .mockResolvedValueOnce({ ok: false })
      .mockImplementationOnce(() => undefined);
    const handle = mountListDataSurface({
      registry,
      descriptor: descriptor(),
      controller,
      context: context(),
      onControl,
    });

    const rev = () => registry.inspect(identity)?.revision ?? 0;

    await expect(
      registry.execute({
        version: 1,
        commandId: 'star-true',
        identity,
        expectedRevision: rev(),
        controlId: 'star',
        payload: { rowId: 'a' },
      }),
    ).resolves.toMatchObject({ ok: true });
    expect(onControl).toHaveBeenCalledWith('star', { rowId: 'a' });

    await expect(
      registry.execute({
        version: 1,
        commandId: 'star-false',
        identity,
        expectedRevision: rev(),
        controlId: 'star',
      }),
    ).resolves.toMatchObject({ ok: false });

    await expect(
      registry.execute({
        version: 1,
        commandId: 'star-obj-ok',
        identity,
        expectedRevision: rev(),
        controlId: 'star',
      }),
    ).resolves.toMatchObject({ ok: true });

    await expect(
      registry.execute({
        version: 1,
        commandId: 'star-obj-deny',
        identity,
        expectedRevision: rev(),
        controlId: 'star',
      }),
    ).resolves.toMatchObject({ ok: false });

    await expect(
      registry.execute({
        version: 1,
        commandId: 'star-void',
        identity,
        expectedRevision: rev(),
        controlId: 'star',
        payload: ['a', 'b'],
      }),
    ).resolves.toMatchObject({ ok: true });

    const registryTwo = createDataSurfaceRegistry();
    const noHandler = mountListDataSurface({
      registry: registryTwo,
      descriptor: descriptor({
        identity: { surfaceId: 'no-handler', kind: 'list' },
      }),
      controller: createDataTableController(),
      context: context(),
    });
    await expect(
      registryTwo.execute({
        version: 1,
        commandId: 'star-no-handler',
        identity: { surfaceId: 'no-handler', kind: 'list' },
        expectedRevision:
          registryTwo.inspect({ surfaceId: 'no-handler', kind: 'list' })
            ?.revision ?? 0,
        controlId: 'star',
      }),
    ).resolves.toMatchObject({ ok: false });

    handle.destroy();
    noHandler.destroy();
  });

  it('intercepts DATA_TABLE_SURFACE_CONTROL_IDS with malformed payloads before onControl', async () => {
    const registry = createDataSurfaceRegistry();
    const controller = createDataTableController();
    const onControl = vi.fn().mockResolvedValue(true);
    const handle = mountListDataSurface({
      registry,
      descriptor: descriptor(),
      controller,
      context: context(),
      onControl,
    });

    await expect(
      registry.execute({
        version: 1,
        commandId: 'malformed-filters',
        identity,
        expectedRevision: registry.inspect(identity)?.revision ?? 0,
        controlId: 'set-filters',
        payload: { filters: 'not-an-array' },
      }),
    ).resolves.toMatchObject({ ok: false });
    expect(onControl).not.toHaveBeenCalled();
    expect(controller.getState().filters).toEqual([]);

    handle.destroy();
  });

  it('rejects reserved "table" and boundary-forbidden keys on mount and update() with rollback', () => {
    const registry = createDataSurfaceRegistry();
    const controller = createDataTableController();
    expect(() =>
      mountListDataSurface({
        registry,
        descriptor: descriptor(),
        controller,
        context: context({ table: 'nope' }),
      }),
    ).toThrow(/reserved key "table"/);

    const handle = mountListDataSurface({
      registry,
      descriptor: descriptor(),
      controller,
      context: context(),
    });
    const before = registry.inspect(identity);

    expect(() => handle.update({ table: 'nope' })).toThrow(
      /reserved key "table"/,
    );
    expect(registry.inspect(identity)).toEqual(before);

    expect(() => handle.update({ tenantId: 'nope' })).toThrow();
    expect(registry.inspect(identity)).toEqual(before);

    handle.destroy();
  });

  it('merges update() context, deletes undefined keys, and bumps revision only on change', () => {
    const registry = createDataSurfaceRegistry();
    const controller = createDataTableController();
    const handle = mountListDataSurface({
      registry,
      descriptor: descriptor(),
      controller,
      context: context({ totalRows: 2, queryFingerprint: 'query-1' }),
    });

    const initialRevision = registry.inspect(identity)?.revision ?? 0;
    handle.update({ totalRows: 5 });
    const afterMerge = registry.inspect(identity);
    expect(afterMerge?.revision).toBe(initialRevision + 1);
    expect(afterMerge?.state.totalRows).toBe(5);
    expect(afterMerge?.state.queryFingerprint).toBe('query-1');

    handle.update({ totalRows: 5 });
    expect(registry.inspect(identity)?.revision).toBe(initialRevision + 1);

    handle.update({ queryFingerprint: undefined });
    const cleared = registry.inspect(identity);
    expect(cleared?.revision).toBe(initialRevision + 2);
    expect(cleared?.state.queryFingerprint).toBeUndefined();
    expect(cleared?.state.totalRows).toBe(5);

    handle.destroy();
  });

  it('ignores update() after destroy() without corrupting a later mount of the same identity', () => {
    const registry = createDataSurfaceRegistry();
    const surfaceIdentity = { surfaceId: 'reused', kind: 'list' as const };
    const first = mountListDataSurface({
      registry,
      descriptor: descriptor({ identity: surfaceIdentity }),
      controller: createDataTableController(),
      context: context(),
    });
    first.destroy();

    const second = mountListDataSurface({
      registry,
      descriptor: descriptor({ identity: surfaceIdentity }),
      controller: createDataTableController(),
      context: context(),
    });
    const beforeStaleUpdate = registry.inspect(surfaceIdentity)?.revision ?? 0;

    expect(() => first.update({ totalRows: 999 })).not.toThrow();
    expect(registry.inspect(surfaceIdentity)?.revision).toBe(beforeStaleUpdate);
    expect(registry.inspect(surfaceIdentity)?.state.totalRows).not.toBe(999);

    second.destroy();
  });

  it('does not leak a controller subscription or advance revision when register() throws', () => {
    const registry = createDataSurfaceRegistry();
    const leakedController = createDataTableController();

    const first = mountListDataSurface({
      registry,
      descriptor: descriptor({ identity: { surfaceId: 'dup', kind: 'list' } }),
      controller: createDataTableController(),
      context: context(),
    });

    expect(() =>
      mountListDataSurface({
        registry,
        descriptor: descriptor({
          identity: { surfaceId: 'dup', kind: 'list' },
        }),
        controller: leakedController,
        context: context(),
      }),
    ).toThrow();

    const before = registry.inspect({
      surfaceId: 'dup',
      kind: 'list',
    })?.revision;
    leakedController.dispatch({ type: 'setSearch', search: 'x' });
    expect(registry.inspect({ surfaceId: 'dup', kind: 'list' })?.revision).toBe(
      before,
    );

    first.destroy();
    const rebound = mountListDataSurface({
      registry,
      descriptor: descriptor({ identity: { surfaceId: 'dup', kind: 'list' } }),
      controller: leakedController,
      context: context(),
    });
    expect(
      registry.inspect({ surfaceId: 'dup', kind: 'list' })?.revision,
    ).toBeGreaterThan(before ?? -1);
    rebound.destroy();
  });

  it('settles or denies controlled controller commands via applyControlledState', async () => {
    const registry = createDataSurfaceRegistry();
    const unsettledController = createDataTableController({
      state: createDataTableController().getState(),
      onStateChange: () => {
        // Never applies proposed state.
      },
    });
    const unsettledHandle = mountListDataSurface({
      registry,
      descriptor: descriptor(),
      controller: unsettledController,
      context: context(),
    });

    await expect(
      registry.execute({
        version: 1,
        commandId: 'controlled-unsettled',
        identity,
        expectedRevision: registry.inspect(identity)?.revision ?? 0,
        controlId: 'set-filters',
        payload: {
          filters: [{ columnId: 'title', operator: 'contains', value: 'x' }],
        },
      }),
    ).resolves.toMatchObject({ ok: false });
    expect(unsettledController.getState().filters).toEqual([]);
    unsettledHandle.destroy();

    const settledController = createDataTableController({
      state: createDataTableController().getState(),
    });
    const settledHandle = mountListDataSurface({
      registry,
      descriptor: descriptor(),
      controller: settledController,
      context: context(),
      applyControlledState: (state) => state,
    });

    await expect(
      registry.execute({
        version: 1,
        commandId: 'controlled-settled',
        identity,
        expectedRevision: registry.inspect(identity)?.revision ?? 0,
        controlId: 'set-filters',
        payload: {
          filters: [{ columnId: 'title', operator: 'contains', value: 'x' }],
        },
      }),
    ).resolves.toMatchObject({ ok: true });
    expect(settledController.getState().filters).toEqual([
      { columnId: 'title', operator: 'contains', value: 'x' },
    ]);
    settledHandle.destroy();
  });

  it('does not overwrite controller state when destroyed and remounted while applyControlledState is pending', async () => {
    const registry = createDataSurfaceRegistry();
    const sharedController = createDataTableController({
      state: createDataTableController().getState(),
    });

    let markEntered!: () => void;
    const applyEntered = new Promise<void>((resolve) => {
      markEntered = resolve;
    });
    let resolvePending!: () => void;
    const firstHandle = mountListDataSurface({
      registry,
      descriptor: descriptor(),
      controller: sharedController,
      context: context(),
      applyControlledState: (proposed) =>
        new Promise((resolve) => {
          markEntered();
          resolvePending = () => resolve(proposed);
        }),
    });

    const pendingExec = registry.execute({
      version: 1,
      commandId: 'stale-controlled-cmd',
      identity,
      expectedRevision: registry.inspect(identity)?.revision ?? 0,
      controlId: 'set-filters',
      payload: {
        filters: [{ columnId: 'title', operator: 'contains', value: 'stale' }],
      },
    });

    await applyEntered;

    // Destroy the first mount and remount with the same controller before
    // the pending applyControlledState resolves with `proposed` (`stale`).
    firstHandle.destroy();
    const secondHandle = mountListDataSurface({
      registry,
      descriptor: descriptor(),
      controller: sharedController,
      context: context(),
      applyControlledState: (proposed) => proposed,
    });

    resolvePending();
    const outcome = await pendingExec;
    expect(outcome.ok).toBe(false);
    expect(sharedController.getState().filters).toEqual([]);

    secondHandle.destroy();
  });

  it('enforces acceptsTableCommand and descriptor capability limits', async () => {
    const registry = createDataSurfaceRegistry();
    const controller = createDataTableController();
    const handle = mountListDataSurface({
      registry,
      descriptor: descriptor(),
      controller,
      context: context(),
      acceptsTableCommand: (command) =>
        !(command.type === 'setFilters' && command.filters.length === 0),
    });

    const rev = () => registry.inspect(identity)?.revision ?? 0;

    await expect(
      registry.execute({
        version: 1,
        commandId: 'deny-empty-filters',
        identity,
        expectedRevision: rev(),
        controlId: 'set-filters',
        payload: { filters: [] },
      }),
    ).resolves.toMatchObject({ ok: false });

    await expect(
      registry.execute({
        version: 1,
        commandId: 'deny-unfilterable-column',
        identity,
        expectedRevision: rev(),
        controlId: 'set-filters',
        payload: {
          filters: [{ columnId: 'id', operator: 'contains', value: 'x' }],
        },
      }),
    ).resolves.toMatchObject({ ok: false });

    await expect(
      registry.execute({
        version: 1,
        commandId: 'deny-over-selection-cap',
        identity,
        expectedRevision: rev(),
        controlId: 'set-selected-rows',
        payload: { rowIds: ['a', 'b', 'c'] },
      }),
    ).resolves.toMatchObject({ ok: false });

    handle.destroy();
  });
});
