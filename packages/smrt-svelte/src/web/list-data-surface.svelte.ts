/**
 * `mountListDataSurface` (#2906) — a one-liner to register an existing,
 * hand-rolled list component as a mounted {@link DataSurfaceDescriptor}
 * without adopting the `DataTable` component.
 *
 * Unified behind `@happyvertical/smrt-ui/data` (#2917 / #6632), shared with
 * `registerContentListDataSurface` in `@happyvertical/smrt-content/svelte`;
 * this module re-exports the canonical implementation and types.
 */

export {
  type ListDataSurfaceContext,
  type ListDataSurfaceContextPatch,
  type ListDataSurfaceControlResult,
  type ListDataSurfaceHandle,
  type MountListDataSurfaceOptions,
  mountListDataSurface,
} from '@happyvertical/smrt-ui/data';
