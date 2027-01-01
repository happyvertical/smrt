import type {
  ApplicationData,
  ApplicationView,
  ApplicationViewHandle,
  ApplicationViewState,
} from '@happyvertical/smrt-web';
import { createContext, onDestroy, onMount } from 'svelte';

const [getData, setData] = createContext<ApplicationData>();

/**
 * Provide the application's owner during component initialization. Create a
 * separate owner per SSR request. The host disposes the owner on teardown or
 * authority change and remounts consumers with a fresh owner for a new scope.
 */
export function provideApplicationData(data: ApplicationData): void {
  setData(data);
}

/** Read the nearest application data owner during component initialization. */
export function useApplicationData(): ApplicationData {
  return getData();
}

/**
 * Bind one view to this component. The state is idle until client mount.
 * Remount the component to change the view or its parameters.
 */
export function useApplicationView<P, T>(
  view: ApplicationView<P, T>,
  params: P,
): ApplicationViewHandle<T> {
  const data = useApplicationData();
  const idle = Object.freeze({ status: 'idle', value: undefined } as const);
  let state = $state.raw<ApplicationViewState<T>>(idle);
  let handle: ApplicationViewHandle<T> | undefined;
  let disposed = false;
  const listeners = new Set<(state: ApplicationViewState<T>) => void>();

  function current(): ApplicationViewState<T> {
    // The owner clears every handle before notifying the first screen.
    // Track the reactive snapshot and read through to a newer state in between.
    const latest = handle?.state;
    return latest && latest !== state ? latest : state;
  }

  function publish(next: ApplicationViewState<T>) {
    state = next;
    for (const listener of [...listeners]) {
      // A listener may dispose the binding or trigger another update.
      if (state !== next) break;
      if (!listeners.has(listener)) continue;
      try {
        listener(next);
      } catch {
        // A failing observer must not prevent other screens from clearing.
      }
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    handle?.dispose();
    handle = undefined;
    if (state !== idle) publish(idle);
    listeners.clear();
  }

  onMount(() => {
    if (disposed) return;
    let opened: ApplicationViewHandle<T>;
    try {
      opened = data.open(view, params);
    } catch {
      // A route can mount during host teardown, after a denial, or with
      // invalid parameters. Keep the component mounted without old data.
      disposed = true;
      const status =
        data.status === 'denied'
          ? 'denied'
          : data.status === 'disposed'
            ? 'idle'
            : 'error';
      publish(Object.freeze({ status, value: undefined }));
      listeners.clear();
      return;
    }
    if (disposed) {
      opened.dispose();
      return;
    }
    handle = opened;
    opened.subscribe((next) => {
      if (disposed) return;
      if (next.status === 'idle' || next.status === 'denied') {
        disposed = true;
        handle = undefined;
      }
      publish(next);
      if (disposed) listeners.clear();
    });
  });
  onDestroy(dispose);

  return {
    get state() {
      return current();
    },
    subscribe(listener) {
      listener(current());
      if (!disposed) listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async refresh() {
      if (disposed) return;
      if (!handle) throw new Error('Application view has not mounted');
      await handle.refresh();
    },
    dispose,
  };
}
