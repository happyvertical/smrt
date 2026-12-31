/**
 * `@happyvertical/smrt-svelte/operations`: forms for the operations a
 * package's recipe publishes (#6693). The form logic is plain TypeScript and
 * runs on a server or in a browser; the two components draw it. A host
 * supplies the records a person picks from and sends the input.
 */
export * from './logic.js';
export { default as OperationForm } from './OperationForm.svelte';
export { default as RecordPager } from './RecordPager.svelte';
