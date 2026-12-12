declare module '*.svelte' {
  import type { Component } from 'svelte';

  const component: Component<Record<string, any>>;
  export default component;
}

// A test harness mounts smrt-svelte's Provider, whose barrel imports theme CSS.
declare module '@happyvertical/smrt-ui/themes/styles/*.css';
