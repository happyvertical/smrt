/**
 * Display components - Read-only presentation components
 */

// Export components
export { default as Carousel } from './Carousel.svelte';
export { default as ConfidenceBadge } from './ConfidenceBadge.svelte';
export { default as CurrencyDisplay } from './CurrencyDisplay.svelte';
export { default as DateDisplay } from './DateDisplay.svelte';
export { default as DocumentViewer } from './DocumentViewer.svelte';
export { default as Icon } from './Icon.svelte';
export { default as StatusBadge } from './StatusBadge.svelte';

// Note: Component prop types (ConfidenceBadgeProps, etc.) are available
// via svelte-package build output but cannot be re-exported here because
// tsc --noEmit cannot resolve type exports from .svelte files.

export type { IconPathMap } from './icons.svelte.js';
export { registerIcons } from './icons.svelte.js';
// Re-export types from types file
export {
  createPdfJsOpener,
  type PdfJsLike,
  type PdfJsOpenerOptions,
} from './pdf-opener.js';
export type { OpenPdf, PdfDocument } from './pdf-types.js';
export { PdfEngineUnavailableError } from './pdf-types.js';
export type {
  CarouselLabels,
  DocumentViewerLabels,
  StatusTone,
  StatusType,
} from './types.js';
